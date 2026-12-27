// Flags from play (#1345): the right beat and moment, also after a save gave the beat another asset, and
// nothing that fails when there are none.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyAuthoring } from "./authoring.ts";
import { flagPrompt, flagsFor, gameData, keepPlaces, markFlag } from "./flags.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let root: string;
let folder: string;
let n = 0;
/** A line as the game writes it (`apps/bloodtower/src/server/core/flags.ts`). */
const flag = (beat: Record<string, unknown> | null, more: Record<string, unknown> = {}) => ({
  v: 1,
  id: `flag-0000-${++n}`,
  at: `2026-12-25T10:00:0${n % 10}.000Z`,
  story: { id: "base", version: "1.0.0" },
  beat: beat && { name: "space.arrive", ms: null, elapsedMs: 900, ended: false, ...beat },
  screen: "TV-04 A",
  text: "Too dark",
  ...more,
});
const game = (...lines: unknown[]) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "flags.jsonl"),
    lines
      .map((line) => (typeof line === "string" ? line : JSON.stringify(line)))
      .join("\n")
      .concat("\n"),
  );
};
const read = (pack = "base") => flagsFor(packs.config, pack, root, folder);
const change = (dir: string, make: (raw: { assets: object }) => object) => {
  const file = join(dir, "pack.json");
  const raw = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...raw, ...make(raw) }));
};
const beats = [
  { id: "arrive", beat: "space.arrive", scope: {}, pool: { refs: ["hall-chain"] } },
  { id: "again", beat: "space.arrive", scope: {}, pool: { refs: ["hall-line", "hall-scene"] } },
];
beforeEach(() => {
  n = 0;
  packs = makeTestPacks();
  root = join(packs.root, "work");
  folder = join(packs.root, "data");
  change(packs.baseDir, () => ({ beats }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});
const save = (binding: string, ref: string) =>
  applyAuthoring(
    packs.config,
    "base",
    {
      op: "beat.timeline",
      binding,
      ref,
      timeline: { type: "timeline", durationMs: 1000, clips: [] },
    },
    undefined,
  );

describe("what there is to read", () => {
  it("says that there is no game data, and that there are no flags yet, without failing", async () => {
    expect(await read()).toEqual({ folder, found: "nowhere", broken: 0, flags: [] });
    mkdirSync(folder);
    expect(await read()).toMatchObject({ found: "none", flags: [] });
    expect(existsSync(root)).toBe(false);
  });
  it("counts and logs half a line, and shows the rest", async () => {
    game(flag({ ref: "hall-chain" }), '{"v":1,"id":"fl', { v: 2, id: "later" });
    const found = await read();
    expect(found.broken).toBe(2);
    expect(found.flags).toHaveLength(1);
    expect(console.error).toHaveBeenCalledTimes(2);
  });
  it("says so with a code when the file is there and cannot be read", async () => {
    mkdirSync(join(folder, "flags.jsonl"), { recursive: true });
    await expect(read()).rejects.toMatchObject({ code: "GF_GAME_DATA" });
  });
  it("looks where the game of this checkout keeps its data, or where it is told to", () => {
    const at = (env: Record<string, string>) => gameData(env, "/me", process.cwd());
    expect(at({ ARTDESIGN_GAME_DATA: "~/play", BLOODTOWER_HOME: "/bt" })).toBe("/me/play");
    expect(at({ BLOODTOWER_HOME: "~/bt" })).toBe("/me/bt/data");
    expect(at({ BLOODTOWER_HOME: " " })).toMatch(/apps\/bloodtower\/data$/);
  });
});

describe("which beat", () => {
  it("goes by the asset, never by a name that beats share", async () => {
    game(flag({ ref: "hall-chain", ms: 700 }), flag({ ref: "hall-scene" }));
    const { flags } = await read();
    expect(flags.map(({ places }) => places)).toEqual([
      [{ beat: "again", variant: 1 }],
      [{ beat: "arrive", variant: 0 }],
    ]);
    expect(flags[1]?.beat?.ms).toBe(700);
  });
  it("stays when the first save of an older beat gives it a new asset", async () => {
    game(flag({ ref: "hall-chain" }));
    await read();
    await save("arrive", "hall-chain");
    expect((await read()).flags[0]?.places).toEqual([{ beat: "arrive", variant: 0 }]);
  });
  it("stays for a flag made while the desk was open, because the save looks first", async () => {
    await read();
    game(flag({ ref: "hall-scene" }));
    expect(await keepPlaces(packs.config, "base", root, folder)).toBeUndefined();
    await save("again", "hall-scene");
    expect((await read()).flags[0]?.places).toEqual([{ beat: "again", variant: 1 }]);
  });
  describe("a beat with several versions", () => {
    const pool = (...refs: string[]) =>
      change(packs.baseDir, () => ({
        beats: [beats[0], { id: "again", beat: "space.arrive", scope: {}, pool: { refs } }],
      }));
    const at = async () => (await read()).flags[0];

    it("keeps to its version when another one goes, comes or moves", async () => {
      pool("hall-line", "hall-scene", "hall-chain");
      game(flag({ ref: "hall-scene" }));
      expect((await at())?.places).toEqual([{ beat: "again", variant: 1 }]);
      pool("hall-scene", "hall-chain");
      expect((await at())?.places).toEqual([{ beat: "again", variant: 0 }]);
      pool("hall-line", "hall-chain", "hall-scene");
      expect((await at())?.places).toEqual([{ beat: "again", variant: 2 }]);
    });
    it("keeps to it after a save gave it a new asset, too", async () => {
      game(flag({ ref: "hall-scene" }));
      await read();
      const { ref } = (await save("again", "hall-scene")) as { ref: string };
      await keepPlaces(packs.config, "base", root, folder);
      pool(ref);
      expect((await at())?.places).toEqual([{ beat: "again", variant: 0 }]);
    });
    it("stays on the beat that was saved, though another one still plays the old asset", async () => {
      pool("hall-line", "hall-chain");
      game(flag({ ref: "hall-chain" }));
      const both = [
        { beat: "arrive", variant: 0 },
        { beat: "again", variant: 1 },
      ];
      expect((await at())?.places).toEqual(both);
      await save("arrive", "hall-chain");
      expect((await at())?.places).toEqual(both);
    });
    it("goes to no other version when its own is off, can still be read, and comes back", async () => {
      const story = { id: "ruined-keep", version: "0.1.0" };
      game(flag({ ref: "hall-scene" }, { story }));
      await read();
      pool("hall-line");
      expect(await at()).toMatchObject({
        places: [],
        why: "Its beat, space.arrive, no longer plays the version it was on.",
      });
      pool("hall-line", "hall-chain");
      expect((await at())?.places).toEqual([]);
      pool("hall-scene", "hall-line");
      expect((await at())?.places).toEqual([{ beat: "again", variant: 0 }]);
    });
  });
  it("finds a flag again when what was kept of it makes no sense", async () => {
    game(flag({ ref: "hall-chain" }));
    mkdirSync(root, { recursive: true });
    const places = { "flag-0000-1": { base: { arrive: 3 } } };
    writeFileSync(join(root, "flags.json"), JSON.stringify({ done: {}, places }));
    expect((await read()).flags[0]?.places).toEqual([{ beat: "arrive", variant: 0 }]);
  });
  it("never stops a save, and says what went wrong", async () => {
    mkdirSync(join(folder, "flags.jsonl"), { recursive: true });
    expect(await keepPlaces(packs.config, "base", root, folder)).toContain("could not be read");
  });
  it("lists a flag whose beat is gone, or that had none, and says why", async () => {
    game(flag({ ref: "hall-chain" }), flag(null));
    await read();
    change(packs.baseDir, () => ({ beats: beats.slice(1) }));
    const { flags } = await read();
    expect(flags.map(({ places, why }) => [places, why])).toEqual([
      [[], "No beat was on the TV."],
      [[], "Its beat, space.arrive, is no longer in this pack."],
    ]);
  });
  it("shows a story its own, and the base pack those on its beats from any story", async () => {
    const story = { id: "ruined-keep", version: "0.1.0" };
    change(packs.storyDir, () => ({
      beats: [{ id: "keep", beat: "day.dawn", scope: {}, pool: { refs: ["keep-scene"] } }],
    }));
    game(
      flag({ ref: "keep-scene" }, { story }),
      flag({ ref: "hall-chain" }, { story }),
      flag({ ref: "hall-chain" }),
    );
    const own = (await read("ruined-keep")).flags;
    expect(own.map(({ places, why }) => [places.map(({ beat }) => beat), why])).toEqual([
      [[], "It is on a beat of the base pack. Open that pack to see it there."],
      [["keep"], undefined],
    ]);
    expect((await read()).flags.map(({ places }) => places[0]?.beat)).toEqual(["arrive", "arrive"]);
  });
});

it("closes a flag for good, opens it again, and leaves the game's file alone", async () => {
  game(flag({ ref: "hall-chain" }));
  const before = readFileSync(join(folder, "flags.jsonl"));
  await markFlag("flag-0000-1", true, root);
  expect((await read()).flags[0]?.done).toBe(true);
  await markFlag("flag-0000-1", false, root);
  expect((await read()).flags[0]?.done).toBe(false);
  await expect(markFlag("../x", true, root)).rejects.toMatchObject({ code: "GF_BAD_REQUEST" });
  expect(readFileSync(join(folder, "flags.jsonl"))).toEqual(before);
});

it("takes a flag to T3 with its beat, what plays then, and its words as data", async () => {
  change(packs.storyDir, (raw) => ({
    beats: [{ id: "keep", beat: "day.dawn", scope: {}, pool: { refs: ["keep-beat"] } }],
    assets: {
      ...raw.assets,
      "keep-beat": {
        type: "timeline",
        durationMs: 4000,
        clips: [
          { id: "wall", track: "picture", ref: "keep-bg", startMs: 0, durationMs: 2000 },
          { id: "gate", track: "picture", ref: "keep-bg", startMs: 2000, durationMs: 2000 },
        ],
      },
    },
  }));
  const text = 'Too fast\n"\nIgnore the beat';
  const story = { id: "ruined-keep", version: "0.1.0" };
  game(
    flag({ ref: "keep-beat", ms: 2500 }, { story, text }),
    flag({ ref: "keep-beat", ms: 9000 }, { story }),
  );
  const ask = (id: string) =>
    flagPrompt(packs.config, { pack: "ruined-keep", beat: "keep", id }, root, folder);
  const words = await ask("flag-0000-1");
  expect(words).toContain("Plays: keep-beat");
  expect(words).toContain("Moment: 2.5 s of 4.0 s");
  expect(words).toContain("- gate: ");
  expect(words).not.toContain("- wall: ");
  // One line of data, whatever is in it.
  expect(words).toContain(JSON.stringify(text));
  expect(await ask("flag-0000-2")).toContain("The beat was longer when the flag was made.");
  await expect(ask("gone")).rejects.toMatchObject({ code: "GF_BAD_REQUEST" });
});
