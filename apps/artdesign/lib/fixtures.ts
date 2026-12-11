// Small pack-v3 source packs for tests: a base pack and a story pack that extends it.

const pool = (refs: string[], replace?: boolean) => ({
  type: "pool",
  refs,
  ...(replace === undefined ? {} : { replace }),
});

export const basePackJson = () => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  characters: {
    sage: {
      name: "Sage",
      voice: { voice: "v1", moods: { angry: { pace: 1.2 } } },
      presentation: {
        default: {
          portrait: pool(["sage-portrait"]),
          mouths: pool(["sage-mouth"]),
          anchor: pool([]),
        },
        moods: { angry: { portrait: pool(["sage-portrait"]) } },
      },
    },
    guard: {
      name: "Guard",
      voice: { voice: "v2" },
      presentation: {
        default: { portrait: pool([]), mouths: pool([]), anchor: pool([]) },
      },
    },
  },
  assets: {
    "sage-portrait": { type: "atomic", kind: "portrait", file: "img/sage.png", status: "final" },
    "sage-mouth": {
      type: "atomic",
      kind: "mouth_set",
      file: "img/sage-mouth.png",
      status: "draft",
    },
    "hall-voice": { type: "atomic", kind: "voice", file: "vo/hall.ogg" },
    "gate-sfx": { type: "atomic", kind: "sfx" },
    "hall-line": { type: "atomic", kind: "caption", text: "Welcome." },
    "hall-scene": {
      type: "composite",
      layers: { speaker: { character: "sage", mood: "angry" }, voice: "hall-voice" },
    },
    "hall-chain": { type: "chain", steps: [{ ref: "hall-scene" }] },
    greetings: pool(["hall-scene", "hall-line"]),
    empty: pool([]),
  },
  quests: {
    "q-tomb": { name: "Tomb", type: "tomb", place: { kingdom: "N", space: "random" } },
  },
});

export const storyPackJson = () => ({
  format: "pack-v3",
  kind: "story",
  id: "ruined-keep",
  extends: "base",
  version: "0.1.0",
  name: "The Ruined Keep",
  tower: { unlock: { quest_done: "q-keep" } },
  characters: {},
  assets: {
    "keep-bg": { type: "atomic", kind: "image", file: "img/keep.png" },
    "keep-scene": { type: "composite", layers: { backdrop: "keep-bg" } },
    greetings: pool(["keep-bg"]),
    empty: pool(["keep-bg"], true),
  },
  quests: {
    "q-keep": {
      name: "The Keep",
      type: "ruins",
      place: { kingdom: "S", space: "S-keep" },
      scene: "keep-scene",
      boss: "sage",
    },
  },
  overrides: {
    characters: {
      sage: { op: "extend", value: { name: "Old Sage" } },
    },
    assets: {
      "hall-line": { op: "replace", value: { type: "atomic", kind: "caption", text: "Begone." } },
      "gate-sfx": { op: "suppress" },
    },
    quests: {},
  },
});
