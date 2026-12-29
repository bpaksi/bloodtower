import { describe, expect, it } from "vitest";
import { chapterQuestSchema } from "./campaign.ts";
import { dungeonFlagWrites, dungeonItemRefs, dungeonSchema, tombSkinRefs } from "./dungeon.ts";
import { flagCoverageIssues, type LintStory, questShapeIssues } from "./lint.ts";
import { sceneDataIssues } from "./scenes.ts";

const effects = {
  done: [
    { kind: "set-flag", flag: "cleared" },
    { kind: "add-counter", counter: "dread", amount: -1 },
  ],
  left: [{ kind: "open-lead", lead: "back" }],
};

const camp = {
  type: "encampment",
  full_temper: "flee",
  flee_flag: "warned",
  choices: [
    { id: "buy", label: "Buy", price: { gold: 5 }, temper: 0, gives: { kind: "prize" } },
    { id: "ask", label: "Ask", temper: 1, gives: { kind: "flag", flag: "told" } },
  ],
};

const fortress = {
  type: "fortress",
  positions: [
    { id: "tower", role: "watchtower", joins: ["gate"], key: { flag: "bribed" } },
    {
      id: "gatehouse",
      role: "gatehouse",
      joins: ["gate", "keep"],
      shuts: { from: "tower", to: "keep" },
    },
    { id: "keep", role: "keep", joins: ["tower"] },
  ],
};

const dials = {
  type: "ruins",
  points: [
    { id: "statue", name: "Statue" },
    { id: "well", name: "Well" },
    { id: "altar", name: "Altar" },
  ],
  puzzle: {
    kind: "dials",
    dials: [
      { symbols: ["sun", "moon"], answer: "sun" },
      { symbols: ["sun", "moon"], answer: "moon" },
      { symbols: ["sun", "moon"], answer: "sun" },
    ],
    clues: [
      { text: "First.", dial: 0, allows: ["sun"] },
      { text: "Second.", dial: 1, allows: ["moon"] },
      { text: "Third.", dial: 2, allows: ["sun"] },
    ],
  },
};

const deduction = {
  ...dials,
  puzzle: {
    kind: "deduction",
    candidates: [
      { id: "king", name: "The King" },
      { id: "queen", name: "The Queen" },
    ],
    answer: "king",
    clues: [{ text: "Not the queen.", rules_out: ["queen"] }],
  },
};

const altar = (id: string, offering: object, more: object = {}) => ({
  id,
  name: id,
  offering,
  blessing: { kind: "heal-full" },
  flag: `${id}-lit`,
  ...more,
});
const shrine = {
  type: "shrine",
  altars: [
    altar("sun", { kind: "gold", amount: 5 }),
    altar("moon", { kind: "hp", amount: 2 }),
    altar("star", { kind: "item", item: "relic" }),
  ],
};

const VALID = [
  { type: "tomb", discoveries: [{ caption: "A child's shoe.", flag: "shoe" }] },
  { type: "cave", behavior: "predator", length: "short" },
  camp,
  fortress,
  dials,
  deduction,
  shrine,
];

const bad = (block: unknown) => dungeonSchema.safeParse(block).success === false;

describe("the dungeon config block", () => {
  it.each(VALID)("accepts a $type block, with and without effects", (block) => {
    expect(dungeonSchema.safeParse(block).success).toBe(true);
    expect(dungeonSchema.safeParse({ ...block, effects }).success).toBe(true);
  });

  it("refuses an unknown type, an unknown field and a narrate effect", () => {
    expect(bad({ type: "swamp" })).toBe(true);
    expect(bad({ type: "tomb", behavior: "predator" })).toBe(true);
    expect(bad({ type: "tomb", effects: { done: [{ kind: "remove-token", token: "x" }] } })).toBe(
      true,
    );
  });

  it("refuses a discovery over a caption's length", () => {
    expect(bad({ type: "tomb", discoveries: [{ caption: "x".repeat(121) }] })).toBe(true);
  });

  it("refuses a camp whose own choices never give the prize, or a stray flee flag", () => {
    const [, ask] = camp.choices;
    expect(bad({ ...camp, choices: [ask, { ...ask, id: "again" }] })).toBe(true);
    expect(bad({ ...camp, full_temper: "fight" })).toBe(true);
  });

  it("refuses a fortress with a cut-off position, no keep or a keyed keep", () => {
    const [watch, house, keep] = fortress.positions;
    expect(bad({ ...fortress, positions: [watch, house, { ...keep, role: "armory" }] })).toBe(true);
    expect(bad({ ...fortress, positions: [watch, house, { ...keep, key: { flag: "x" } }] })).toBe(
      true,
    );
    const lost = { id: "lost", role: "armory", joins: ["keep"] };
    expect(bad({ ...fortress, positions: [watch, house, keep, lost] })).toBe(false);
    expect(
      bad({ ...fortress, positions: [watch, house, keep, { ...lost, joins: ["lost"] }] }),
    ).toBe(true);
  });

  it("refuses a puzzle its point clues do not settle", () => {
    expect(bad({ ...dials, puzzle: { ...dials.puzzle, clues: dials.puzzle.clues.slice(1) } })).toBe(
      true,
    );
    const open = [{ text: "x", rules_out: ["king"] }];
    expect(bad({ ...deduction, puzzle: { ...deduction.puzzle, clues: open } })).toBe(true);
  });

  it("refuses a shrine that could lock for good", () => {
    const relic = { kind: "item", item: "relic" };
    expect(
      bad({
        ...shrine,
        altars: [
          altar("sun", { kind: "gold", amount: 5 }),
          altar("moon", relic),
          altar("star", relic),
        ],
      }),
    ).toBe(true);
    // Lighting the item altar first would close the only other sure one.
    expect(
      bad({
        ...shrine,
        altars: [
          altar("sun", { kind: "gold", amount: 5 }),
          altar("moon", { kind: "hp", amount: 1 }, { rival: "star" }),
          altar("star", relic),
        ],
        flames: 3,
      }),
    ).toBe(true);
    const parsed = dungeonSchema.parse(shrine);
    expect(parsed.type === "shrine" && parsed.flames).toBe(2);
    expect(bad({ ...shrine, effects: { failed: effects.done } })).toBe(true);
  });

  it("lists the flags and items a block names", () => {
    expect(dungeonFlagWrites(dungeonSchema.parse({ ...camp, effects }))).toEqual([
      "cleared",
      "warned",
      "told",
    ]);
    expect(dungeonItemRefs(dungeonSchema.parse(shrine))).toEqual([
      { path: "altars.2.offering.item", item: "relic" },
    ]);
  });

  it("is optional on a chapter quest, so a pack without it parses as before", () => {
    const quest = { id: "barrow", quest_type: "tomb" };
    expect(chapterQuestSchema.parse(quest)).toEqual(quest);
    expect(chapterQuestSchema.parse({ ...quest, dungeon: VALID[0] }).dungeon?.type).toBe("tomb");
  });
});

describe("dungeon lint", () => {
  const story = (quests: LintStory["chapters"][number]["quests"]): LintStory => ({
    game: {},
    chapters: [{ timed_beats: [], quests }],
  });

  it("wants the block's type to be the quest's, and counts it as the quest's type", () => {
    const dungeon = dungeonSchema.parse(VALID[1]);
    expect(questShapeIssues(story([{ id: "a", quest_type: "tomb", dungeon }]))).toHaveLength(1);
    expect(questShapeIssues(story([{ id: "a", dungeon }]))).toEqual([]);
  });

  it("counts a flag a dungeon writes, and a fortress key as a read", () => {
    const reads = { type: "flag" as const, flag: "cleared", value: true };
    const dungeon = dungeonSchema.parse({ type: "tomb", effects });
    expect(
      flagCoverageIssues(story([{ id: "a", quest_type: "tomb", dungeon, when: reads }])),
    ).toEqual([]);
    const keyed = dungeonSchema.parse(fortress);
    expect(
      flagCoverageIssues(story([{ id: "a", quest_type: "fortress", dungeon: keyed }])).map(
        (issue) => issue.path,
      ),
    ).toEqual(["chapters.0.quests.0.dungeon"]);
  });

  it("wants every item a block names to be declared", () => {
    const dungeon = dungeonSchema.parse(shrine);
    const found = sceneDataIssues({ chapters: [{ quests: [{ id: "a", dungeon }] }] });
    expect(found.map((issue) => issue.path)).toContain(
      "chapters.0.quests.0.dungeon.altars.2.offering.item",
    );
  });
});

describe("a Tomb's length and skin (DEC-1040, DEC-1043)", () => {
  const parse = (over: object) => dungeonSchema.safeParse({ type: "tomb", ...over }).success;

  it("takes short or standard, and any of the five skin fields", () => {
    expect(parse({ length: "short" })).toBe(true);
    expect(parse({ length: "standard" })).toBe(true);
    expect(parse({ length: "long" })).toBe(false);
    expect(parse({ skin: { title: "keep.title.caption", item: "keep.item.caption" } })).toBe(true);
    expect(parse({ skin: { subtitle: "keep.title.caption" } })).toBe(false);
  });

  it("lists the captions a skin names", () => {
    const dungeon = dungeonSchema.parse({ type: "tomb", skin: { exit: "keep.exit.caption" } });
    expect(tombSkinRefs(dungeon)).toEqual([["exit", "keep.exit.caption"]]);
    expect(tombSkinRefs(dungeonSchema.parse({ type: "tomb" }))).toEqual([]);
  });

  it("a chapter quest may stand at a citadel", () => {
    const quest = { id: "keep", place: { space: "E-inner-kinghills", type: "citadel" } };
    expect(chapterQuestSchema.safeParse(quest).success).toBe(true);
  });
});
