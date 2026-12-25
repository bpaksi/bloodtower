import { describe, expect, it } from "vitest";
import {
  type SourceAsset,
  sourceAssetSchema,
  sourcePackSchema,
  timelineIssues,
  timelineSchema,
  timelineWarnings,
  towerPieceOf,
  towerPieceSchema,
} from "./index.ts";

const flicker = { position: "north", level: "top", style: "flicker" };
const problem = (piece: object) => towerPieceSchema.safeParse(piece).error?.issues[0]?.message;

describe("a Tower piece", () => {
  it.each([
    { kind: "lights", lights: { doorway: [flicker] } },
    { kind: "lights", lights: { ledge: [{ position: "northeast", style: "on" }] } },
    {
      kind: "lights",
      lights: { base: [{ position: { side: "west", level: "top" }, style: "off" }] },
    },
    { kind: "lights", sequence: "twinkle" },
    { kind: "sound", sound: 74 },
    { kind: "drums", top: "north", bottom: "east" },
  ])("is valid: %j", (piece) => {
    expect(problem(piece)).toBeUndefined();
  });

  it.each([
    [{ kind: "lights", lights: { doorway: [{ ...flicker, level: "attic" }] } }, '"attic"'],
    [{ kind: "lights", lights: { doorway: [{ ...flicker, style: "strobe" }] } }, '"strobe"'],
    [{ kind: "lights", lights: { ledge: [{ position: "north", style: "on" }] } }, '"north"'],
    [{ kind: "lights", sequence: "disco" }, '"disco"'],
    [{ kind: "lights", sequence: "rotationDrumMiddle" }, '"rotationDrumMiddle"'],
    [{ kind: "sound", sound: 114 }, "not 114"],
    [{ kind: "sound", sound: 1.5 }, "not 1.5"],
    [{ kind: "sound", sound: "Wolves" }, 'not "Wolves"'],
    [{ kind: "drums", top: "up" }, '"up"'],
    [{ kind: "drums" }, "at least one drum"],
    [{ kind: "lights" }, "not both"],
    [{ kind: "lights", lights: {} }, "at least one light"],
    [{ kind: "lights", lights: { doorway: [flicker, { ...flicker, style: "on" }] } }, "twice"],
  ])("is refused by name (TW-1): %j", (piece, name) => {
    expect(problem(piece)).toMatch(/^TW-1: /);
    expect(problem(piece)).toContain(name);
  });

  it("cannot hold raw bytes, a calibration, a seal or a skull", () => {
    for (const more of [{ bytes: [1] }, { raw: "ff" }, { seal: "x" }, { volume: 1 }]) {
      expect(problem({ kind: "sound", sound: 1, ...more })).toBeDefined();
    }
    for (const kind of ["raw", "calibrate", "seal", "skull"])
      expect(problem({ kind })).toBeDefined();
  });

  it("belongs to a tower_cue, in place of its word or beside it", () => {
    const parse = (more: object) =>
      sourceAssetSchema.safeParse({ type: "atomic", ...more }).success;
    const tower = { kind: "sound", sound: 1 };
    expect(parse({ kind: "tower_cue", tower })).toBe(true);
    expect(parse({ kind: "tower_cue", cue: "horn", tower })).toBe(true);
    expect(parse({ kind: "tower_cue" })).toBe(false);
    expect(parse({ kind: "sfx", tower })).toBe(false);
  });

  it("is what an old word stands for", () => {
    expect(towerPieceOf({ cue: "battle-flash" })).toEqual({
      kind: "lights",
      sequence: "angryStrobe01",
    });
    expect(towerPieceOf({ cue: "constructor" })).toBeUndefined();
    const tower = { kind: "sound", sound: 1 } as const;
    expect(towerPieceOf({ cue: "battle-flash", tower })).toBe(tower);
  });

  it("names its rule when the whole pack is read", () => {
    const pack = {
      format: "pack-v3",
      kind: "base",
      id: "base",
      version: "1.0.0",
      name: "Base",
      assets: { wolves: { type: "atomic", kind: "tower_cue", tower: { kind: "sound", sound: 0 } } },
    };
    expect(sourcePackSchema.safeParse(pack).error?.issues).toMatchObject([
      { path: ["assets", "wolves", "tower", "sound"], message: expect.stringMatching(/^TW-1: /) },
    ]);
  });
});

const cue = (tower: object) => ({ type: "atomic", kind: "tower_cue", tower });
const assets: Record<string, SourceAsset> = Object.fromEntries(
  Object.entries({
    glow: cue({ kind: "lights", sequence: "twinkle" }),
    wolves: cue({ kind: "sound", sound: 74 }),
    turn: cue({ kind: "drums", top: "east" }),
    old: { type: "atomic", kind: "tower_cue", cue: "rumble" },
    mixed: { type: "pool", refs: ["glow", "wolves"] },
    howls: { type: "pool", refs: ["wolves", "wolves"] },
  }).map(([id, asset]) => [id, sourceAssetSchema.parse(asset)]),
);
const lookup = (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
const beat = (...clips: [ref: string, startMs: number, durationMs: number][]) =>
  timelineSchema.parse({
    type: "timeline",
    durationMs: 10_000,
    clips: clips.map(([ref, startMs, durationMs], index) => ({
      id: `c${index}`,
      track: "tower",
      ref,
      startMs,
      durationMs,
    })),
  });
type Clips = Parameters<typeof beat>;
const errors = (...clips: Clips) =>
  timelineIssues(beat(...clips), lookup).map((item) => `${item.rule} ${item.clip}`);
const warnings = (...clips: Clips) =>
  timelineWarnings(beat(...clips), lookup).map((item) => `${item.rule} ${item.clip}`);

describe("Tower clips in a beat", () => {
  it("start together when each is on its own row", () => {
    const together: Clips = [
      ["glow", 1000, 2000],
      ["wolves", 1000, 2000],
    ];
    expect(errors(...together, ["turn", 4000, 2000])).toEqual([]);
    expect(warnings(...together, ["turn", 4000, 2000])).toEqual([]);
  });

  it("do not overlap another of the same kind, except a sound, which has no length", () => {
    expect(errors(["glow", 0, 2000], ["glow", 1000, 2000])).toEqual(["TL-3 c1"]);
    expect(errors(["turn", 0, 2000], ["turn", 1000, 2000])).toEqual(["TL-3 c1"]);
    expect(errors(["old", 0, 2000], ["old", 1000, 2000])).toEqual(["TL-3 c1"]);
    expect(errors(["wolves", 0, 9000], ["howls", 2000, 1000])).toEqual([]);
  });

  it("draw one kind from a pool (TW-5)", () => {
    expect(errors(["mixed", 0, 1000])).toEqual(["TW-5 c0"]);
    expect(errors(["howls", 0, 1000])).toEqual([]);
  });

  it("warn when a sound follows another within 1.5 seconds (TW-2)", () => {
    expect(warnings(["wolves", 0, 100], ["wolves", 1499, 100])).toEqual(["TW-2 c1"]);
    expect(warnings(["wolves", 0, 100], ["wolves", 1500, 100])).toEqual([]);
  });

  it("warn when the lights change while a drum turns (TW-3)", () => {
    const turn: Clips[number] = ["turn", 2000, 2000];
    expect(warnings(turn, ["glow", 2000, 5000])).toEqual(["TW-3 c1"]);
    expect(warnings(turn, ["glow", 3000, 5000])).toEqual(["TW-3 c1"]);
    expect(warnings(turn, ["glow", 0, 3000])).toEqual(["TW-3 c1"]);
    expect(warnings(turn, ["glow", 0, 2000], ["glow", 4000, 500])).toEqual([]);
    expect(warnings(turn, ["glow", 0, 9000])).toEqual([]);
  });

  it("warn about an old word that plays nothing (TW-4)", () => {
    expect(warnings(["old", 0, 1000])).toEqual(["TW-4 c0"]);
  });
});
