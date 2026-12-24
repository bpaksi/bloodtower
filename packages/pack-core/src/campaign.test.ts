import { describe, expect, it } from "vitest";
import {
  beatBindingsSchema,
  boardSchema,
  campaignTowerUnlockIssues,
  chaptersSchema,
  firstMoveSchema,
  playersSchema,
  runtimePackSchema,
  sealsSchema,
  setupStepsSchema,
  sourceBasePackSchema,
  sourceStoryPackSchema,
  storySetupSchema,
  storyStartSchema,
} from "./index.ts";

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? [] : (result.error?.issues ?? []).map((item) => item.message);

const pool = (refs: string[]) => ({ type: "pool", refs });

const character = {
  name: "Mara",
  voice: { voice: "alloy" },
  presentation: {
    default: { portrait: pool(["mara-portrait"]), mouths: pool([]), anchor: pool([]) },
  },
};

const assets = {
  "mara-portrait": { type: "atomic", kind: "portrait" },
  "keep-bg": { type: "atomic", kind: "image" },
  "keep-bed": { type: "atomic", kind: "ambient" },
  "seal-one-vo": { type: "atomic", kind: "voice" },
};

const hero = {
  id: "hero-fighter",
  name: "Brand",
  role: "fighter",
  might: 3,
  stealth: 2,
  magic: 1,
  wits: 2,
  ability: "Shield wall",
  portrait: "mara-portrait",
};

const board = {
  spaces: {
    "N-keep": {
      kingdom: "N",
      terrain: "hills",
      region: "REG-01",
      neighbours: [{ to: "N-ford", slot: "E" }],
      notes: "the old keep",
    },
    "N-ford": { kingdom: "N", terrain: "grasslands", neighbours: [{ to: "N-keep", slot: "W" }] },
  },
  region_labels: [{ id: "REG-01", name: "The Northern Reach" }, { name: "Sea of Glass" }],
  river_crossings: [{ from: "N-keep", to: "N-ford", notes: "shallow" }],
  draft_note: "draft layout",
};

const binding = (over: object = {}) => ({
  id: "keep-arrive",
  beat: "space.arrive",
  scope: { space: "N-keep" },
  pool: { refs: ["keep-bg"] },
  ...over,
});

const basePack = (over: object = {}) => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  board,
  characters: { mara: character },
  assets,
  heroes: [hero],
  beats: [binding()],
  ...over,
});

const campaign = {
  playable: true,
  tagline: "A keep in ruins.",
  engine_min: "1.0.0",
  players: { min: 1, max: 4 },
  day: { move_roll: { dice: "2d4", floor: 2, modifiers: false } },
  start: {
    mode: "one-per-kingdom-citadel",
    assignments: [{ hero: "hero-fighter", kingdom: "N" }],
  },
  setup: [{ id: "lay-tokens", label: "Lay the keep tokens." }],
  game: {
    start: { effects: [{ kind: "set-flag", flag: "began" }] },
  },
  chapters: [
    {
      id: "ch-one",
      index: 1,
      kingdoms: ["N"],
      quests: [
        { id: "q-keep", quest_type: "ruins", label: "The Keep", boss: "mara" },
        { id: "q-ford", quest_type: "cave", place: { space: "N-ford", type: "wild" } },
      ],
    },
  ],
  seals: [{ id: "seal-one", name: "The First Seal", voice: "seal-one-vo" }],
};

const storyPack = (over: object = {}) => ({
  format: "pack-v3",
  kind: "story",
  id: "ruined-keep",
  extends: "base",
  version: "0.1.0",
  name: "The Ruined Keep",
  ...campaign,
  beats: [binding({ id: "keep-arrive-ch1", guard: { chapter: "ch-one" }, notes: "dusk" })],
  ...over,
});

const runtimeAssets = Object.fromEntries(
  Object.entries(assets).map(([id, asset]) => [id, { ...asset, file: `media/base/${id}.bin` }]),
);

const runtimePack = (over: object = {}) => ({
  format: "pack-v3-runtime",
  id: "ruined-keep",
  version: "0.1.0",
  name: "The Ruined Keep",
  compiledFrom: ["base", "ruined-keep"],
  board,
  characters: { mara: character },
  assets: runtimeAssets,
  quests: {},
  heroes: [hero],
  ...campaign,
  beats: {
    story: [binding({ id: "keep-arrive-ch1", guard: { chapter: "ch-one" } })],
    base: [binding()],
  },
  ...over,
});

describe("campaign structure", () => {
  it("parses every campaign field on a story pack and on a runtime pack", () => {
    const story = sourceStoryPackSchema.parse(storyPack());
    expect(story.chapters?.[0]?.quests[0]?.boss).toBe("mara");
    expect(story.chapters?.[0]?.timed_beats).toEqual([]);
    expect(story.seals?.[0]?.voice).toBe("seal-one-vo");
    expect(story.beats[0]?.notes).toBe("dusk");
    expect(runtimePackSchema.safeParse(runtimePack()).error).toBeUndefined();
  });

  it("keeps every campaign field optional, so a minimal story still parses", () => {
    const { beats: _b, ...bare } = storyPack();
    for (const key of Object.keys(campaign)) delete (bare as Record<string, unknown>)[key];
    const parsed = sourceStoryPackSchema.parse(bare);
    expect(parsed.chapters).toBeUndefined();
    expect(parsed.beats).toEqual([]);
  });

  it("rejects players.min above players.max", () => {
    expect(messages(playersSchema.safeParse({ min: 4, max: 2 }))).toContain(
      "P2-1: players.min is above players.max.",
    );
  });

  it("rejects duplicate chapter ids and indexes", () => {
    const chapter = { id: "ch-one", index: 1, kingdoms: ["N"] };
    expect(messages(chaptersSchema.safeParse([chapter, chapter]))).toEqual([
      "P2-1: each chapter id is unique.",
      "P2-1: each chapter index is unique.",
    ]);
  });

  it("rejects duplicate setup ids and the engine's seals-and-skulls step", () => {
    const step = { id: "lay-tokens", label: "Lay" };
    expect(messages(setupStepsSchema.safeParse([step, step]))).toContain(
      "P2-1: each setup step id is unique.",
    );
    expect(
      messages(setupStepsSchema.safeParse([{ id: "seals-and-skulls", label: "Seals" }])),
    ).toContain("P2-1: seals-and-skulls is an engine setup step, not a pack step.");
  });

  const manifest = (over: object = {}) => ({
    markers: { placed: [{ space: "N-keep", count: 1 }], held: 2 },
    skulls: { in_play: 22, spare: 2 },
    box: ["the haggle die"],
    ...over,
  });

  it("takes both start modes, and all-same names its space (DEC-1009)", () => {
    const assignments = [{ hero: "hero-fighter", kingdom: "N" }];
    const ok = (start: object) => storyStartSchema.safeParse(start).success;
    expect(ok({ mode: "one-per-kingdom-citadel", assignments })).toBe(true);
    expect(ok({ mode: "all-same", space: "N-keep", assignments })).toBe(true);
    expect(ok({ mode: "all-same", assignments })).toBe(false);
    expect(ok({ mode: "one-per-kingdom-citadel", space: "N-keep", assignments })).toBe(false);
  });

  it("holds each first-move line to a caption's length, in code points (DEC-963, DEC-576)", () => {
    const ok = (move: object) => firstMoveSchema.safeParse(move).success;
    expect(ok({ line: "a".repeat(120), ipad: "\u{1F56F}".repeat(120) })).toBe(true);
    expect(ok({ line: "a".repeat(121), ipad: "Walk." })).toBe(false);
    expect(ok({ line: "Walk.", solo: "a".repeat(121), ipad: "Walk." })).toBe(false);
    expect(ok({ line: "Walk.", ipad: "" })).toBe(false);
    expect(ok({ line: "Walk." })).toBe(false);
  });

  it("takes the older setup steps or a manifest whose pieces balance (DEC-1008, DEC-1010)", () => {
    const parse = (setup: unknown) => messages(storySetupSchema.safeParse(setup));
    expect(parse([{ id: "lay-tokens", label: "Lay" }])).toEqual([]);
    expect(parse(manifest())).toEqual([]);
    expect(parse(manifest({ markers: { placed: [], held: 2 } }))).toEqual([
      "P2-1: quest markers placed and held add up to 3, not 2.",
    ]);
    expect(parse(manifest({ skulls: { in_play: 22, spare: 1 } }))).toEqual([
      "P2-1: skulls in play and spare add up to 24, not 23 (DEC-1008).",
    ]);
    const twice = { space: "N-keep", count: 1 };
    expect(parse(manifest({ markers: { placed: [twice, twice], held: 1 } }))).toEqual([
      "P2-1: each space is listed once in markers.placed.",
    ]);
  });

  it("checks a runtime pack's start and marker spaces against its Board", () => {
    const assignments = [{ hero: "hero-fighter", kingdom: "N" }];
    const pack = (space: string) =>
      runtimePack({
        start: { mode: "all-same", space, assignments },
        setup: manifest({ markers: { placed: [{ space, count: 1 }], held: 2 } }),
      });
    expect(messages(runtimePackSchema.safeParse(pack("N-keep")))).toEqual([]);
    expect(messages(runtimePackSchema.safeParse(pack("N-nowhere")))).toEqual([
      'space "N-nowhere" does not exist in the pack.',
      'space "N-nowhere" does not exist in the pack.',
    ]);
  });

  it("rejects duplicate seal ids", () => {
    const seal = { id: "seal-one", name: "One" };
    expect(messages(sealsSchema.safeParse([seal, seal]))).toContain(
      "P2-1: each seal id is unique.",
    );
  });

  it("checks a runtime pack's seal voice, chapter bosses and start heroes", () => {
    const bad = runtimePack({
      seals: [
        { id: "seal-one", name: "One", voice: "constructor" },
        { id: "seal-two", name: "Two", voice: "keep-bg" },
      ],
      start: {
        mode: "one-per-kingdom-citadel",
        assignments: [{ hero: "constructor", kingdom: "N" }],
      },
      chapters: [
        { id: "ch-one", index: 1, kingdoms: ["N"], quests: [{ id: "q", boss: "constructor" }] },
      ],
    });
    expect(messages(runtimePackSchema.safeParse(bad))).toEqual(
      expect.arrayContaining([
        'asset "constructor" does not exist in the pack.',
        'P2-2: seal seal-two voice "keep-bg" is a image, not a voice line.',
        'hero "constructor" does not exist in the pack.',
        'character "constructor" does not exist in the pack.',
      ]),
    );
  });

  it("lints the Tower unlock against chapters, chapter quests, top-level quests and items", () => {
    const chapters = [{ index: 1, quests: [{ id: "q-keep" }] }];
    const ok = (unlock: object) =>
      campaignTowerUnlockIssues({
        tower: { unlock } as never,
        chapters,
        quests: { "q-top": {} },
        items: [{ id: "key" }],
      });
    expect(ok({ chapter_opens: 1 })).toEqual([]);
    expect(ok({ quest_done: "q-keep" })).toEqual([]);
    expect(ok({ quest_done: "q-top" })).toEqual([]);
    expect(ok({ item_held: "key" })).toEqual([]);
    expect(ok({ chapter_quests_done: 2 })).toEqual([
      expect.objectContaining({ rule: "P2-2", path: "tower.unlock" }),
    ]);
    expect(ok({ quest_done: "constructor" })).toHaveLength(1);
    expect(campaignTowerUnlockIssues({ chapters })).toHaveLength(1);
    expect(campaignTowerUnlockIssues({ playable: false, chapters })).toEqual([]);
  });
});

describe("board extras", () => {
  it("parses regions, neighbours, notes, river crossings and a draft note", () => {
    const parsed = boardSchema.parse(board);
    expect(parsed.spaces["N-keep"]?.region).toBe("REG-01");
    expect(parsed.river_crossings).toHaveLength(1);
    expect(parsed.draft_note).toBe("draft layout");
  });

  it("defaults the extras on a minimal board", () => {
    expect(boardSchema.parse({ spaces: { "N-keep": { kingdom: "N", terrain: "hills" } } })).toEqual(
      {
        spaces: { "N-keep": { kingdom: "N", terrain: "hills" } },
        region_labels: [],
        river_crossings: [],
      },
    );
  });

  it("rejects an unknown region, neighbour or crossing space, and a reused compass slot", () => {
    const bad = {
      spaces: {
        "N-keep": {
          kingdom: "N",
          terrain: "hills",
          region: "REG-09",
          neighbours: [
            { to: "N-constructor", slot: "E" },
            { to: "N-ford", slot: "E" },
          ],
        },
        "N-ford": { kingdom: "N", terrain: "hills" },
      },
      region_labels: [
        { id: "REG-01", name: "One" },
        { id: "REG-01", name: "Again" },
      ],
      river_crossings: [{ from: "N-keep", to: "N-constructor" }],
    };
    expect(messages(boardSchema.safeParse(bad))).toEqual([
      "P2-1: region REG-01 is labelled twice.",
      "P2-2: space N-keep points at unknown region REG-09.",
      "P2-2: space N-keep lists unknown neighbour N-constructor.",
      "P2-3: space N-keep gives slot E to two neighbours (DEC-236).",
      "P2-2: river crossing N-keep to N-constructor names undeclared space N-constructor.",
    ]);
  });

  it("does not match a space against an Object.prototype key", () => {
    const result = boardSchema.safeParse({
      spaces: { "N-keep": { kingdom: "N", terrain: "hills", neighbours: [{ to: "N-keep" }] } },
      river_crossings: [{ from: "N-keep", to: "N-constructor" }],
    });
    expect(messages(result)).toHaveLength(1);
  });
});

describe("beat bindings", () => {
  it("defaults scope and pool mode, and accepts a guard the beat allows", () => {
    const [parsed] = beatBindingsSchema.parse([
      { id: "dawn", beat: "day.dawn", pool: { refs: [] }, guard: { flag: "began" } },
    ]);
    expect(parsed).toEqual({
      id: "dawn",
      beat: "day.dawn",
      scope: {},
      guard: { flag: "began" },
      pool: { refs: [], mode: "shuffle-bag" },
    });
  });

  it("rejects an unknown or prototype-key beat, a dimension the beat lacks and a reused id", () => {
    const result = beatBindingsSchema.safeParse([
      binding({ beat: "constructor" }),
      binding({ beat: "space.venue" }),
      binding({ beat: "day.dawn", scope: { space: "N-keep" }, guard: { first_visit: true } }),
    ]);
    expect(messages(result)).toEqual([
      'P2-2: beat "constructor" does not exist in the Engine Beat Registry.',
      "P2-1: beat binding keep-arrive is listed twice in this layer.",
      'P2-2: beat "space.venue" does not exist in the Engine Beat Registry.',
      "P2-1: beat binding keep-arrive is listed twice in this layer.",
      "P2-1: beat day.dawn cannot be scoped by space.",
      "P2-1: beat day.dawn cannot be scoped by first_visit.",
    ]);
  });

  it("has no venue dimension and rejects mismatched weights", () => {
    expect(beatBindingsSchema.safeParse([binding({ scope: { venue: "inn" } })]).success).toBe(
      false,
    );
    expect(
      beatBindingsSchema.safeParse([binding({ pool: { refs: ["a"], weights: [1, 2] } })]).success,
    ).toBe(false);
  });

  it("checks a base pack's bindings against its assets, characters, quests and board", () => {
    const bad = basePack({
      beats: [
        binding({ pool: { refs: ["constructor", "keep-bg"] } }),
        binding({ id: "b2", beat: "battle.start", scope: { quest: "constructor" } }),
        binding({ id: "b3", beat: "battle.hit", scope: { boss: "constructor" } }),
        binding({ id: "b4", scope: { space: "N-constructor" } }),
      ],
    });
    expect(messages(sourceBasePackSchema.safeParse(bad))).toEqual([
      'asset "constructor" does not exist in the pack.',
      'quest "constructor" does not exist in the pack.',
      'character "constructor" does not exist in the pack.',
      'space "N-constructor" does not exist in the pack.',
    ]);
    expect(sourceBasePackSchema.safeParse(basePack()).error).toBeUndefined();
  });

  it("checks story-layer chapter guards in a runtime pack, not base-layer ones", () => {
    const guarded = binding({ id: "late", guard: { chapter: "ch-nine" } });
    const storyBad = runtimePack({ beats: { story: [guarded], base: [] } });
    expect(messages(runtimePackSchema.safeParse(storyBad))).toEqual([
      'chapter "ch-nine" does not exist in the pack.',
    ]);
    const baseOk = runtimePack({ beats: { story: [], base: [guarded] } });
    expect(runtimePackSchema.safeParse(baseOk).error).toBeUndefined();
  });

  it("rejects authoring notes in a runtime pack", () => {
    const withNotes = runtimePack({ beats: { story: [binding({ notes: "x" })], base: [] } });
    expect(runtimePackSchema.safeParse(withNotes).success).toBe(false);
  });
});
