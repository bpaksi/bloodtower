// The desk's writes (issues #1297, #1299): what they refuse, and that a refusal writes nothing.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BeatOp } from "../authoring.ts";
import { GfError } from "../errors.ts";
import { applyAuthoring, parseOp } from "./authoring.ts";
import { timelineId } from "./beat.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const beats = [
  { id: "arrive", beat: "space.arrive", scope: {}, pool: { refs: ["hall-chain"] } },
  { id: "many", beat: "day.dawn", scope: {}, pool: { refs: ["greetings"] } },
];
let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
  const file = join(packs.baseDir, "pack.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), beats }));
});
afterEach(() => packs.cleanup());

const base = () => JSON.parse(readFileSync(join(packs.baseDir, "pack.json"), "utf8"));
const bytes = () =>
  [packs.baseDir, packs.storyDir].map((dir) => readFileSync(join(dir, "pack.json"), "utf8"));
/** The code of a refusal, once it is sure that nothing was written. */
const refused = async (op: BeatOp, seen?: { opened: unknown }, pack = "base") => {
  const before = bytes();
  try {
    await applyAuthoring(packs.config, pack, op, seen);
  } catch (error) {
    expect(bytes()).toEqual(before);
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return "written";
};
const timeline = { type: "timeline", durationMs: 1000, clips: [] } as const;
const back = (change: Partial<Extract<BeatOp, { op: "beat.timeline" }>> = {}): BeatOp => ({
  op: "beat.timeline",
  binding: "arrive",
  ref: "hall-chain",
  timeline: null,
  restore: "hall-scene",
  ...change,
});
const opened = async (ids: string[]) => {
  const ws = await openWorkspace(packs.config, "base");
  const value = (id: string) => ws.rows.find((row) => row.key === `assets:${id}`)?.value ?? null;
  return {
    opened: { refs: ["hall-chain"], values: Object.fromEntries(ids.map((id) => [id, value(id)])) },
  };
};

describe("a beat going back to what it played", () => {
  it("plays the older piece again, in one write", async () => {
    expect(
      await applyAuthoring(packs.config, "base", back(), await opened(["hall-chain"])),
    ).toEqual({ ref: "hall-scene" });
    expect(base().beats[0].pool.refs).toEqual(["hall-scene"]);
    // The author's own chain is not the desk's to delete.
    expect(base().assets["hall-chain"]).toBeTruthy();
  });

  it("changes the list a beat draws from", async () => {
    await applyAuthoring(
      packs.config,
      "base",
      back({ binding: "many", ref: "hall-line", pool: "greetings", restore: "hall-chain" }),
    );
    expect(base().assets.greetings.refs).toEqual(["hall-scene", "hall-chain"]);
    expect(base().beats[1].pool.refs).toEqual(["greetings"]);
  });

  it("refuses when the older piece has gone", async () => {
    expect(await refused(back({ restore: "not-there" }))).toBe("GF_EDIT_CONFLICT");
    expect(await refused(back({ restore: undefined }))).toBe("GF_EDIT_CONFLICT");
  });
});

describe("a beat that changed after it was opened", () => {
  it("refuses when a piece it was read from changed", async () => {
    const seen = await opened(["hall-chain", "hall-scene"]);
    const raw = base();
    raw.assets["hall-scene"].layers = { voice: "hall-voice" };
    writeFileSync(join(packs.baseDir, "pack.json"), JSON.stringify(raw));
    expect(await refused(back(), seen)).toBe("GF_EDIT_CONFLICT");
  });

  it("refuses when it plays something else now", async () => {
    const seen = await opened(["hall-chain"]);
    await applyAuthoring(packs.config, "base", back(), seen);
    expect(await refused(back(), seen)).toBe("GF_EDIT_CONFLICT");
  });

  it("refuses when the beat was deleted", async () => {
    const seen = await opened(["hall-chain"]);
    writeFileSync(join(packs.baseDir, "pack.json"), JSON.stringify({ ...base(), beats: [] }));
    expect(await refused(back(), seen)).toBe("GF_EDIT_CONFLICT");
  });

  it("replaces a newer version only when that very version was chosen", async () => {
    const seen = await opened(["hall-chain"]);
    await applyAuthoring(packs.config, "base", back(), seen);
    const now = { refs: ["hall-scene"], values: seen.opened.values };
    const again = back({ ref: "hall-scene", restore: "hall-chain" });
    await applyAuthoring(packs.config, "base", again, { ...seen, over: now });
    expect(base().beats[0].pool.refs).toEqual(["hall-chain"]);
  });
});

it("never writes the base pack while a story is open", async () => {
  for (const op of [back(), { op: "beat.words", binding: "arrive", context: "Rain." } as const])
    expect(await refused(op, undefined, "ruined-keep")).toBe("GF_BASE_READONLY");
});

it("takes only new, empty pieces, under ids nobody has", async () => {
  const save = (pieces: Record<string, unknown>) =>
    refused(back({ timeline: timeline as never, pieces: pieces as never }));
  expect(await save({ "hall-voice": { type: "atomic", kind: "voice" } })).toBe("GF_ASSET_EXISTS");
  for (const pieces of [
    { "../up": { type: "atomic", kind: "image" } },
    { fresh: { type: "atomic", kind: "image", file: "img/x.png" } },
    { fresh: { type: "atomic", kind: "image", status: "final" } },
    { fresh: { type: "chain", steps: [] } },
  ])
    expect(await save(pieces)).toBe("GF_BAD_REQUEST");
});

it("refuses an op that names something the beat does not play", async () => {
  expect(await refused(back({ ref: "greetings" }))).toBe("GF_BAD_REQUEST");
  expect(await refused(back({ ref: undefined }))).toBe("GF_BAD_REQUEST");
  expect(await refused(back({ pool: "empty" }))).toBe("GF_BAD_REQUEST");
});

it("reads only a whole op", () => {
  for (const body of [
    { op: "beat.timeline", timeline: null },
    { op: "beat.timeline", binding: "arrive" },
    { op: "beat.timeline", binding: "arrive", timeline: { type: "chain" } },
    { op: "beat.words", binding: "arrive", context: 4 },
  ])
    expect(() => parseOp(body)).toThrow(GfError);
});

it("gives a second timeline of one beat its own id", () => {
  expect(timelineId("arrive", () => false)).toBe("beat.arrive");
  expect(timelineId("arrive", (id) => id === "beat.arrive")).toBe("beat.arrive~2");
});
