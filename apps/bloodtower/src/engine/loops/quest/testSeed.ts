import type { PlayState } from "../chapter/playState.ts";
import type { PlainScene } from "../scene/scene.ts";
import { AMBUSH, CURSE, HERALD, ROAD } from "./fixtures.ts";
import { type DungeonDef, ensureQuests, type TombDef } from "./store.ts";

/**
 * TEST ONLY (F1/02, EV-09). The marker `~test-quest:<space>=<quest>` loads one of the quest
 * fixtures as a def and opens it at that space, so an end-to-end test can reach a Quest row before
 * quests load from the pack in a real game. A seed with no marker changes nothing.
 *
 * It is not in `TEST_SEED_MARKERS` (`loops/chapter/playState.ts`, a D1 path), so a seed that
 * carries only this marker is not a test seed; the e2e seeds also carry `~test-at:`.
 */
export const TEST_QUEST = "~test-quest:";

const FIXTURE_SCENES: Record<string, PlainScene> = {
  herald: HERALD,
  ambush: AMBUSH,
  curse: CURSE,
  road: ROAD,
};

/** TEST ONLY (C4/12): a Tomb that is not The Barrow, so the board shows the plain Tomb lines. */
const FIXTURE_TOMBS: Record<string, TombDef> = {
  crypt: { id: "crypt", chapter: 1, item: "signet" },
  /** TEST ONLY (#1420): more discoveries than a tomb has rooms, so every empty room tells one. */
  relics: {
    id: "relics",
    chapter: 1,
    item: "signet",
    config: {
      type: "tomb",
      discoveries: Array.from({ length: 12 }, (_, at) => ({
        caption: `A child's shoe, the ${at + 1}. No child came out.`,
        flag: "saw-the-shoes",
      })),
    },
  },
};

/** TEST ONLY (#1419): camps for the Encampment, which no shipped pack has yet. */
const FIXTURE_CAMPS: Record<string, DungeonDef> = {
  /** The default Buy and Haggle hard; a full temper is a fight. */
  camp: {
    id: "camp",
    chapter: 1,
    item: "signet",
    type: "encampment",
    config: { type: "encampment", full_temper: "fight" },
  },
  /** An insult that climbs fast, and a full temper that fights. */
  "camp-feud": {
    id: "camp-feud",
    chapter: 1,
    item: "signet",
    type: "encampment",
    config: {
      type: "encampment",
      full_temper: "fight",
      choices: [
        {
          id: "insult",
          label: "Insult the wares",
          temper: 3,
          gives: { kind: "flag", flag: "camp-insulted" },
        },
      ],
    },
  },
  /** The story's own words; a full temper sends the camp away with a warning. */
  "camp-flee": {
    id: "camp-flee",
    chapter: 1,
    item: "signet",
    type: "encampment",
    config: {
      type: "encampment",
      full_temper: "flee",
      flee_flag: "camp-warned",
      choices: [
        {
          id: "insult",
          label: "Insult the wares",
          temper: 3,
          gives: { kind: "flag", flag: "camp-insulted" },
        },
        {
          id: "potion",
          label: "Trade for a potion",
          price: { gold: 3 },
          temper: 1,
          once: true,
          gives: { kind: "goods", goods: "potion" },
        },
        {
          id: "crest",
          label: "Buy the crest",
          price: { gold: 30 },
          temper: 0,
          gives: { kind: "prize" },
        },
      ],
    },
  },
};

/** TEST ONLY (#1421, #1422): a ruins and a shrine, which no shipped pack has yet. */
const DIALS: Extract<DungeonDef["config"], { type: "ruins" }>["puzzle"] = {
  kind: "dials",
  dials: [
    { symbols: ["sun", "moon", "star"], answer: "moon" },
    { symbols: ["oak", "ash", "yew"], answer: "yew" },
    { symbols: ["wolf", "stag", "crow"], answer: "stag" },
  ],
  clues: [
    { text: "The first ring is worn where the moon sits.", dial: 0, allows: ["moon"] },
    { text: "Only yew grows over the second ring.", dial: 1, allows: ["yew"] },
    { text: "The third ring remembers the hunted stag.", dial: 2, allows: ["stag"] },
  ],
  extra_clue: {
    text: "Fresh scratches: the first ring was turned to the moon.",
    dial: 0,
    allows: ["moon"],
  },
};

const NAMES: Extract<DungeonDef["config"], { type: "ruins" }>["puzzle"] = {
  kind: "deduction",
  candidates: [
    { id: "aldric", name: "Aldric" },
    { id: "brenna", name: "Brenna" },
    { id: "corvin", name: "Corvin" },
    { id: "dunna", name: "Dunna" },
  ],
  answer: "corvin",
  clues: [
    { text: "Aldric died before the door was sealed.", rules_out: ["aldric"] },
    { text: "The builder's hand was a left hand; Brenna's was not.", rules_out: ["brenna"] },
    { text: "Dunna never learned her letters.", rules_out: ["dunna"] },
  ],
};

/** Five point clues and Stealth's, every line at the pack lint's 120 characters (DEC-576). */
const longLine = (lead: string): string =>
  `${lead} ${"and the old mason's mark beside it says as much again ".repeat(3)}`.slice(0, 119) +
  ".";
const NOT_CORVIN = ["aldric", "brenna", "dunna", "edric", "fenna"];
const LONG: Extract<DungeonDef["config"], { type: "ruins" }>["puzzle"] = {
  kind: "deduction",
  candidates: [...NOT_CORVIN, "corvin"].map((id) => ({
    id,
    name: `${id[0]!.toUpperCase()}${id.slice(1)}`,
  })),
  answer: "corvin",
  clues: NOT_CORVIN.map((id) => ({ text: longLine(`Not ${id},`), rules_out: [id] })),
  extra_clue: { text: longLine("Scratches clear Aldric,"), rules_out: ["aldric"] },
};

const POINTS = [
  { id: "statue", name: "Fallen statue" },
  { id: "altar", name: "Collapsed shrine" },
  { id: "well", name: "Dry well" },
  { id: "arch", name: "Broken arch" },
];

const ruinsFixture = (
  id: string,
  puzzle: Extract<DungeonDef["config"], { type: "ruins" }>["puzzle"],
  drum?: {
    top?: "north" | "east" | "south" | "west";
    bottom?: "north" | "east" | "south" | "west";
  },
): DungeonDef => ({
  id,
  chapter: 1,
  item: "signet",
  type: "ruins",
  config: { type: "ruins", points: POINTS, puzzle, ...(drum ? { drum } : {}) },
});

const FIXTURE_RUINS: Record<string, DungeonDef> = {
  "ruins-dials": ruinsFixture("ruins-dials", DIALS),
  "ruins-names": ruinsFixture("ruins-names", NAMES),
  "ruins-long": {
    ...ruinsFixture("ruins-long", LONG),
    config: {
      type: "ruins",
      points: [...POINTS, { id: "stair", name: "Sunken stair" }],
      puzzle: LONG,
    },
  },
  /** Names drum positions, so a solve offers Wake the vault. */
  "ruins-vault": ruinsFixture("ruins-vault", DIALS, { top: "east", bottom: "south" }),
};

type ShrineAltars = Extract<DungeonDef["config"], { type: "shrine" }>["altars"];

const shrineFixture = (id: string, altars: ShrineAltars): DungeonDef => ({
  id,
  chapter: 1,
  item: "signet",
  type: "shrine",
  config: { type: "shrine", flames: 2, altars },
});

const FIXTURE_SHRINES: Record<string, DungeonDef> = {
  /** Gold, hit points and an oath; the last two are rivals. */
  shrine: shrineFixture("shrine", [
    {
      id: "crown",
      name: "The crowned figure",
      offering: { kind: "gold", amount: 3 },
      blessing: { kind: "gold", amount: 1 },
      flag: "crown-lit",
      hidden: "Its eyes close on the road to the north.",
    },
    {
      id: "mother",
      name: "The mother",
      offering: { kind: "hp", amount: 2 },
      blessing: { kind: "heal-full" },
      flag: "mother-lit",
      rival: "warden",
      hidden: "The warden will not forgive it.",
    },
    {
      id: "warden",
      name: "The warden",
      offering: { kind: "oath", flag: "sworn-to-the-warden" },
      blessing: { kind: "gold", amount: 10 },
      flag: "warden-lit",
    },
  ]),
  /** A story item, a corruption and a gift that someone must carry. */
  "shrine-trials": shrineFixture("shrine-trials", [
    {
      id: "beggar",
      name: "The beggar",
      offering: { kind: "item", item: "oath-blade" },
      blessing: { kind: "gold", amount: 8 },
      flag: "beggar-lit",
    },
    {
      id: "serpent",
      name: "The serpent",
      offering: { kind: "corruption" },
      blessing: { kind: "item", item: "tomas-map" },
      flag: "serpent-lit",
    },
    {
      id: "judge",
      name: "The judge",
      offering: { kind: "oath", flag: "sworn-to-the-judge" },
      blessing: { kind: "gold", amount: 2 },
      flag: "judge-lit",
    },
  ]),
};

/** TEST ONLY (#1423, #1424): caves and fortresses, which no shipped pack has yet. */
const cave = (
  id: string,
  behavior: "predator" | "territorial",
  extra: { length?: "short" | "standard" | "long"; foe?: string } = {},
): DungeonDef => ({
  id,
  chapter: 1,
  item: "signet",
  type: "cave",
  config: { type: "cave", behavior, ...extra },
});

const FIXTURE_CAVES: Record<string, DungeonDef> = {
  cave: cave("cave", "predator"),
  "cave-territorial": cave("cave-territorial", "territorial"),
  /** The most chambers, and a Beast the story names. */
  "cave-long": cave("cave-long", "predator", { length: "long", foe: "the-old-mother-of-the-deep" }),
};

type FortressPositions = Extract<DungeonDef["config"], { type: "fortress" }>["positions"];

const fortress = (id: string, positions: FortressPositions, commander?: string): DungeonDef => ({
  id,
  chapter: 1,
  item: "signet",
  type: "fortress",
  config: { type: "fortress", positions, ...(commander ? { commander } : {}) },
});

const FIXTURE_FORTRESSES: Record<string, DungeonDef> = {
  /** Two walls from the gate, a gatehouse shutting one way up, and the Keep behind them. */
  fortress: fortress("fortress", [
    { id: "tower", role: "watchtower", joins: ["gate"] },
    { id: "yard", role: "barracks", joins: ["gate"], key: { item: "tomas-map" } },
    { id: "stores", role: "armory", joins: ["yard"] },
    { id: "keep", role: "keep", joins: ["tower", "stores"] },
  ]),
  /** Five positions in a chain with the longest words: two gatehouses, each shutting a path. */
  "fortress-long": fortress(
    "fortress-long",
    [
      {
        id: "first",
        role: "gatehouse",
        joins: ["gate"],
        shuts: { from: "second", to: "third" },
      },
      {
        id: "second",
        role: "gatehouse",
        joins: ["gate", "first"],
        shuts: { from: "third", to: "fourth" },
      },
      { id: "third", role: "watchtower", joins: ["second", "first"] },
      { id: "fourth", role: "infirmary", joins: ["third", "gate"] },
      { id: "keep", role: "keep", joins: ["fourth"] },
    ],
    "the-warlord-of-the-broken-crown",
  ),
};

const MARKER = /~test-quest:([\w-]*)=([\w-]*)/g;

/** TEST ONLY (C4/12 EV-04): every room of every built Tomb is on the map. */
export const TEST_TOMB_REVEAL = "~test-tomb-reveal";

/**
 * TEST ONLY (C4/10 EV-27). `~test-quest-item:<hero>=<item>` puts a quest item in a hero's hand, so
 * an end-to-end test can spend it without playing the quest that gives it.
 */
export const TEST_QUEST_ITEM = "~test-quest-item:";
const ITEM_MARKER = /~test-quest-item:([\w-]+)=([\w-]+)/g;

export const applyQuestTestSeed = (play: PlayState, seed: string): void => {
  for (const [, heroId, item] of seed.matchAll(ITEM_MARKER)) {
    if (!heroId || !item || !play.groups.some((group) => group.heroIds.includes(heroId))) {
      throw new Error(`The test quest item seed names "${heroId}", which is not a hero at play.`);
    }
    const store = ensureQuests(play);
    store.items[heroId] = [...(store.items[heroId] ?? []), item];
  }
  if (seed.includes(TEST_TOMB_REVEAL)) {
    for (const record of Object.values(ensureQuests(play).tombs ?? {})) {
      record.found = record.layout.rooms.map((room) => room.id);
    }
  }
  for (const [, space, quest] of seed.matchAll(MARKER)) {
    if (!space || !play.content.board.spaceById.has(space)) {
      throw new Error(`The test quest seed names "${space}", which is not a space.`);
    }
    const store = ensureQuests(play);
    const fixtureTomb = quest ? FIXTURE_TOMBS[quest] : undefined;
    if (fixtureTomb && !store.tombDefs?.some((def) => def.id === fixtureTomb.id)) {
      store.tombDefs = [...(store.tombDefs ?? []), fixtureTomb];
    }
    const site = quest
      ? (FIXTURE_CAMPS[quest] ??
        FIXTURE_RUINS[quest] ??
        FIXTURE_SHRINES[quest] ??
        FIXTURE_CAVES[quest] ??
        FIXTURE_FORTRESSES[quest])
      : undefined;
    if (site && !store.dungeonDefs?.some((def) => def.id === site.id)) {
      store.dungeonDefs = [...(store.dungeonDefs ?? []), site];
    }
    if (quest && store.dungeonDefs?.some((def) => def.id === quest)) {
      store.bySpace[space] = quest;
      continue;
    }
    // F1/03: a store that holds the pack's defs opens a pack quest and loads no fixture defs.
    if (store.defs.length > 0) {
      // C3/14: a fixture the pack does not carry (the corruption cost) is added beside the pack's quests.
      const fixture = quest ? FIXTURE_SCENES[quest] : undefined;
      if (quest && fixture && !store.defs.some((def) => def.id === quest)) {
        store.defs = [...store.defs, { id: quest, chapter: 1, scene: fixture }];
      }
      if (!quest || !store.defs.some((def) => def.id === quest)) {
        throw new Error(
          `The test quest seed names "${quest}", which is not a quest in the pack (${store.defs.map((def) => def.id).join(", ")}).`,
        );
      }
      store.bySpace[space] = quest;
      continue;
    }
    const scene = quest ? FIXTURE_SCENES[quest] : undefined;
    if (!quest || !scene) {
      throw new Error(
        `The test quest seed names "${quest}", which is not a quest fixture (${Object.keys(FIXTURE_SCENES).join(", ")}).`,
      );
    }
    store.defs = [
      ...store.defs.filter((def) => def.id !== quest),
      { id: quest, chapter: 1, scene },
    ];
    store.bySpace[space] = quest;
  }
};
