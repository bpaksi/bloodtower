import type { LoopDefinition } from "../../loop/types.ts";
import { foeEntry } from "../battle/foes.ts";
import type { SpellId } from "../battle/loop.ts";
import type { BattleDone } from "../battle/play.ts";
import { type PlayState, playState } from "../chapter/playState.ts";
import { isGameLost } from "../day/clock.ts";
import {
  allHpKnown,
  type DungeonWait,
  dungeonCue,
  dungeonPrompt,
  dungeonWait,
  giveItem,
  heroesOf,
  readPrompt,
} from "../quest/dungeonKit.ts";
import { wordsOf } from "../ruins/record.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import { distancesFrom, stepToward } from "./map.ts";
import {
  CAVE_TRAIL,
  type CaveRecord,
  caveConfigOf,
  caveDefOf,
  caveRecordOf,
  habitStep,
  openCave,
} from "./record.ts";

/*
 * The Cave (MEC-027): a group's visit to a cave where a creature moves. Each round the group tracks,
 * advances or lures, or leaves; then the creature moves and the Scent builds. Walking into it is an
 * even fight, a lured creature lets the party strike first, and a creature that walks in or a full
 * Scent strikes first. Its fall wins the quest.
 */

export const CAVE_LOOP_ID = "cave";
export const CAVE_ACTION = "cave";
export const CAVE_SCENT_FULL = 6;
/** SND-057 Dungeon Caves, on entry. */
export const CAVE_SOUND_INDEX = 57;
/** SND-056 Dungeon Footsteps, when the creature moves within one passage. */
export const CAVE_STEPS_SOUND_INDEX = 56;
export const CAVE_PULSE_SEQUENCE = "slowFlareThenFade";

/** Who strikes first: nobody, the party that baited it, or the creature that found them. */
export type CaveStrike = "none" | "bold" | "on-guard";

export type CaveStep =
  | { kind: "cave" }
  /** The creature has found the party: the TV says who strikes first, then the battle. */
  | { kind: "found"; strike: CaveStrike; wait: DungeonWait; waitDone: boolean }
  | { kind: "battle"; strike: CaveStrike; started: boolean }
  | { kind: "pick"; item: string };

export type CaveOutcome = "done" | "left" | "failed";

export type CaveLocal = {
  groupId: string;
  questId: string;
  movesLeft: number;
  /** The chamber the party stands in. */
  at: number;
  scent: number;
  /** The last choice was Track, so its sign is shown. */
  tracked: boolean;
  step: CaveStep;
  usedSpells: Record<string, SpellId[]>;
  serial: number;
  awaitingPress: boolean;
  outcome: CaveOutcome | null;
  holder: string | null;
  refusal: string | null;
};

export type CaveDone = {
  groupId: string;
  questId: string;
  outcome: CaveOutcome;
  holder: string | null;
};

const REFUSED = "That press does not fit what the cave is asking.";

const recordOf = (local: CaveLocal): CaveRecord => {
  const record = caveRecordOf(playState(), local.questId);
  if (!record) throw new Error(`The cave loop runs and ${local.questId} has no cave.`);
  return record;
};

/** Every press the step takes, as verb and argument. */
export const cavePressesOf = (
  play: PlayState,
  local: CaveLocal,
  record: CaveRecord,
  heroIds: readonly string[],
): { verb: string; arg?: string }[] => {
  if (local.step.kind === "pick") return heroIds.map((arg) => ({ verb: "pick", arg }));
  if (local.step.kind !== "cave") return [];
  // Any round may end in a battle, which needs every hero's hit points: only Leave without them.
  if (!allHpKnown(play, heroIds)) return [{ verb: "leave" }];
  return [
    { verb: "track" },
    ...record.map.chambers[local.at]!.links.map((at) => ({ verb: "advance", arg: String(at) })),
    { verb: "lure" },
    { verb: "leave" },
  ];
};

export const caveOffers = (local: CaveLocal): { promptId: string }[] => {
  const play = playState();
  return cavePressesOf(play, local, recordOf(local), heroesOf(play, local.groupId)).map(
    ({ verb, arg }) => ({
      promptId: dungeonPrompt(CAVE_LOOP_ID, local.groupId, local.serial, verb, arg),
    }),
  );
};

/**
 * Where the creature's habit takes it in the round to come, with the party where it is: the round
 * moves it there, and a Beast Advantage shows it beforehand.
 */
export const nextCreatureStep = (play: PlayState, local: CaveLocal, record: CaveRecord): number =>
  habitStep(
    caveConfigOf(play, local.questId).behavior,
    { ...record, moves: record.moves + 1 },
    local.at,
  );

const toStep = (local: CaveLocal, step: CaveStep, change: Partial<CaveLocal> = {}): CaveLocal => ({
  ...local,
  ...change,
  step,
  serial: local.serial + 1,
  awaitingPress: false,
  refusal: null,
});

const finish = (local: CaveLocal, outcome: CaveOutcome): CaveLocal => ({
  ...local,
  outcome,
  awaitingPress: false,
  refusal: null,
});

const refused = (local: CaveLocal): CaveLocal => ({
  ...local,
  awaitingPress: false,
  refusal: REFUSED,
});

const found = (local: CaveLocal, strike: CaveStrike): CaveLocal =>
  toStep(local, {
    kind: "found",
    strike,
    wait: dungeonWait(CAVE_LOOP_ID, local.groupId, local.serial + 1),
    waitDone: false,
  });

/** The creature leaves its chamber for `to`, and leaves its marks behind. */
const moveCreature = (record: CaveRecord, to: number): void => {
  if (to === record.creature) return;
  record.trail = [...record.trail.filter((at) => at !== record.creature), record.creature].slice(
    -CAVE_TRAIL,
  );
  record.creature = to;
};

/** One round (MEC-027 .7 to .15). */
const round = (local: CaveLocal, choice: "track" | "lure" | { advance: number }): CaveLocal => {
  const record = recordOf(local);
  const tracked = choice === "track";
  if (typeof choice === "object") {
    if (!record.seen.includes(choice.advance)) record.seen.push(choice.advance);
    local = { ...local, at: choice.advance };
  }
  const scent = Math.min(CAVE_SCENT_FULL, local.scent + (choice === "lure" ? 2 : 1));
  const next = { ...local, scent, tracked };
  // Walking into it: an even fight, before it moves.
  if (record.creature === next.at) {
    record.moves += 1;
    return found(next, "none");
  }
  const from = record.creature;
  moveCreature(
    record,
    choice === "lure"
      ? stepToward(record.map, record.creature, next.at)
      : nextCreatureStep(playState(), next, record),
  );
  record.moves += 1;
  const near = distancesFrom(record.map, next.at)[record.creature]! <= 1;
  if (near && record.creature !== from) {
    dungeonCue("sound.play-stateful", { soundIndex: CAVE_STEPS_SOUND_INDEX });
  }
  // A creature that came to the bait lets the party strike first, full Scent or not.
  if (record.creature === next.at) return found(next, choice === "lure" ? "bold" : "on-guard");
  if (scent >= CAVE_SCENT_FULL) {
    moveCreature(record, next.at);
    return found(next, "on-guard");
  }
  if (scent === CAVE_SCENT_FULL - 1) {
    dungeonCue("lighting.sequence", { sequence: CAVE_PULSE_SEQUENCE });
  }
  return toStep(next, { kind: "cave" });
};

const startBattle = (local: CaveLocal, strike: CaveStrike): void => {
  const play = playState();
  const record = recordOf(local);
  const { foe: named } = caveConfigOf(play, local.questId);
  const level = record.standing?.level ?? record.level + 1;
  record.battles += 1;
  play.childInput = {
    kind: "battle",
    groupId: local.groupId,
    canRetreat: true,
    disaster: false,
    // A room battle, as a Tomb's: no fall back, no token and no move spent.
    context: { when: "tomb", movesLeft: local.movesLeft, cameFrom: null },
    foe: {
      level,
      ...(record.standing ? { wounds: record.standing.wounds } : {}),
      as: record.level,
      ...(named ? { id: named } : {}),
    },
    tomb: {
      stance: strike,
      fight: `${local.questId}:${record.battles}`,
      usedSpells: local.usedSpells,
    },
    site: {
      kind: "cave",
      bonusWounds: 0,
      spellCutLess: 0,
      ...(named
        ? { foeName: wordsOf(named), traits: ["Beast", foeEntry(record.level).traits[1]] }
        : {}),
    },
  };
};

/** Won: the creature falls. A retreat or a fall sends it back to its lair, its count kept. */
const afterBattle = (local: CaveLocal, finished: BattleDone): CaveLocal => {
  const record = recordOf(local);
  const next = { ...local, usedSpells: finished.usedSpells ?? local.usedSpells };
  if (finished.kind === "won") {
    record.standing = null;
    const item = caveDefOf(playState(), local.questId).item;
    return item ? toStep(next, { kind: "pick", item }) : finish(next, "done");
  }
  if (finished.foe) {
    record.standing = { level: finished.foe.level, wounds: finished.foe.wounds };
  }
  record.creature = record.map.lair;
  record.trail = [];
  return finish(next, finished.kind === "retreated" ? "left" : "failed");
};

export const caveLoop: LoopDefinition<CaveLocal, CaveDone> = {
  id: CAVE_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "cave") throw new Error("The Cave needs childInput from the encounter.");
    play.childInput = null;
    const record = openCave(play, shellState().seed, input.questId);
    // It is never waiting at the mouth of the cave.
    if (record.creature === 0) moveCreature(record, record.map.lair);
    dungeonCue("sound.play-stateful", { soundIndex: CAVE_SOUND_INDEX });
    return {
      groupId: input.groupId,
      questId: input.questId,
      movesLeft: input.movesLeft,
      at: 0,
      scent: 0,
      tracked: false,
      step: { kind: "cave" },
      usedSpells: {},
      serial: 0,
      awaitingPress: false,
      outcome: null,
      holder: null,
      refusal: null,
    };
  },
  body: (local, ctx) => {
    // DEC-676: a third corruption stops the visit at once.
    if (isGameLost(playState()) || local.outcome) return { local, passComplete: true };
    let current = local;
    if (current.step.kind === "found") {
      if (!current.step.waitDone) return { local: current, passComplete: false };
      current = toStep(current, { kind: "battle", strike: current.step.strike, started: false });
    }
    if (current.step.kind === "battle") {
      const step = current.step;
      if (!step.started) {
        startBattle(current, step.strike);
        ctx.startChild("battle");
        return { local: { ...current, step: { ...step, started: true } }, passComplete: false };
      }
      const finished = ctx.getParentResult() as BattleDone | undefined;
      if (!finished?.kind) return { local: current, passComplete: false };
      if (finished.kind === "game-lost") return { local: current, passComplete: true };
      current = afterBattle(current, finished);
    }
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress) return { local: current, passComplete: false };
    for (const { promptId } of caveOffers(current)) {
      ctx.offerPrompt(promptId, CAVE_ACTION);
      recordOffer(promptId, CAVE_ACTION);
    }
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => local.outcome !== null || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    questId: local.questId,
    outcome: local.outcome ?? "left",
    holder: local.holder,
  }),
};

/** One press. One that does not fit the step it names is refused, never ignored. */
export const handleCavePress = (local: CaveLocal, promptId: string): CaveLocal => {
  if (!caveOffers(local).some((row) => row.promptId === promptId)) return refused(local);
  const { verb, arg } = readPrompt(promptId);
  if (verb === "leave") return finish(local, "left");
  if (verb === "track") return round(local, "track");
  if (verb === "lure") return round(local, "lure");
  if (verb === "advance" && arg) return round(local, { advance: Number(arg) });
  if (verb === "pick" && local.step.kind === "pick" && arg) {
    giveItem(arg, local.step.item);
    return finish({ ...local, holder: arg }, "done");
  }
  return refused(local);
};

export const restoreCaveFrame = (local: CaveLocal): CaveLocal => ({
  ...local,
  awaitingPress: false,
  refusal: null,
});
