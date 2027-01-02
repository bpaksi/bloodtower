import { editedPacks, type SourceJson } from "./packs.ts";

/*
 * TEST ONLY (#1425): the dungeon sandbox, "The Missing Prince". It is a compiled copy of the fixture
 * story whose one chapter is six dungeons, one of each type, so The Ruined Keep's own content and
 * sources stay as they are. Each dungeon before the Fortress leaves something a later one reads:
 *
 *   Tomb's discovery flag       -> Fortress Armory key
 *   Cave's done flag            -> Fortress Watchtower key
 *   Encampment's bought flag    -> Fortress Barracks key
 *   Ruins' prize item           -> Shrine's Sun Altar offering
 *   Shrine's Sun Altar flag     -> Fortress Infirmary key
 */

export const SANDBOX_STORY_NAME = "The Missing Prince";

/** The six quests in the order the sandbox is played, the Fortress last. */
export const SANDBOX_QUESTS = [
  {
    id: "prince-tomb",
    label: "The Nursery Vault",
    type: "tomb",
    space: "E-inner-kinghills",
    place: "citadel",
  },
  {
    id: "prince-cave",
    label: "The Beast's Den",
    type: "cave",
    space: "N-muted-forest",
    place: "wild",
  },
  {
    id: "prince-camp",
    label: "The Gate Guard's Fire",
    type: "encampment",
    space: "E-utars-barrows",
    place: "wild",
  },
  {
    id: "prince-ruins",
    label: "The Old Watch",
    type: "ruins",
    space: "S-howling-desert",
    place: "wild",
  },
  {
    id: "prince-shrine",
    label: "The Lamp Shrine",
    type: "shrine",
    space: "E-greater-tombstones",
    place: "village",
  },
  {
    id: "prince-fortress",
    label: "The Captor's Hold",
    type: "fortress",
    space: "W-the-grass-sea",
    place: "wild",
  },
] as const;

export type SandboxQuestId = (typeof SANDBOX_QUESTS)[number]["id"];

export const SANDBOX_FLAGS = {
  tracks: "prince-tracks",
  beast: "prince-beast-slain",
  guards: "prince-guards-bribed",
  sigil: "prince-sigil-returned",
} as const;

/** The one item of each dungeon. Ruins' is what the Shrine asks for. */
export const SANDBOX_ITEMS: Record<SandboxQuestId, { id: string; label: string }> = {
  "prince-tomb": { id: "nursery-ring", label: "The Nursery Ring" },
  "prince-cave": { id: "torn-cloak", label: "The Torn Cloak" },
  "prince-camp": { id: "gate-writ", label: "The Gate Writ" },
  "prince-ruins": { id: "sun-sigil", label: "The Sun Sigil" },
  "prince-shrine": { id: "vigil-lamp", label: "The Vigil Lamp" },
  "prince-fortress": { id: "prince-circlet", label: "The Prince's Circlet" },
};

const done = (flag: string) => ({ done: [{ kind: "set-flag", flag }] });

const DUNGEONS: Record<SandboxQuestId, object> = {
  "prince-tomb": {
    type: "tomb",
    length: "standard",
    // More discoveries than the Tomb has rooms, so every empty room tells one.
    discoveries: Array.from({ length: 12 }, (_, at) => ({
      caption: `Small bare footprints, ${at + 1} in the dust. They lead on.`,
      flag: SANDBOX_FLAGS.tracks,
    })),
  },
  "prince-cave": {
    type: "cave",
    behavior: "predator",
    effects: done(SANDBOX_FLAGS.beast),
  },
  "prince-camp": {
    type: "encampment",
    full_temper: "flee",
    choices: [
      {
        id: "news",
        label: "Buy the guard's news",
        price: { gold: 3 },
        temper: 1,
        once: true,
        gives: { kind: "flag", flag: SANDBOX_FLAGS.guards },
      },
      {
        id: "writ",
        label: "Buy the gate writ",
        price: { gold: 5 },
        temper: 0,
        gives: { kind: "prize" },
      },
    ],
  },
  "prince-ruins": {
    type: "ruins",
    points: [
      { id: "statue", name: "Fallen statue" },
      { id: "well", name: "Dry well" },
      { id: "arch", name: "Broken arch" },
    ],
    // A drum to wake: offered only with a Tower in play (DEC-305).
    drum: { top: "east" },
    puzzle: {
      kind: "deduction",
      candidates: [
        { id: "nurse", name: "The nurse" },
        { id: "steward", name: "The steward" },
        { id: "uncle", name: "The uncle" },
      ],
      answer: "uncle",
      clues: [
        { text: "The nurse slept through the night the boy was taken.", rules_out: ["nurse"] },
        { text: "The steward cannot ride, and the captor rode.", rules_out: ["steward"] },
      ],
    },
  },
  "prince-shrine": {
    type: "shrine",
    flames: 2,
    altars: [
      {
        id: "sun",
        name: "The Sun Altar",
        offering: { kind: "item", item: SANDBOX_ITEMS["prince-ruins"].id },
        blessing: { kind: "gold", amount: 5 },
        flag: SANDBOX_FLAGS.sigil,
      },
      {
        id: "vigil",
        name: "The Vigil",
        offering: { kind: "gold", amount: 3 },
        blessing: { kind: "heal-full" },
        flag: "prince-vigil-kept",
      },
      {
        id: "oath",
        name: "The Oath Stone",
        offering: { kind: "oath", flag: "sworn-to-the-prince" },
        blessing: { kind: "gold", amount: 1 },
        flag: "prince-oath-sworn",
      },
    ],
  },
  "prince-fortress": {
    type: "fortress",
    positions: [
      { id: "watch", role: "watchtower", joins: ["gate"], key: { flag: SANDBOX_FLAGS.beast } },
      { id: "yard", role: "barracks", joins: ["gate"], key: { flag: SANDBOX_FLAGS.guards } },
      { id: "stores", role: "armory", joins: ["yard"], key: { flag: SANDBOX_FLAGS.tracks } },
      { id: "sick", role: "infirmary", joins: ["watch"], key: { flag: SANDBOX_FLAGS.sigil } },
      { id: "keep", role: "keep", joins: ["watch", "stores", "sick"] },
    ],
  },
};

/** Turns the fixture story into the sandbox. */
export const sandboxStory = (story: SourceJson): void => {
  story.name = SANDBOX_STORY_NAME;
  story.tagline = "Six places the prince may have passed through.";
  const chapters = story.chapters as Array<{ quests: unknown[]; kingdoms: string[] }>;
  const chapter = chapters.at(-1);
  if (!chapter) throw new Error("The fixture story has no chapter to build the sandbox on.");
  story.chapters = [
    {
      id: "the-search",
      index: 1,
      kingdoms: chapter.kingdoms,
      quests: SANDBOX_QUESTS.map(({ id, label, type, space, place }) => ({
        id,
        label,
        quest_type: type,
        place: { space, type: place },
        dungeon: DUNGEONS[id],
      })),
    },
  ];
  const fortress = "prince-fortress" satisfies SandboxQuestId;
  story.route = {
    required: [fortress],
    detours: SANDBOX_QUESTS.flatMap(({ id }) => (id === fortress ? [] : [{ id }])),
    unlock_quest: fortress,
  };
  story.tower = { unlock: { quest_done: fortress } };
  story.items = SANDBOX_QUESTS.map(({ id }) => ({ ...SANDBOX_ITEMS[id], from: { quest: id } }));
  // The dropped chapters' own scenes and chapter-bound beats go with them.
  const dropped = new Set(["herald", "ambush", "shrine", "lock", "last-stand"]);
  story.scenes = (story.scenes as Array<{ id: string }>).filter(({ id }) => !dropped.has(id));
  story.beats = (story.beats as Array<{ guard?: { chapter?: string } }>).filter(
    (beat) => beat.guard?.chapter === undefined,
  );
};

export const sandboxPacks = () => editedPacks(({ test }) => sandboxStory(test));
