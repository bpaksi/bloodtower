import { describe, expect, it } from "vitest";
import {
  type LadderInput,
  ladderIssues,
  ladderLineFault,
  ladderLines,
  packObjectivesSchema,
  packPiecesSchema,
  packRouteSchema,
  routeFromPack,
  untimedRoute,
} from "./index.ts";

/* The objectives and Board pieces a pack names (DEC-1039, DEC-1040), on The Ruined Keep's shape. */

const quest = (id: string) => ({ id, place: { space: `N-${id}` } });
const chapters = [
  { index: 1, quests: [quest("herald"), quest("ambush")] },
  { index: 2, quests: [quest("barrow"), quest("cache")] },
  { index: 3, quests: [quest("shrine"), quest("lock")] },
];
const route = packRouteSchema.parse({
  required: ["herald", "ambush", "barrow", "lock"],
  detours: [{ id: "cache" }, { id: "shrine", unlocks_after: "barrow" }],
  unlock_quest: "lock",
});
const lines = (...ids: string[]) => ids.map((id) => ({ quest: id, line: `line.${id}` }));
const objectives = (over: object = {}) =>
  packObjectivesSchema.parse({
    current: lines("herald", "ambush", "barrow", "lock"),
    tower: "line.tower",
    side: lines("cache", "shrine"),
    goal: { before: "goal.before", after: "goal.after", changes_after: "barrow" },
    clues: lines("herald", "cache"),
    timer: { days_left: "timer.days", last_day: "timer.last" },
    ...over,
  });
const marked = (id: string, over: object = {}) => ({ quest: id, piece: "quest-marker", ...over });
const pieceRows = [
  marked("herald"),
  marked("ambush", { piece: "foe-token", opens_after: "herald" }),
  marked("barrow", { piece: "dungeon-token" }),
  marked("cache", { piece: "dungeon-token" }),
  marked("shrine"),
  marked("lock"),
];
const prompts = [
  { quest_done: "herald", lines: ["put.foe"] },
  { chapter: 2, lines: ["put.tokens"] },
  { chapter: 3, lines: ["put.markers", "put.foe"] },
];
const pieces = (over: object = {}) =>
  packPiecesSchema.parse({
    quests: pieceRows,
    place: prompts,
    remove: { done: "off.done", expired: "off.expired", tower: "off.tower" },
    ...over,
  });
const faults = (over: Partial<LadderInput>) =>
  ladderIssues({ route, chapters, ...over }).map((row) => `${row.path.join(".")}: ${row.message}`);

describe("a pack's objectives", () => {
  it("accepts a line for every required quest and every detour", () => {
    expect(faults({ objectives: objectives(), pieces: pieces() })).toEqual([]);
  });

  it("needs the pack's own route", () => {
    expect(ladderIssues({ chapters, objectives: objectives(), pieces: pieces() })).toEqual([
      { path: ["objectives"], message: "P2-1: objectives needs the pack's own route." },
      { path: ["pieces"], message: "P2-1: pieces needs the pack's own route." },
    ]);
  });

  it("wants the required quests in route order", () => {
    for (const current of [
      lines("ambush", "herald", "barrow", "lock"),
      lines("herald", "ambush", "lock"),
    ]) {
      expect(faults({ objectives: objectives({ current }) })).toEqual([
        expect.stringContaining("objectives.current: P2-1: current lists the route's required"),
      ]);
    }
  });

  it("wants one side line for each detour and no other quest", () => {
    for (const side of [
      lines("cache"),
      lines("cache", "cache", "shrine"),
      lines("cache", "shrine", "lock"),
    ]) {
      expect(faults({ objectives: objectives({ side }) })).toEqual([
        expect.stringContaining("objectives.side: P2-1: side has one line for each"),
      ]);
    }
  });

  it("changes the goal after a required quest only", () => {
    const goal = { before: "goal.before", after: "goal.after", changes_after: "cache" };
    expect(faults({ objectives: objectives({ goal }) })).toEqual([
      expect.stringContaining("the goal changes after cache, which is not required."),
    ]);
  });

  it("gives a listed quest one clue at most", () => {
    expect(faults({ objectives: objectives({ clues: lines("herald", "herald") }) })).toEqual([
      "objectives.clues: P2-1: quest herald has more than one clue.",
    ]);
    expect(faults({ objectives: objectives({ clues: lines("nobody") }) })).toEqual([
      "objectives.clues: P2-1: a clue names nobody, which no chapter lists.",
    ]);
  });
});

describe("a pack's Board pieces", () => {
  it("wants a piece for every placed quest, once, and for no other", () => {
    expect(faults({ pieces: pieces({ quests: pieceRows.slice(0, -1) }) })).toEqual([
      "pieces.quests: P2-1: quest lock stands on the Board, so it needs a piece.",
    ]);
    expect(faults({ pieces: pieces({ quests: [...pieceRows, marked("lock")] }) })).toEqual([
      "pieces.quests: P2-1: quest lock is listed more than once.",
    ]);
    expect(faults({ pieces: pieces({ quests: [...pieceRows, marked("nobody")] }) })).toEqual([
      "pieces.quests: P2-1: nobody has a piece, and no chapter lists it.",
    ]);
  });

  it("refuses a quest that waits for a later quest, another chapter's, or a detour", () => {
    const waiting = (id: string, after: string) =>
      pieces({
        quests: pieceRows.map((row) =>
          row.quest === id ? marked(id, { opens_after: after }) : marked(row.quest),
        ),
        place: [{ quest_done: after, lines: ["put.foe"] }, ...prompts.slice(1)],
      });
    for (const [id, after] of [
      ["herald", "ambush"],
      ["ambush", "ambush"],
      ["barrow", "herald"],
      ["cache", "barrow"],
      ["barrow", "cache"],
    ] as const) {
      expect(faults({ pieces: waiting(id, after) }), `${id} after ${after}`).toEqual([
        expect.stringContaining(`${id} opens after ${after}: both are required, of one chapter`),
      ]);
    }
  });

  it("asks for the piece of a quest that opens, so the table is never left without it", () => {
    expect(faults({ pieces: pieces({ place: prompts.slice(1) }) })).toEqual([
      expect.stringContaining("place never asks for its piece then."),
    ]);
    const extra = [...prompts, { quest_done: "barrow", lines: ["put.foe"] }];
    expect(faults({ pieces: pieces({ place: extra }) })).toEqual([
      "pieces.place: P2-1: barrow asks for pieces, and no quest opens after it.",
    ]);
  });

  it("asks once for each chapter after the first", () => {
    expect(faults({ pieces: pieces({ place: prompts.slice(0, 2) }) })).toEqual([
      "pieces.place: P2-1: chapter 3 never asks the table for its pieces.",
    ]);
    expect(faults({ pieces: pieces({ place: [...prompts, prompts[1]] }) })).toEqual([
      "pieces.place: P2-1: 2 asks for pieces more than once.",
    ]);
    const extra = [...prompts, { chapter: 4, lines: ["put.foe"] }];
    expect(faults({ pieces: pieces({ place: extra }) })).toEqual([
      "pieces.place: P2-1: chapter 4 is not a chapter after the first.",
    ]);
  });

  it("holds one to three lines in a prompt", () => {
    for (const [count, ok] of [
      [0, false],
      [1, true],
      [3, true],
      [4, false],
    ] as const) {
      const parsed = packPiecesSchema.safeParse({
        ...pieces(),
        place: [{ chapter: 2, lines: Array.from({ length: count }, () => "put.foe") }],
      });
      expect(parsed.success, String(count)).toBe(ok);
    }
  });
});

describe("a side job's days and what a miss costs (#1386, DEC-1042)", () => {
  const miss = { line: "miss.cache", skull: "N-herald" };
  const timed = (detour: object) =>
    packRouteSchema.safeParse({
      required: ["herald", "ambush", "barrow", "lock"],
      detours: [
        { id: "cache", ...detour },
        { id: "shrine", unlocks_after: "barrow" },
      ],
      unlock_quest: "lock",
    });
  const routeWith = (detour: object) => {
    const parsed = timed(detour);
    if (!parsed.success) throw new Error("not a route");
    return parsed.data;
  };

  it("takes 1 to 99 whole days, and a skull in the Tower or on a space", () => {
    for (const [detour, ok] of [
      [{ days: 1 }, true],
      [{ days: 99, miss }, true],
      [{ miss: { ...miss, skull: "tower" } }, true],
      [{ days: 0 }, false],
      [{ days: 100 }, false],
      [{ days: 1.5 }, false],
      [{ miss: { ...miss, skull: "nowhere at all" } }, false],
      [{ miss: { line: "miss.cache" } }, false],
      [{ miss: { ...miss, skulls: 2 } }, false],
    ] as const) {
      expect(timed(detour).success, JSON.stringify(detour)).toBe(ok);
    }
  });

  it("needs the objectives for the days, and the pieces for both", () => {
    const route = routeWith({ days: 3, miss });
    const whole = { route, objectives: objectives(), pieces: pieces() };
    expect(faults(whole)).toEqual([]);
    const days =
      "route.detours.0.days: P2-1: cache has days, which needs the pack's objectives and pieces.";
    expect(faults({ ...whole, objectives: undefined })).toEqual([days]);
    expect(faults({ ...whole, pieces: undefined })).toEqual([
      days,
      "route.detours.0.miss: P2-1: cache has miss, which needs the pack's pieces.",
    ]);
  });

  it("names the caption of each cost, and reaches the game with its chapter", () => {
    const route = routeWith({ days: 3, miss });
    expect(ladderLines({ route })).toEqual([
      { path: ["route", "detours", 0, "miss", "line"], line: "miss.cache" },
    ]);
    const { detours } = routeFromPack(route, chapters);
    expect(detours).toEqual([
      { id: "cache", chapter: 2, days: 3, miss },
      { id: "shrine", chapter: 3 },
    ]);
    expect(untimedRoute(routeFromPack(route, chapters)).detours).toEqual([
      { id: "cache", chapter: 2 },
      { id: "shrine", chapter: 3 },
    ]);
  });
});

describe("the words of a ladder line", () => {
  const spaces = ["Egan's End", "Greater Tombstones"];

  it("wants the blank the game fills, and no other", () => {
    expect(ladderLineFault("Take the piece off {place}.", { blank: "{place}" }, spaces)).toBeNull();
    expect(ladderLineFault("Take the piece off.", { blank: "{place}" }, spaces)).toBe(
      "has no {place}",
    );
    expect(ladderLineFault("{days} days left.", { blank: "{days}" }, spaces)).toBeNull();
    expect(ladderLineFault("{days} days for {hero}.", { blank: "{days}" }, spaces)).toBe(
      "has a blank the game does not fill",
    );
    expect(ladderLineFault("Go to {place}.", {}, spaces)).toBe(
      "has a blank the game does not fill",
    );
  });

  it("measures the line with the Board's longest space name in it", () => {
    // "Greater Tombstones (North)" is 26 characters.
    expect(ladderLineFault(`${"a".repeat(94)}{place}`, { blank: "{place}" }, spaces)).toBeNull();
    expect(ladderLineFault(`${"a".repeat(95)}{place}`, { blank: "{place}" }, spaces)).toBe(
      "is 121 characters once {place} is filled in; at most 120",
    );
  });

  it("keeps the band's lines short enough for the TV, and lets a clue run longer", () => {
    expect(ladderLineFault("a".repeat(64), { band: true }, spaces)).toBeNull();
    expect(ladderLineFault("a".repeat(65), { band: true }, spaces)).toBe(
      "is 65 characters; at most 64 fit the objective band",
    );
    expect(ladderLineFault("a".repeat(120), {}, spaces)).toBeNull();
  });
});
