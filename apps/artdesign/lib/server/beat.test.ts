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
const opened = async (ids: string[], refs = ["hall-chain"]) => {
  const ws = await openWorkspace(packs.config, "base");
  const value = (id: string) => ws.rows.find((row) => row.key === `assets:${id}`)?.value ?? null;
  return {
    opened: { refs, values: Object.fromEntries(ids.map((id) => [id, value(id)])) },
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

describe("a beat with an empty list", () => {
  const list = (weights?: number[]) => {
    const raw = base();
    raw.assets.mine = { type: "pool", mode: "random", refs: [], ...(weights ? { weights } : {}) };
    raw.beats[0].pool.refs = ["mine"];
    writeFileSync(join(packs.baseDir, "pack.json"), JSON.stringify(raw));
  };
  const first = { ref: undefined, pool: "mine" };

  it("takes its first piece into the list, and undo to nothing empties it again", async () => {
    list();
    expect(await apply(save(first))).toEqual({ ref: "beat.arrive" });
    expect(base().assets.mine.refs).toEqual(["beat.arrive"]);
    expect(base().beats[0].pool.refs).toEqual(["mine"]);
    await apply(back({ ref: "beat.arrive", pool: "mine", restore: null }));
    expect(base().assets.mine.refs).toEqual([]);
    expect(base().assets["beat.arrive"]).toBeUndefined();
  });

  it("lets the author keep theirs when another window filled it first", async () => {
    list();
    const seen = await opened(["mine"], ["mine"]);
    await apply(save(first), seen);
    const late = save({ ...first, timeline: pictures(1000), pieces: {} });
    expect(await refused(late, seen)).toBe("GF_EDIT_CONFLICT");
    const { opened: over } = await opened(["mine"], ["mine"]);
    await apply(late, { ...seen, over });
    expect(base().assets.mine.refs).toEqual(["beat.arrive"]);
    expect(base().assets["beat.arrive"].durationMs).toBe(1000);
  });

  it("refuses to empty what is empty", async () => {
    list();
    expect(await refused(back({ ...first, restore: null }))).toBe("GF_BAD_REQUEST");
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

const pictures = (durationMs: number) => ({
  type: "timeline" as const,
  durationMs,
  clips: [
    {
      id: "picture-1",
      track: "picture" as const,
      ref: "beat.arrive.picture-1",
      startMs: 0,
      durationMs,
    },
  ],
});
const save = (change: Partial<Extract<BeatOp, { op: "beat.timeline" }>> = {}): BeatOp =>
  back({
    timeline: pictures(5000),
    restore: undefined,
    pieces: { "beat.arrive.picture-1": { type: "atomic", kind: "image" } },
    ...change,
  });
const apply = (op: BeatOp, seen?: { opened: unknown; over?: unknown }, pack = "base") =>
  applyAuthoring(packs.config, pack, op, seen);

describe("a saved timeline", () => {
  it("takes the older beat's place, with its new pieces, and leaves the binding's rules alone", async () => {
    const raw = base();
    raw.beats[0] = {
      ...raw.beats[0],
      scope: { kingdom: "N" },
      guard: { first_visit: true },
      pool: { refs: ["hall-chain", "hall-line"], mode: "random", weights: [3, 1] },
      notes: "Keep me.",
      context: "Rain.",
    };
    writeFileSync(join(packs.baseDir, "pack.json"), JSON.stringify(raw));
    expect(await apply(save())).toEqual({ ref: "beat.arrive" });
    const now = base();
    expect(now.assets["beat.arrive"]).toEqual(pictures(5000));
    expect(now.assets["beat.arrive.picture-1"]).toEqual({ type: "atomic", kind: "image" });
    expect(now.assets["hall-chain"]).toEqual(raw.assets["hall-chain"]);
    expect(now.beats[0]).toEqual({
      ...raw.beats[0],
      pool: { ...raw.beats[0].pool, refs: ["beat.arrive", "hall-line"] },
    });
  });

  it("is written again under its own id, and undo goes back past it without leaving it behind", async () => {
    await apply(save());
    await apply(save({ ref: "beat.arrive", timeline: pictures(9000), pieces: {} }));
    expect(base().assets["beat.arrive"].durationMs).toBe(9000);
    expect(base().beats[0].pool.refs).toEqual(["beat.arrive"]);
    await apply(back({ ref: "beat.arrive", restore: "hall-chain" }));
    expect(base().beats[0].pool.refs).toEqual(["hall-chain"]);
    expect(base().assets["beat.arrive"]).toBeUndefined();
  });

  it("gets another id when somebody has the first, and is not changed for a beat that shares it", async () => {
    await apply(save());
    const raw = base();
    raw.beats[1].pool.refs = ["beat.arrive"];
    writeFileSync(join(packs.baseDir, "pack.json"), JSON.stringify(raw));
    expect(await apply(save({ ref: "beat.arrive", timeline: pictures(9000), pieces: {} }))).toEqual(
      { ref: "beat.arrive~2" },
    );
    expect(base().assets["beat.arrive"].durationMs).toBe(5000);
    expect(base().beats[1].pool.refs).toEqual(["beat.arrive"]);
  });

  it("goes into the list a beat draws from", async () => {
    await apply(save({ binding: "many", ref: "hall-line", pool: "greetings" }));
    expect(base().assets.greetings.refs).toEqual(["hall-scene", "beat.many"]);
  });

  it("lets the first of two windows save, and refuses the second", async () => {
    const seen = await opened(["hall-chain"]);
    await apply(save(), seen);
    expect(await refused(save({ timeline: pictures(1000), pieces: {} }), seen)).toBe(
      "GF_EDIT_CONFLICT",
    );
  });

  it("keeps the author's when another window made the same beat a timeline first", async () => {
    const seen = await opened(["hall-chain"]);
    await apply(save(), seen);
    const { opened: over } = await opened(["hall-chain"], ["beat.arrive"]);
    const mine = save({
      timeline: {
        ...pictures(1000),
        clips: [{ ...pictures(1000).clips[0], ref: "other" }],
      } as never,
      pieces: { other: { type: "atomic", kind: "image" } },
    });
    expect(await refused(mine, seen)).toBe("GF_EDIT_CONFLICT");
    expect(await apply(mine, { ...seen, over })).toEqual({ ref: "beat.arrive" });
    expect(base().beats[0].pool.refs).toEqual(["beat.arrive"]);
    expect(base().assets["beat.arrive"].durationMs).toBe(1000);
  });

  it("refuses a shape the pack does not take, and writes nothing", async () => {
    const wrong = { ...pictures(5000), clips: [{ id: "x", track: "picture" }] };
    expect(await refused(save({ timeline: wrong as never }))).not.toBe("written");
  });
});

it("keeps what happens and a style with the beat, and a style with the pack", async () => {
  await apply({ op: "beat.words", binding: "arrive", context: " Rain. ", style: "Ink." });
  expect(base().beats[0]).toMatchObject({ context: "Rain.", style: "Ink." });
  expect(
    await refused(
      { op: "beat.words", binding: "arrive", context: "Snow." },
      { opened: { context: "Sun." } },
    ),
  ).toBe("GF_EDIT_CONFLICT");
  await apply({ op: "beat.words", binding: "arrive", style: "" }, { opened: { style: "Ink." } });
  expect(base().beats[0].style).toBeUndefined();
  expect(base().beats[0].context).toBe("Rain.");
  await apply({ op: "pack.style", text: "Oil." }, { opened: "" });
  expect(base().style).toBe("Oil.");
  expect(await refused({ op: "pack.style", text: "Wax." }, { opened: "" })).toBe(
    "GF_EDIT_CONFLICT",
  );
});

it("gives a story its own style, and never touches the base's", async () => {
  const [before] = bytes();
  await apply({ op: "pack.style", text: "Ash." }, { opened: "" }, "ruined-keep");
  expect(JSON.parse(bytes()[1] ?? "").style).toBe("Ash.");
  expect(bytes()[0]).toBe(before);
});
