import type { LoopDefinition, LoopFrame } from "../../loop/types.ts";
import { battleTuningFrom } from "../../rules/battle/index.ts";
import { flooredTrapHp } from "../../rules/trap/index.ts";
import type { SpellId } from "../battle/loop.ts";
import type { BattleDone } from "../battle/play.ts";
import { ensureChapters } from "../chapter/chapters.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import { ensureQuests } from "../quest/store.ts";
import {
  LAST_CHOICE_ACTION,
  lastChoicePrompts,
  openVote,
  pressLastChoice,
  recordVoteStep,
  type VoteState,
} from "../scene/vote.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import { towerTuningFrom } from "./deal.ts";
import { nextRoom, openTower, type TowerRecord, type TowerRoom, unusedShrine } from "./record.ts";

/*
 * The Tower (MEC-076): one group's visit. Rooms are opened one at a time; a trap costs everyone, a
 * shrine may be rested at once, and only a won stair room leads up. Retreat costs a move here too,
 * between rooms as in a battle (DEC-687). If every present hero falls in a battle, the game is lost
 * (DEC-956); a trap never fells anyone (DEC-960). The last room is The Warden's boss battle
 * (DEC-567): a win there returns `won`, which ends the day and the finale chapter (DEC-656).
 */

export const TOWER_LOOP_ID = "tower";
export const TOWER_ACTION = "tower";
/** The quest log line the Tower's end hook writes once, before the finale flag and the outcome (DEC-689). */
export const TOWER_END_HOOK_LOG = "tower-end:hook";

export type TowerVerb = "open" | "climb" | "rest" | "retreat" | "continue" | "fight";

/** A sprung trap room and what it took from each hero (DEC-960's real loss). */
export type SprungTrap = { room: string; lost: Record<string, number> };

export type TowerLocal = {
  groupId: string;
  movesLeft: number;
  step:
    | { kind: "room" }
    | { kind: "battle"; started: boolean }
    /** The end hook's scene, after The Warden falls (DEC-664). */
    | LastChoiceStep;
  serial: number;
  awaitingPress: boolean;
  /** `left`: the group is back on the space it entered from. `won`: The Warden fell. */
  outcome: TowerOutcome | null;
  /** Spells each hero has cast on this visit (DEC-657). */
  usedSpells: Record<string, SpellId[]>;
  /** The trap just sprung, held until Continue (C5/07 EV-13). */
  sprung?: SprungTrap | undefined;
  refusal: string | null;
};

/**
 * The vote, and its silent seat's clock (DEC-954): `waited` seconds of `silentSeconds` have run in
 * this round. Both are absent in a save from before them.
 */
export type LastChoiceStep = {
  kind: "last-choice";
  vote: VoteState;
  waited?: number | undefined;
  silentSeconds?: number | undefined;
};

/** The silent seat has waited the tuned seconds: "Vote for" is offered (DEC-954). */
export const voteIsSilent = (step: LastChoiceStep): boolean =>
  step.silentSeconds !== undefined && (step.waited ?? 0) >= step.silentSeconds;

/** `fallen`: every present hero fell and the game is lost (DEC-956). */
export type TowerOutcome = "left" | "fallen" | "won";

export type TowerDone = { groupId: string; outcome: TowerOutcome; movesLeft: number };

const REFUSED = "That press does not fit what the Tower is asking.";

export const towerEnterPrompt = (groupId: string): string => `tower--${groupId}--enter`;

export const towerPrompt = (groupId: string, serial: number, verb: TowerVerb): string =>
  `tower--${groupId}--${serial}--${verb}`;

export const towerLabel = (promptId: string): string => {
  const labels: Record<string, string> = {
    enter: "Enter the Tower",
    open: "Open the next door",
    climb: "Climb",
    rest: "Rest",
    retreat: "Retreat",
    continue: "Continue",
    fight: "Fight",
  };
  const verb = promptId.split("--").at(-1) ?? "";
  return labels[verb] ?? verb;
};

const recordNow = (): TowerRecord => openTower(playState(), shellState().seed);

/** The Warden's room, opened: their battle waits on Fight. */
const atWarden = (record: TowerRecord, next: TowerRoom): boolean =>
  next.kind === "warden" && record.found.includes(next.key);

/** MEC-076 .6: Open, Rest and Retreat; at the stairs, Climb and Retreat (DEC-566). */
export const towerVerbs = (local: TowerLocal, record: TowerRecord): TowerVerb[] => {
  if (local.step.kind !== "room") return [];
  // C5/07 EV-13: the trap waits for its one Continue.
  if (local.sprung) return ["continue"];
  // DEC-687: Retreat is offered only with a move left.
  const retreat: TowerVerb[] = local.movesLeft > 0 ? ["retreat"] : [];
  // UI-067: on the stairs, Climb and Retreat only. A retreat leaves the climb waiting.
  if (record.climbPending) return ["climb", ...retreat];
  const next = nextRoom(record);
  if (!next) return retreat;
  // C5/07 EV-14: Fight, and Retreat with a move left.
  if (atWarden(record, next)) return ["fight", ...retreat];
  return ["open", ...(unusedShrine(record) ? (["rest"] as const) : []), ...retreat];
};

const offersOf = (local: TowerLocal): string[] =>
  towerVerbs(local, recordNow()).map((verb) => towerPrompt(local.groupId, local.serial, verb));

const toRoom = (local: TowerLocal, change: Partial<TowerLocal> = {}): TowerLocal => ({
  ...local,
  ...change,
  step: change.step ?? { kind: "room" },
  serial: local.serial + 1,
  awaitingPress: false,
  sprung: change.sprung,
  refusal: null,
});

const finish = (local: TowerLocal, outcome: TowerOutcome, movesLeft = local.movesLeft) => ({
  ...local,
  outcome,
  movesLeft,
  awaitingPress: false,
  refusal: null,
});

const refused = (local: TowerLocal): TowerLocal => ({
  ...local,
  awaitingPress: false,
  refusal: REFUSED,
});

const heroesOf = (play: PlayState, groupId: string): string[] => {
  const group = groupById(play, groupId);
  if (!group) throw new Error(`Unknown group ${groupId}.`);
  return group.heroIds;
};

const hpOf = (play: PlayState, heroId: string) => {
  const sheet = heroSheet(ensureClock(play), heroId);
  if (!sheet.hp) throw new Error(`The Tower needs ${heroId}'s hit points, which are unknown.`);
  return { sheet, hp: sheet.hp };
};

/** DEC-956: no way back to the board. A loss already named (a third corruption) keeps its name. */
const loseGame = (play: PlayState): void => {
  const clock = ensureClock(play);
  if (!clock.outcome?.lost) clock.outcome = { lost: true, reason: "tower" };
};

/** A flat loss to each hero (DEC-566) that never fells one, so it never loses the game (DEC-960). */
const springTowerTrap = (local: TowerLocal, room: string): TowerLocal => {
  const play = playState();
  const loss = -towerTuningFrom(play.content.tuning).trap.hit_points;
  const lost: Record<string, number> = {};
  for (const id of heroesOf(play, local.groupId)) {
    const { sheet, hp } = hpOf(play, id);
    const left = flooredTrapHp(hp.hp, loss);
    lost[id] = hp.hp - left;
    setHeroSheet(play, id, { ...sheet, hp: { hp: left, max: hp.max } });
  }
  return toRoom(local, { sprung: { room, lost } });
};

/** MEC-076 .8: each hero heals, up to their most, once per shrine. */
const rest = (local: TowerLocal): TowerLocal => {
  const play = playState();
  const record = recordNow();
  const shrine = unusedShrine(record);
  if (!shrine) return refused(local);
  const { hit_points: heal, once } = towerTuningFrom(play.content.tuning).shrine;
  for (const id of heroesOf(play, local.groupId)) {
    const { sheet, hp } = hpOf(play, id);
    setHeroSheet(play, id, { ...sheet, hp: { hp: Math.min(hp.max, hp.hp + heal), max: hp.max } });
  }
  if (once) record.rested.push(shrine.key);
  return toRoom(local);
};

/** MEC-076 .16: up the stairs to the next level's closed door. */
const climb = (local: TowerLocal): TowerLocal => {
  recordNow().climbPending = false;
  return toRoom(local);
};

const openNext = (local: TowerLocal): TowerLocal => {
  const record = recordNow();
  const next = nextRoom(record);
  if (!next) return refused(local);
  if (!record.found.includes(next.key)) record.found.push(next.key);
  if (next.kind === "trap") {
    record.cleared.push(next.key);
    return springTowerTrap(local, next.key);
  }
  if (next.kind === "shrine") {
    record.cleared.push(next.key);
    return toRoom(local);
  }
  if (next.kind === "warden") return toRoom(local);
  return startBattle(local);
};

/** The room in front of the group has a fight: the next body pass starts it. */
const startBattle = (local: TowerLocal): TowerLocal =>
  toRoom(local, { step: { kind: "battle", started: false } });

const startRoomBattle = (local: TowerLocal): void => {
  const play = playState();
  const record = recordNow();
  const next = nextRoom(record);
  if (!next) throw new Error("The Tower has no room left to fight in.");
  const standing = record.standing[next.key];
  const top = next.kind === "warden";
  const wardenLevel = towerTuningFrom(play.content.tuning).warden.level;
  record.battles += 1;
  play.childInput = {
    kind: "battle",
    groupId: local.groupId,
    canRetreat: local.movesLeft > 0,
    disaster: false,
    context: { when: "tower", movesLeft: local.movesLeft, cameFrom: null },
    foe: {
      // The Warden never steps up (DEC-567): his level is read afresh, the difficulty's shift on it.
      level: top
        ? wardenLevel + difficultyShift(play.content.tuning)
        : (standing?.level ?? record.guardLevel),
      ...(standing ? { wounds: standing.wounds } : {}),
      ...(top ? {} : { as: record.guardLevel }),
    },
    tower: {
      fight: `tower:${record.battles}`,
      usedSpells: local.usedSpells,
      ...(top ? { warden: { ...standing?.boss, countLevel: wardenLevel } } : {}),
    },
  };
};

/** DEC-569: what the table's difficulty adds to a foe's level; the base tuning holds the numbers. */
const difficultyShift = (tuning: unknown): number => {
  const shell = shellState();
  const storyId = shell.chosenStoryId ?? shell.boundStoryId;
  const story = shell.stories.find((row) => row.card.id === storyId);
  const setting = story?.settings.find((row) => row.id === "difficulty");
  const chosen = shell.settingValues.difficulty ?? setting?.default;
  if (chosen === undefined || chosen === "normal") return 0;
  const rows = (tuning as { setup?: { difficulty?: Record<string, { foe_level?: unknown }> } })
    ?.setup?.difficulty;
  const shift = rows?.[chosen]?.foe_level;
  if (typeof shift !== "number") {
    throw new Error(`The base tuning gives the difficulty "${chosen}" no foe level (DEC-569).`);
  }
  return shift;
};

/** DEC-689: before the game ends, a story with an end scene asks its group for the last choice. */
const endHook = (local: TowerLocal): TowerLocal => {
  const play = playState();
  const store = ensureQuests(play);
  // The hook runs first: the flag the last choice sets and the outcome both come after this line.
  store.log.push(TOWER_END_HOOK_LOG);
  const scene = store.towerEnd;
  if (!scene) return finish(local, "won");
  const options = scene.options.map((option) => option.id);
  const vote = openVote(heroesOf(play, local.groupId), options);
  return toRoom(local, {
    step: { kind: "last-choice", vote, waited: 0, silentSeconds: silentSecondsNow() },
  });
};

/** What the Tower is asking now, and the action that answers it. */
const pressesOf = (local: TowerLocal): { actionId: string; promptIds: string[] } =>
  local.step.kind === "last-choice"
    ? {
        actionId: LAST_CHOICE_ACTION,
        promptIds: lastChoicePrompts(
          local.step.vote,
          voteIsSilent(local.step),
          shellState().holdings,
        ),
      }
    : { actionId: TOWER_ACTION, promptIds: offersOf(local) };

/** DEC-954: the same seconds as Pick for (DEC-928), read from the battle tuning. */
const silentSecondsNow = (): number =>
  battleTuningFrom(playState().content.tuning).silentSeatSeconds;

/** DEC-566: only a win clears the room; a retreat leaves the Tower; a fall loses the game. */
const afterBattle = (local: TowerLocal, done: BattleDone): TowerLocal => {
  const record = recordNow();
  const room = nextRoom(record);
  if (!room) throw new Error("The Tower has no room the battle was in.");
  const next = { ...local, usedSpells: done.usedSpells ?? local.usedSpells };
  if (done.kind === "won") {
    record.cleared.push(room.key);
    if (room.kind === "stair_guard") record.climbPending = true;
    delete record.standing[room.key];
    if (room.kind !== "warden") return toRoom(next);
    // DEC-656: The Warden's fall wins the Tower.
    ensureChapters(playState()).towerWon = true;
    return endHook(next);
  }
  if (done.foe) record.standing[room.key] = { ...done.foe };
  if (done.kind === "retreated") {
    return finish(next, "left", next.movesLeft - (done.moveSpent ? 1 : 0));
  }
  loseGame(playState());
  return finish(next, "fallen");
};

export const towerLoop: LoopDefinition<TowerLocal, TowerDone> = {
  id: TOWER_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "tower") throw new Error("The Tower needs childInput from the group turn.");
    play.childInput = null;
    openTower(play, shellState().seed);
    return {
      groupId: input.groupId,
      movesLeft: input.movesLeft,
      step: { kind: "room" },
      serial: 0,
      awaitingPress: false,
      outcome: null,
      usedSpells: {},
      refusal: null,
    };
  },
  body: (local, ctx) => {
    // DEC-676: a lost game stops the visit at once.
    if (isGameLost(playState()) || local.outcome) return { local, passComplete: true };
    let current = local;
    if (current.step.kind === "battle") {
      if (!current.step.started) {
        startRoomBattle(current);
        ctx.startChild("battle");
        return {
          local: { ...current, step: { kind: "battle", started: true } },
          passComplete: false,
        };
      }
      const done = ctx.getParentResult() as BattleDone | undefined;
      if (!done?.kind) return { local: current, passComplete: false };
      if (done.kind === "game-lost") return { local: current, passComplete: true };
      current = afterBattle(current, done);
    }
    if (current.outcome) return { local: current, passComplete: true };
    // A vote saved before its clock gets one now.
    if (current.step.kind === "last-choice" && current.step.silentSeconds === undefined) {
      current = {
        ...current,
        step: { ...current.step, waited: 0, silentSeconds: silentSecondsNow() },
      };
    }
    if (current.awaitingPress) return { local: current, passComplete: false };
    const { actionId, promptIds } = pressesOf(current);
    for (const promptId of promptIds) {
      ctx.offerPrompt(promptId, actionId);
      recordOffer(promptId, actionId);
    }
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => local.outcome !== null || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    outcome: local.outcome ?? "left",
    movesLeft: local.movesLeft,
  }),
};

/** One press in the Tower. A press that does not fit is refused, and the shell says so. */
export const handleTowerPress = (local: TowerLocal, promptId: string): TowerLocal => {
  if (!offersOf(local).includes(promptId)) return refused(local);
  const verb = promptId.split("--").at(-1) as TowerVerb;
  if (verb === "retreat") return finish(local, "left", local.movesLeft - 1);
  if (verb === "rest") return rest(local);
  if (verb === "climb") return climb(local);
  if (verb === "continue") return toRoom(local);
  if (verb === "fight") return startBattle(local);
  return openNext(local);
};

/** One hero's vote in the last choice. The vote that decides it ends the Tower won. */
export const handleLastChoicePress = (
  local: TowerLocal,
  promptId: string,
  deviceId?: string,
): TowerLocal => {
  if (local.step.kind !== "last-choice") return refused(local);
  const shell = shellState();
  const asked = local.step;
  const step = pressLastChoice(
    asked.vote,
    promptId,
    deviceId,
    shell.holdings,
    shell.seed,
    voteIsSilent(asked),
  );
  if (!step) return refused(local);
  const store = ensureQuests(playState());
  if (!store.towerEnd) throw new Error("The last choice runs and the game has no end scene.");
  recordVoteStep(store, store.towerEnd, step);
  if (step.kind === "decided") return finish(local, "won");
  return {
    ...local,
    // The re-vote starts the silent seat's clock again; a vote within a round does not.
    step: { ...asked, vote: step.vote, ...(step.kind === "revote" ? { waited: 0 } : {}) },
    awaitingPress: false,
    refusal: null,
  };
};

type LoopRows = readonly { loopId: string; local: unknown }[];

/** The open last choice and its frame, or null. */
const lastChoiceFrame = <Row extends { loopId: string; local: unknown }>(
  stack: readonly Row[],
): { frame: Row; local: TowerLocal; step: LastChoiceStep } | null => {
  const frame = stack.find((row) => row.loopId === TOWER_LOOP_ID);
  const local = frame?.local as TowerLocal | undefined;
  if (!frame || !local || local.outcome || local.step.kind !== "last-choice") return null;
  return { frame, local, step: local.step };
};

/** The open vote as the screens need it, or null. */
export const activeLastChoice = (
  stack: LoopRows,
): { groupId: string; vote: VoteState; silent: boolean } | null => {
  const open = lastChoiceFrame(stack);
  if (!open) return null;
  return { groupId: open.local.groupId, vote: open.step.vote, silent: voteIsSilent(open.step) };
};

/**
 * DEC-954: the silent seat's clock of the open vote round, or null. The host times the `seconds`
 * still to run, as for Pick for, and sends `battle-silent`.
 */
export const openVoteSilence = (stack: LoopRows): { key: string; seconds: number } | null => {
  const open = lastChoiceFrame(stack);
  if (!open || open.step.silentSeconds === undefined || voteIsSilent(open.step)) return null;
  return {
    key: `vote-${open.local.groupId}-r${open.step.vote.round}`,
    seconds: open.step.silentSeconds - (open.step.waited ?? 0),
  };
};

/** DEC-154: a pause or a gear panel holds the clock with `elapsedSeconds` more counted. */
export const holdVoteSilence = (stack: LoopFrame[], key: string, elapsedSeconds: number): void => {
  const open = lastChoiceFrame(stack);
  if (!open || openVoteSilence(stack)?.key !== key) return;
  const waited = (open.step.waited ?? 0) + elapsedSeconds;
  open.frame.local = { ...open.local, step: { ...open.step, waited } };
};

/** The host's `battle-silent` for a vote: offer again, now with "Vote for". False when stale. */
export const applyVoteSilence = (stack: LoopFrame[], key: string): boolean => {
  const open = lastChoiceFrame(stack);
  if (!open || openVoteSilence(stack)?.key !== key) return false;
  open.frame.local = {
    ...open.local,
    step: { ...open.step, waited: open.step.silentSeconds },
    awaitingPress: false,
  };
  return true;
};

export const takeTowerRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = stack.find((row) => row.loopId === TOWER_LOOP_ID);
  const local = frame?.local as TowerLocal | undefined;
  if (!frame || !local?.refusal) return null;
  frame.local = { ...local, refusal: null };
  return local.refusal;
};

/** A restored frame offers its prompts again; the silent seat's clock starts at 0 (DEC-954). */
export const restoreTowerFrame = (local: TowerLocal): TowerLocal => ({
  ...local,
  step: local.step.kind === "last-choice" ? { ...local.step, waited: 0 } : local.step,
  awaitingPress: false,
  refusal: null,
});
