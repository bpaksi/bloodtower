import {
  type BattleScene,
  type BoardView,
  battleSceneSchema,
  type LastChoiceScene,
} from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BoardLineCue, boardCueOf, cueOnView, type SeenCue } from "./BoardLineCue.tsx";

/** #463: the board's voice for a step that waits for a press. */

type Quest = NonNullable<NonNullable<NonNullable<BoardView["table"]>["building"]>["quest"]>;

const quest = (over: Partial<Quest> = {}): Quest => ({
  questId: "lock",
  phase: "choose",
  track: { done: 0, total: 1 },
  optionId: null,
  options: [],
  pending: null,
  reveal: null,
  rewards: null,
  voice: { lineId: "lock.opening~vo-01", waits: false },
  ...over,
});

const warden = (over: Partial<BattleScene> = {}): BattleScene =>
  battleSceneSchema.parse({
    battleId: "tower-warden",
    groupId: "hero-a",
    stage: "choice",
    round: 0,
    canRetreat: true,
    guard: null,
    foe: {
      id: "warden",
      name: "The Warden",
      level: 5,
      wounds: 20,
      start: 20,
      traits: ["Melee", "Humanoid"],
      boss: {
        phase: 1,
        cardsLeft: 8,
        rendsLeft: 2,
        abilities: ["Crushing blow", "Ward"],
        openingLine: "boss.opening~vo-01",
      },
    },
    heroes: [
      {
        heroId: "hero-a",
        name: "Hero A",
        hp: { hp: 10, max: 10 },
        out: false,
        corruptions: 0,
        picked: false,
        pickLabel: null,
        canGuard: false,
        spells: [],
        cursed: null,
        marked: false,
      },
    ],
    waiting: [],
    choice: null,
    warn: [],
    pickFor: [],
    beat: null,
    horn: true,
    lastRound: null,
    end: null,
    ...over,
  });

const vote = (round: 1 | 2, line?: string): LastChoiceScene => ({
  round,
  options: [
    { id: "break-the-seal", label: "Shatter the shard" },
    { id: "swear-the-oath", label: "Swear the oath" },
  ],
  voters: [{ heroId: "hero-a", name: "Hero A", voted: false, prompts: [] }],
  voteFor: [],
  ...(line ? { line } : {}),
});

const none = { quest: null, battle: null, lastChoice: null };

describe("#463 which press step speaks", () => {
  it("The Lock's and The Last Stand's openings, while the choice is open", () => {
    expect(boardCueOf({ ...none, quest: quest() })).toEqual({
      key: "quest-lock-opening",
      lineId: "lock.opening~vo-01",
    });
    const stand = quest({
      questId: "last-stand",
      voice: { lineId: "last-stand.opening~vo-01", waits: false },
    });
    expect(boardCueOf({ ...none, quest: stand })?.lineId).toBe("last-stand.opening~vo-01");
    // The hero pick, the rewards step (its scene plays its own line) and no voice: none here.
    expect(boardCueOf({ ...none, quest: quest({ phase: "hero" }) })).toBeNull();
    const rewards = quest({ phase: "rewards", voice: { lineId: "x~vo-01", waits: true } });
    expect(boardCueOf({ ...none, quest: rewards })).toBeNull();
    expect(boardCueOf({ ...none, quest: quest({ voice: undefined }) })).toBeNull();
    // The quest's battle has the board: its opening stops.
    const fight = warden({ foe: { ...warden().foe, boss: undefined, id: "foe-level-3" } });
    expect(boardCueOf({ ...none, quest: quest(), battle: fight })).toBeNull();
  });

  it("boss.opening, with the first Fight or Retreat only", () => {
    expect(boardCueOf({ ...none, battle: warden() })).toEqual({
      key: "boss-opening-tower-warden",
      lineId: "boss.opening~vo-01",
    });
    // With no Retreat it stands with the first picks.
    const noRetreat = warden({ stage: "actions", round: 1, canRetreat: false });
    expect(boardCueOf({ ...none, battle: noRetreat })?.lineId).toBe("boss.opening~vo-01");
    expect(boardCueOf({ ...none, battle: warden({ stage: "actions", round: 1 }) })).toBeNull();
    expect(boardCueOf({ ...none, battle: warden({ round: 1 }) })).toBeNull();
    const unvoiced = warden();
    if (unvoiced.foe.boss) delete unvoiced.foe.boss.openingLine;
    expect(boardCueOf({ ...none, battle: unvoiced })).toBeNull();
  });

  it("last-choice.line on the first vote and tie.line on the second, each its own step", () => {
    expect(boardCueOf({ ...none, lastChoice: vote(1, "last-choice.line~vo-01") })).toEqual({
      key: "last-choice-1",
      lineId: "last-choice.line~vo-01",
    });
    expect(boardCueOf({ ...none, lastChoice: vote(2, "tie.line~vo-01") })).toEqual({
      key: "last-choice-2",
      lineId: "tie.line~vo-01",
    });
    expect(boardCueOf({ ...none, lastChoice: vote(1) })).toBeNull();
  });
});

describe("#463 when the press step's line plays (the horn's rule)", () => {
  const lock = { key: "quest-lock-opening", lineId: "lock.opening~vo-01" };
  const tie = { key: "last-choice-2", lineId: "tie.line~vo-01" };
  const run = (views: { cue: typeof lock | null; hold?: boolean }[]) => {
    let seen: SeenCue;
    return views.map(({ cue, hold = false }) => {
      const next = cueOnView(seen, cue, hold);
      seen = next.seen;
      return next.play;
    });
  };

  it("plays a step this page saw begin, once", () => {
    expect(run([{ cue: null }, { cue: lock }, { cue: lock }])).toEqual(["stop", "start", "keep"]);
  });
  it("stays quiet for a step already on the first view (a reload, a Continue)", () => {
    expect(run([{ cue: lock }, { cue: lock }])).toEqual(["stop", "keep"]);
  });
  it("stops when the step ends, and plays again on a later visit", () => {
    expect(run([{ cue: null }, { cue: lock }, { cue: null }, { cue: lock }])).toEqual([
      "stop",
      "start",
      "stop",
      "start",
    ]);
  });
  it("a new step's line replaces the last one", () => {
    expect(run([{ cue: null }, { cue: lock }, { cue: tie }])).toEqual(["stop", "start", "start"]);
  });
  it("a pause or a hint stops the line, and it does not start again after", () => {
    expect(run([{ cue: null }, { cue: lock }, { cue: lock, hold: true }, { cue: lock }])).toEqual([
      "stop",
      "start",
      "stop",
      "keep",
    ]);
  });
  it("a step that began while the board was held plays once the hold ends", () => {
    expect(run([{ cue: null }, { cue: tie, hold: true }, { cue: tie }])).toEqual([
      "stop",
      "stop",
      "start",
    ]);
  });
  it("draws nothing before it has played", () => {
    const markup = renderToStaticMarkup(
      createElement(BoardLineCue, { cue: lock, hold: false, volume: 1 }),
    );
    expect(markup).toBe("");
  });
});
