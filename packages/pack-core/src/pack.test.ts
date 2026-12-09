import { describe, expect, it } from "vitest";
import {
  applyOverride,
  resolvePresentation,
  runtimePackSchema,
  sourceAssetSchema,
  sourcePackSchema,
} from "./index.ts";

const pool = (refs: string[]) => ({ type: "pool", refs });
const validSource = (value: unknown) => sourcePackSchema.safeParse(value).success;
const validAsset = (value: unknown) => sourceAssetSchema.safeParse(value).success;
const validRuntime = (value: unknown) => runtimePackSchema.safeParse(value).success;

const slots = {
  portrait: pool(["mara-portrait"]),
  mouths: pool(["mara-mouths"]),
  anchor: pool(["mara-anchor"]),
};

const character = {
  name: "Mara",
  profile: { race: "human", age: 41, accent: "northern" },
  voice: { voice: "alloy", moods: { angry: { pace: 1.2 } } },
  presentation: { default: slots, moods: { angry: { portrait: pool(["mara-angry"]) } } },
};

const sourceAssets = {
  "mara-portrait": { type: "atomic", kind: "portrait", prompt: "a stern woman" },
  "mara-angry": { type: "atomic", kind: "portrait" },
  "mara-mouths": { type: "atomic", kind: "mouth_set" },
  "mara-anchor": { type: "atomic", kind: "image" },
  "hall-backdrop": { type: "atomic", kind: "image", file: "img/hall.png" },
  "hall-line": { type: "atomic", kind: "caption", text: "Welcome." },
  "hall-scene": {
    type: "composite",
    layers: { backdrop: "hall-backdrop", speaker: { character: "mara", mood: "angry" } },
  },
  "hall-chain": {
    type: "chain",
    steps: [{ ref: "hall-scene", transition: "fade" }, { ref: "hall-line" }],
    ambient: "hall-backdrop",
  },
};

const raid = {
  name: "Keep Raid",
  type: "fortress",
  place: { kingdom: "N", space: "random", terrain: "hills" },
  boss: "mara",
  scene: "hall-scene",
};

const basePack = {
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  board: { spaces: { "N-keep": { kingdom: "N", terrain: "hills" } } },
  characters: { mara: character },
  assets: sourceAssets,
  quests: { "keep-raid": raid },
};

describe("source pack", () => {
  it("accepts a base pack", () => {
    expect(validSource(basePack)).toBe(true);
  });

  it("rejects unknown keys", () => {
    expect(validSource({ ...basePack, surprise: 1 })).toBe(false);
  });

  it("rejects a bad format and a bad id", () => {
    expect(validSource({ ...basePack, format: "pack-v2" })).toBe(false);
    expect(validSource({ ...basePack, id: "Not Kebab" })).toBe(false);
  });

  it("rejects dangling refs in a base pack", () => {
    const noBoss = { ...basePack, quests: { q: { ...raid, boss: "nobody" } } };
    expect(validSource(noBoss)).toBe(false);
    const ghostStep = { type: "chain", steps: [{ ref: "ghost" }] };
    const noStep = { ...basePack, assets: { ...sourceAssets, "hall-chain": ghostStep } };
    expect(validSource(noStep)).toBe(false);
  });

  it("accepts a story pack that extends a base with replace, extend and suppress", () => {
    const story = {
      format: "pack-v3",
      kind: "story",
      id: "funeral",
      version: "0.1.0",
      name: "Funeral",
      extends: "base",
      overrides: {
        characters: {
          mara: { op: "extend", value: { name: "Mara the Grey" } },
          other: { op: "suppress" },
        },
        assets: { "mara-portrait": { op: "replace", value: { type: "atomic", kind: "portrait" } } },
      },
    };
    expect(validSource(story)).toBe(true);
  });

  it("requires a story pack to name its base and rejects an unknown op", () => {
    const story = { format: "pack-v3", kind: "story", id: "s", version: "1.0.0", name: "S" };
    expect(validSource(story)).toBe(false);
    const badOp = { ...story, extends: "base", overrides: { quests: { q: { op: "delete" } } } };
    expect(validSource(badOp)).toBe(false);
  });
});

describe("asset nodes", () => {
  it("accepts pools of 0, 1 and N refs, with defaults", () => {
    for (const refs of [[], ["a"], ["a", "b", "c"]]) {
      const parsed = sourceAssetSchema.parse(pool(refs));
      expect(parsed).toMatchObject({ mode: "shuffle-bag", replace: false });
    }
  });

  it("accepts random pools with weights and replace", () => {
    const parsed = sourceAssetSchema.parse({
      type: "pool",
      refs: ["a", "b"],
      mode: "random",
      weights: [1, 3],
      replace: true,
    });
    expect(parsed).toMatchObject({ mode: "random", weights: [1, 3], replace: true });
  });

  it("rejects weights that do not match refs, non-positive weights and unknown modes", () => {
    expect(validAsset({ ...pool(["a", "b"]), weights: [1] })).toBe(false);
    expect(validAsset({ ...pool(["a"]), weights: [0] })).toBe(false);
    expect(validAsset({ ...pool(["a"]), mode: "loop" })).toBe(false);
  });

  it("rejects refs that look like paths", () => {
    expect(validAsset(pool(["../x"]))).toBe(false);
  });

  it("needs caption text and tower cue names", () => {
    expect(validAsset({ type: "atomic", kind: "caption" })).toBe(false);
    expect(validAsset({ type: "atomic", kind: "tower_cue" })).toBe(false);
    expect(validAsset({ type: "atomic", kind: "tower_cue", cue: "red" })).toBe(true);
  });

  it("accepts a composite and rejects an empty one", () => {
    expect(validAsset({ type: "composite", layers: { voice: "v", sfx: "s" } })).toBe(true);
    expect(validAsset({ type: "composite", layers: {} })).toBe(false);
  });

  it("accepts a chain with transitions and beds and rejects an empty one", () => {
    const chain = sourceAssetSchema.parse({
      type: "chain",
      steps: [{ ref: "a", transition: "crossfade", durationMs: 500 }, { ref: "b" }],
      ambient: "rain",
      music: "dirge",
    });
    expect(chain).toMatchObject({ steps: [{ transition: "crossfade" }, { transition: "cut" }] });
    expect(validAsset({ type: "chain", steps: [] })).toBe(false);
    expect(validAsset({ type: "chain", steps: [{ ref: "a", transition: "spin" }] })).toBe(false);
  });
});

describe("characters", () => {
  it("lets a mood override one slot and inherit the rest", () => {
    const parsed = sourcePackSchema.parse(basePack);
    if (parsed.kind !== "base") throw new Error("expected a base pack");
    const mara = parsed.characters.mara;
    if (!mara) throw new Error("mara missing");
    const angry = resolvePresentation(mara.presentation, "angry");
    expect(angry.portrait.refs).toEqual(["mara-angry"]);
    expect(angry.mouths.refs).toEqual(["mara-mouths"]);
    expect(angry.anchor.refs).toEqual(["mara-anchor"]);
    const unknown = resolvePresentation(mara.presentation, "unknown-mood");
    expect(unknown).toEqual(mara.presentation.default);
    expect(resolvePresentation(mara.presentation)).toEqual(mara.presentation.default);
  });

  it("requires a voice and all default slots", () => {
    const { voice: _voice, ...noVoice } = character;
    const noMouths = {
      ...character,
      presentation: { default: { portrait: slots.portrait, anchor: slots.anchor } },
    };
    expect(validSource({ ...basePack, characters: { mara: noVoice } })).toBe(false);
    expect(validSource({ ...basePack, characters: { mara: noMouths } })).toBe(false);
  });

  it("rejects a mood slot that is not a pool", () => {
    const bad = {
      ...character,
      presentation: { default: slots, moods: { sad: { portrait: "x" } } },
    };
    expect(validSource({ ...basePack, characters: { mara: bad } })).toBe(false);
  });
});

describe("quests and board", () => {
  const withQuest = (quest: unknown) => ({ ...basePack, quests: { q: quest } });
  const quest = { name: "Q", type: "tomb", place: { kingdom: "N", space: "N-keep" } };
  const placed = (place: unknown) => withQuest({ ...quest, place });

  it("accepts fixed placement, random placement and a boss", () => {
    expect(validSource(withQuest(quest))).toBe(true);
    expect(validSource(placed({ kingdom: "S", space: "random", terrain: "desert" }))).toBe(true);
    expect(validSource(withQuest({ ...quest, boss: "mara" }))).toBe(true);
  });

  it("rejects a space outside the kingdom, an unknown terrain and a bad kingdom", () => {
    expect(validSource(placed({ kingdom: "S", space: "N-keep" }))).toBe(false);
    expect(validSource(placed({ kingdom: "N", space: "random", terrain: "swamp" }))).toBe(false);
    expect(validSource(placed({ kingdom: "X", space: "random" }))).toBe(false);
  });

  it("rejects an unknown terrain on a board space", () => {
    const board = { spaces: { "N-keep": { kingdom: "N", terrain: "swamp" } } };
    expect(validSource({ ...basePack, board })).toBe(false);
  });
});

describe("#961 follow-ups", () => {
  const story = (value: unknown) => ({
    format: "pack-v3",
    kind: "story",
    id: "funeral",
    version: "0.1.0",
    name: "Funeral",
    extends: "base",
    overrides: { characters: { mara: value } },
  });

  it("parses an extend override without injecting defaults, so applyOverride keeps the base", () => {
    const base = sourcePackSchema.parse(basePack);
    if (base.kind !== "base") throw new Error("expected a base pack");
    const parsed = sourcePackSchema.parse(
      story({ op: "extend", value: { name: "Mara the Grey" } }),
    );
    if (parsed.kind !== "story") throw new Error("expected a story pack");
    const override = parsed.overrides.characters.mara;
    if (!override || override.op !== "extend") throw new Error("expected an extend");
    expect(override.value).toEqual({ name: "Mara the Grey" });
    const merged = applyOverride(base.characters.mara, override);
    expect(merged).toMatchObject({
      name: "Mara the Grey",
      profile: { race: "human", age: 41, accent: "northern" },
      voice: { moods: { angry: { pace: 1.2 } } },
      presentation: { moods: { angry: { portrait: pool(["mara-angry"]) } } },
    });
  });

  it("throws when an extend names no base entry", () => {
    expect(() => applyOverride(undefined, { op: "extend", value: { name: "X" } })).toThrow(
      /no base entry/,
    );
  });

  it("checks a composite speaker's mood against the character's moods", () => {
    const withMood = (mood: string) => ({
      ...basePack,
      assets: {
        ...sourceAssets,
        "hall-scene": { type: "composite", layers: { speaker: { character: "mara", mood } } },
      },
    });
    expect(validSource(withMood("angry"))).toBe(true);
    expect(validSource(withMood("calm"))).toBe(false);
  });

  it("fails cleanly, with no TypeError, on a prototype-member character or mood", () => {
    const scene = (speaker: unknown) => ({
      ...basePack,
      assets: { ...sourceAssets, "hall-scene": { type: "composite", layers: { speaker } } },
    });
    for (const speaker of [
      { character: "constructor" },
      { character: "toString", mood: "angry" },
      { character: "mara", mood: "constructor" },
      { character: "mara", mood: "toString" },
    ]) {
      const result = sourcePackSchema.safeParse(scene(speaker));
      expect(result.success).toBe(false);
    }
  });

  it("needs a board space key to start with its kingdom (DEC-225)", () => {
    const board = (key: string, kingdom: string) => ({
      ...basePack,
      board: { spaces: { [key]: { kingdom, terrain: "hills" } } },
      quests: {},
    });
    expect(validSource(board("N-keep", "N"))).toBe(true);
    expect(validSource(board("N-keep", "S"))).toBe(false);
  });
});

describe("applyOverride", () => {
  it("replaces, extends and suppresses", () => {
    const base = { name: "A", id: 1 };
    const swap = { name: "B", id: 2 };
    expect(applyOverride(base, { op: "replace", value: swap })).toEqual(swap);
    const merged = applyOverride(base, { op: "extend", value: { name: "C" } });
    expect(merged).toEqual({ name: "C", id: 1 });
    expect(applyOverride(base, { op: "suppress" })).toBeUndefined();
  });
});

describe("runtime pack", () => {
  const mara = { name: "Mara", voice: character.voice, presentation: character.presentation };
  const portrait = { type: "atomic", kind: "portrait", file: "img/mara.png" };
  const runtime = {
    format: "pack-v3-runtime",
    id: "funeral",
    version: "0.1.0",
    name: "Funeral",
    compiledFrom: ["base", "funeral"],
    board: basePack.board,
    characters: { mara },
    assets: {
      "mara-portrait": portrait,
      "mara-angry": { type: "atomic", kind: "portrait", file: "img/mara-angry.png" },
      "mara-mouths": { type: "atomic", kind: "mouth_set", file: "img/mara-mouths.png" },
      "mara-anchor": { type: "atomic", kind: "image", file: "img/mara-anchor.png" },
      "hall-scene": { type: "composite", layers: { speaker: { character: "mara" } } },
    },
    quests: { "keep-raid": raid },
  };
  const withAsset = (id: string, node: unknown) => ({
    ...runtime,
    assets: { ...runtime.assets, [id]: node },
  });

  it("accepts a compiled pack", () => {
    expect(validRuntime(runtime)).toBe(true);
  });

  it("rejects authoring-only fields", () => {
    const withProfile = { ...runtime, characters: { mara: { ...mara, profile: { race: "elf" } } } };
    expect(validRuntime(withProfile)).toBe(false);
    expect(validRuntime(withAsset("mara-portrait", { ...portrait, prompt: "x" }))).toBe(false);
  });

  it("needs a relative media file for every media atomic", () => {
    expect(validRuntime(withAsset("mara-portrait", { type: "atomic", kind: "portrait" }))).toBe(
      false,
    );
    for (const file of ["/abs/a.png", "../a.png", "C:\\a.png", "img\\a.png"]) {
      expect(validRuntime(withAsset("mara-portrait", { ...portrait, file }))).toBe(false);
    }
  });

  it("fails cleanly, with no TypeError, on a prototype-member character, mood, ref or boss", () => {
    const speakers = [
      { character: "constructor" },
      { character: "mara", mood: "constructor" },
      { character: "mara", mood: "toString" },
    ];
    for (const speaker of speakers) {
      const node = { type: "composite", layers: { speaker } };
      expect(runtimePackSchema.safeParse(withAsset("hall-scene", node)).success).toBe(false);
    }
    const ref = { type: "composite", layers: { sfx: "constructor" } };
    expect(validRuntime(withAsset("hall-scene", ref))).toBe(false);
    const boss = { ...runtime, quests: { q: { ...raid, boss: "constructor" } } };
    expect(validRuntime(boss)).toBe(false);
  });

  it("is flat: no extends, and every ref resolves", () => {
    expect(validRuntime({ ...runtime, extends: "base" })).toBe(false);
    const ghost = { type: "composite", layers: { speaker: { character: "ghost" } } };
    expect(validRuntime(withAsset("hall-scene", ghost))).toBe(false);
  });
});
