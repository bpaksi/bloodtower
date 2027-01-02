import type { PromptSlot } from "../../loop/runtime.ts";
import type { LoopDefinition } from "../../loop/types.ts";
import {
  applyVirtueChoice,
  hasVirtuePanel,
  type VirtuePanel,
  virtuePanel,
} from "../../rules/virtues/index.ts";
import type { BoardGraph } from "../chapter/board.ts";
import { neighborsOf, spaceName } from "../chapter/board.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { openPieceTask, parsePiecesDone } from "../chapter/pieces.ts";
import { endFirstMove, groupById, type PlayState, playState } from "../chapter/playState.ts";
import { closeDetours } from "../chapter/route.ts";
import { offerPieceTask, pressPieceTask } from "../chapter/sideJobs.ts";
import {
  ENTER_COUNTS,
  ensureClock,
  isFallen,
  isGameLost,
  knownSkulls,
  recordVisit,
  skullsAreOut,
} from "../day/clock.ts";
import { dropEndsTurn } from "../day/night.ts";
import { handleEncounterLeave } from "../encounter/loop.ts";
import { beginGroupTurn, endGroupTurn, turnHasEnded } from "../encounter/picks.ts";
import { hasOpenEvent } from "../event/index.ts";
import { openQuestAt } from "../quest/quest.ts";
import { recordOffer, requestCheckpoint, shellState } from "../session/shellRef.ts";
import { TOWER_ACTION, type TowerDone, towerEnterPrompt } from "../tower/loop.ts";
import { towerOpenAt } from "../tower/unlock.ts";
import {
  applyWardenStrikePick,
  confirmWardenTokenMove,
  heroCanPickStrikeCorruption,
  maybeTriggerWardenEntryStrike,
  parseWardenStrikePrompt,
  parseWardenTokenDonePrompt,
  wardenStrikePromptId,
  wardenTokenDonePromptId,
} from "../warden/state.ts";

export type GroupTurnLocal = {
  groupId: string;
  movesLeft: number;
  awaitingPress: boolean;
  encounterPending: boolean;
  /** Last walk spent all moves on a building space; Enter must be offered before the turn ends (DEC-220). */
  landedOnBuildingWithNoMoves: boolean;
  /**
   * The turn-start virtue step (CU/14, UI-037). `open` shows the board panel until the group's
   * first move; `picks` holds what a virtue that asked was answered this turn, by virtue id, with
   * the label the board mirrors. Absent on a turn saved before CU/14: no panel, no choice.
   */
  virtue?: { open: boolean; picks: Record<string, { optionId: string; label: string }> };
  /**
   * The taps Back can still undo, oldest first (PT-19, Q5.2): the space each one left. Cleared by
   * a trigger, Enter and End turn (Q5.1). Absent on a save made before CU/05: read as empty.
   */
  undo?: { fromSpaceId: string; cameFrom?: string }[];
  /** A correction at 0 moves: the turn waits for End turn instead of ending by itself (Q5.3). */
  awaitEnd?: boolean;
  /** The Tower visit this turn: entered and about to open, or open (MEC-076). */
  tower?: "entered" | "inside";
  /** The Warden fell on this turn (DEC-567): the day ends with it. */
  gameWon?: boolean;
};

/**
 * Does arriving on `spaceId` start an encounter, event, foe or quest scene? Such an arrival is a
 * trigger: it closes the Back window and is never undone (Q5.1, DEC-209). On main an arrival
 * starts a scene only through an event that is already open or a group that is inside a building;
 * a test may pass its own probe.
 */
export type ArrivalProbe = (play: PlayState, groupId: string, spaceId: string) => boolean;

export const defaultArrivalProbe: ArrivalProbe = (play, groupId) =>
  hasOpenEvent(play) ||
  Boolean(groupById(play, groupId)?.insideBuilding) ||
  Boolean(play.warden?.pendingStrike);

const undoOf = (local: GroupTurnLocal) => local.undo ?? [];

export const backPromptId = (groupId: string) => `back--${groupId}`;

/** `gameWon`: The Warden fell, so no later group takes a turn (DEC-567). */
export type GroupTurnResult = { groupId: string; gameWon?: boolean };

const walkPromptId = (groupId: string, spaceId: string) => `walk--${groupId}--${spaceId}`;

const parseWalkPrompt = (promptId: string): string | null => {
  const parts = promptId.split("--");
  if (parts.length < 3 || parts[0] !== "walk") return null;
  return parts.slice(2).join("--");
};

const VIRTUE_PREFIX = "virtue-choice";

/** The press of a virtue's option rides the existing `record` action; the prompt id says which. */
export const virtuePromptId = (groupId: string, virtueId: string, optionId: string) =>
  `${VIRTUE_PREFIX}--${groupId}--${virtueId}--${optionId}`;

const parseVirtuePrompt = (
  promptId: string,
): { groupId: string; virtueId: string; optionId: string } | null => {
  const parts = promptId.split("--");
  if (parts.length < 4 || parts[0] !== VIRTUE_PREFIX) return null;
  return { groupId: parts[1] ?? "", virtueId: parts[2] ?? "", optionId: parts.slice(3).join("--") };
};

export const isVirtuePrompt = (promptId: string): boolean => parseVirtuePrompt(promptId) !== null;

const pickedIds = (local: GroupTurnLocal): Record<string, string> =>
  Object.fromEntries(
    Object.entries(local.virtue?.picks ?? {}).map(([id, pick]) => [id, pick.optionId]),
  );

/** The turn-start virtue panel as the views read it: null once nothing is left to show. */
export const virtuePanelOf = (play: PlayState, local: GroupTurnLocal): VirtuePanel | null => {
  if (!local.virtue) return null;
  const panel = virtuePanel(play, local.groupId, pickedIds(local));
  if (!local.virtue.open && panel.choice === null) return null;
  return panel.lines.length > 0 ? panel : null;
};

/** One button per enabled option of the virtue that asks. The move map never waits for it (DEC-479). */
const offerVirtueChoice = (
  local: GroupTurnLocal,
  ctx: { offerPrompt: (a: string, b: string) => void },
) => {
  if (!local.virtue) return;
  const choice = virtuePanel(playState(), local.groupId, pickedIds(local)).choice;
  if (!choice) return;
  for (const option of choice.options) {
    if (!option.enabled) continue;
    const promptId = virtuePromptId(local.groupId, choice.virtueId, option.id);
    ctx.offerPrompt(promptId, "record");
    recordOffer(promptId, "record");
  }
};

/** Fallen and no open quest: nothing to enter (DEC-910). A fallen building with an open quest stays a place. */
const fallenClosed = (play: PlayState, spaceId: string): boolean =>
  isFallen(play, spaceId) && openQuestAt(play, spaceId) === null;

/**
 * A place to Enter (DEC-641, DEC-951): a standing building, a fallen building with an open quest
 * (DEC-910), or a space with no building that holds an open quest marker.
 */
export const canEnterHere = (play: PlayState, spaceId: string): boolean => {
  const space = play.content.board.spaceById.get(spaceId);
  if (!space) return false;
  if (space.building) return !fallenClosed(play, spaceId);
  return openQuestAt(play, spaceId) !== null;
};

/**
 * True when a standing building is provably empty: no skull has left the reserve, landings are not
 * unknown (after a drop or uncounted restore), and its known count is 0 (never inferred from
 * unavailable). (#1528)
 */
const knownEmptyBuilding = (play: PlayState, spaceId: string): boolean => {
  if (!play.content.board.spaceById.get(spaceId)?.building || isFallen(play, spaceId)) return false;
  const clock = ensureClock(play);
  if (clock.landingsUnknown || skullsAreOut(play)) return false;
  return knownSkulls(clock, spaceId) === 0;
};

/** True where Enter asks for the skulls: a standing building whose count is not provably 0. */
const asksSkulls = (play: PlayState, spaceId: string): boolean =>
  Boolean(play.content.board.spaceById.get(spaceId)?.building) &&
  !isFallen(play, spaceId) &&
  !knownEmptyBuilding(play, spaceId);

/** `enter--<group>--<space>`, and `--<skulls>` at a building: the answer is the press (DEC-1003). */
export const enterPromptId = (groupId: string, spaceId: string, skulls?: number): string =>
  ["enter", groupId, spaceId, ...(skulls === undefined ? [] : [String(skulls)])].join("--");

/** Resolves an Enter press: current offers, plus logged 0..3 counts when replaying a known-empty building (#1528). */
const matchEnterPress = (
  play: PlayState,
  groupId: string,
  spaceId: string,
  promptId: string,
): { promptId: string; skulls: number | null } | undefined => {
  const offered = enterPrompts(play, groupId, spaceId).find((row) => row.promptId === promptId);
  if (offered) return offered;
  if (!knownEmptyBuilding(play, spaceId)) return undefined;
  for (const skulls of ENTER_COUNTS) {
    if (promptId === enterPromptId(groupId, spaceId, skulls)) return { promptId, skulls };
  }
  return undefined;
};
const enterPrompts = (play: PlayState, groupId: string, spaceId: string) =>
  asksSkulls(play, spaceId)
    ? ENTER_COUNTS.map((skulls) => ({ promptId: enterPromptId(groupId, spaceId, skulls), skulls }))
    : [
        {
          promptId: enterPromptId(groupId, spaceId),
          skulls: knownEmptyBuilding(play, spaceId) ? 0 : null,
        },
      ];

/**
 * The presses a saved game had open, as this version offers them. A save from before #1221 stopped
 * outside a building with one Enter and no count, which nothing here answers.
 */
export const countedEnterOffers = (play: PlayState, offered: PromptSlot[]): PromptSlot[] =>
  offered.flatMap((offer) => {
    const [, groupId = "", spaceId = "", asked] = offer.promptId.split("--");
    return offer.actionId !== "enter" || asked !== undefined
      ? [offer]
      : enterPrompts(play, groupId, spaceId).map(({ promptId }) => ({ ...offer, promptId }));
  });

const offerEnter = (
  play: PlayState,
  groupId: string,
  spaceId: string,
  ctx: { offerPrompt: (a: string, b: string) => void },
) => {
  for (const { promptId } of enterPrompts(play, groupId, spaceId)) {
    ctx.offerPrompt(promptId, "enter");
    recordOffer(promptId, "enter");
  }
};

const offerWardenPrompts = (
  play: PlayState,
  ctx: { offerPrompt: (a: string, b: string) => void },
): boolean => {
  const token = play.warden?.pendingTokenMove;
  if (token) {
    const promptId = wardenTokenDonePromptId(play.dayNumber, token.reason);
    ctx.offerPrompt(promptId, "continue");
    recordOffer(promptId, "continue");
    return true;
  }
  const strike = play.warden?.pendingStrike;
  if (strike) {
    for (const heroId of strike.pendingHeroIds) {
      if (heroCanPickStrikeCorruption(play, heroId)) {
        const corruptId = wardenStrikePromptId(strike.day, heroId, "corruption");
        ctx.offerPrompt(corruptId, "choose");
        recordOffer(corruptId, "choose");
      }
      const hpId = wardenStrikePromptId(strike.day, heroId, "hp");
      ctx.offerPrompt(hpId, "choose");
      recordOffer(hpId, "choose");
    }
    return true;
  }
  return false;
};

const hasPendingWarden = (play: PlayState): boolean =>
  Boolean(play.warden?.pendingTokenMove || play.warden?.pendingStrike);

/** The Board prompt this turn waits on (#1385), or null. */
const pendingPieces = (play: PlayState) => openPieceTask(tryChapters(play));

/** The save after a Board prompt changed, so Continue never asks twice or forgets one. */
const checkpointPieces = (play: PlayState): void => {
  const gameId = shellState().activeGameId;
  if (gameId) requestCheckpoint(gameId, play.dayNumber);
};

const offerMoveMap = (
  local: GroupTurnLocal,
  ctx: { offerPrompt: (a: string, b: string) => void },
) => {
  const play = playState();
  const group = groupById(play, local.groupId);
  if (!group || group.insideBuilding) return;

  const board = play.content.board;
  const here = board.spaceById.get(group.spaceId);
  if (!here) return;

  for (const neighbor of neighborsOf(board, group.spaceId)) {
    if (local.movesLeft < 1) break;
    const promptId = walkPromptId(local.groupId, neighbor.id);
    ctx.offerPrompt(promptId, "walk");
    recordOffer(promptId, "walk");
  }

  if (canEnterHere(play, group.spaceId)) {
    offerEnter(play, local.groupId, group.spaceId, ctx);
  }

  // DEC-363: from a space touching the Tower, for 1 move.
  if (local.movesLeft >= 1 && towerOpenAt(play, group.spaceId)) {
    const promptId = towerEnterPrompt(local.groupId);
    ctx.offerPrompt(promptId, TOWER_ACTION);
    recordOffer(promptId, TOWER_ACTION);
  }

  offerVirtueChoice(local, ctx);
  offerBack(local, ctx);
  offerEndTurn(local, ctx);
};

/** End turn, unless tonight's skull ends this turn (DEC-1004): then the Tower is the button. */
const offerEndTurn = (
  local: GroupTurnLocal,
  ctx: { offerPrompt: (a: string, b: string) => void },
) => {
  if (dropEndsTurn(playState(), local.groupId)) return;
  const endId = `end-turn--${local.groupId}`;
  ctx.offerPrompt(endId, "end-turn");
  recordOffer(endId, "end-turn");
};

const offerBack = (local: GroupTurnLocal, ctx: { offerPrompt: (a: string, b: string) => void }) => {
  if (undoOf(local).length === 0) return;
  const promptId = backPromptId(local.groupId);
  ctx.offerPrompt(promptId, "back");
  recordOffer(promptId, "back");
};

const offerEnterOrEndTurn = (
  local: GroupTurnLocal,
  ctx: { offerPrompt: (a: string, b: string) => void },
) => {
  const group = groupById(playState(), local.groupId);
  if (!group) return;
  if (canEnterHere(playState(), group.spaceId)) {
    offerEnter(playState(), local.groupId, group.spaceId, ctx);
  }
  offerVirtueChoice(local, ctx);
  offerBack(local, ctx);
  offerEndTurn(local, ctx);
};

export const groupTurnLoop: LoopDefinition<GroupTurnLocal, GroupTurnResult> = {
  id: "group-turn",
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (!input || input.kind !== "group-turn") {
      throw new Error("Group turn needs childInput from the day loop.");
    }
    play.childInput = null;
    beginGroupTurn(play, input.groupId);
    return {
      groupId: input.groupId,
      movesLeft: input.moves,
      awaitingPress: false,
      encounterPending: false,
      landedOnBuildingWithNoMoves: false,
      virtue: { open: hasVirtuePanel(play, input.groupId), picks: {} },
      undo: [],
    };
  },
  body: (local, ctx) => {
    const play = playState();
    const group = groupById(play, local.groupId);

    // DEC-676: a third corruption stops the turn at once.
    if (isGameLost(play)) return { local, passComplete: true };

    if (local.encounterPending) {
      const done = ctx.getParentResult() as { left?: boolean; movesLeft?: number } | undefined;
      if (!done?.left) {
        return { local, passComplete: false };
      }
      // The picks spent moves inside the building; the walk goes on with what is left (UI-043).
      local = {
        ...local,
        encounterPending: false,
        awaitingPress: false,
        ...(done.movesLeft !== undefined ? { movesLeft: done.movesLeft } : {}),
      };
    }

    // DEC-468: an Uncertain pick ended the turn; the moves left are lost.
    if (turnHasEnded(play, local.groupId) && local.movesLeft > 0 && !group?.insideBuilding) {
      local = { ...local, movesLeft: 0, landedOnBuildingWithNoMoves: false, undo: [] };
    }

    // #1385: the turn waits while the table moves a quest's piece. It comes after the Warden's
    // prompts and before the Tower opens, so the Board is right before anything else happens on it.
    const pieces = pendingPieces(play);
    if (pieces && local.tower !== "inside" && !hasPendingWarden(play)) {
      if (local.awaitingPress) return { local, passComplete: false };
      offerPieceTask(play, ctx);
      return { local: { ...local, awaitingPress: true }, passComplete: false };
    }

    if (local.tower === "entered") {
      play.childInput = { kind: "tower", groupId: local.groupId, movesLeft: local.movesLeft };
      ctx.startChild("tower");
      return { local: { ...local, tower: "inside" }, passComplete: false };
    }
    if (local.tower === "inside") {
      const done = ctx.getParentResult() as Partial<TowerDone> | undefined;
      if (!done?.outcome) return { local, passComplete: false };
      const { tower: _visit, ...rest } = local;
      local = { ...rest, awaitingPress: false, movesLeft: done.movesLeft ?? local.movesLeft };
      // DEC-567: The Warden has fallen. The turn is over and no move or Back is offered again.
      if (done.outcome === "won") {
        return {
          local: {
            ...local,
            movesLeft: 0,
            undo: [],
            awaitEnd: false,
            landedOnBuildingWithNoMoves: false,
            gameWon: true,
          },
          passComplete: true,
        };
      }
    }

    if (group?.insideBuilding) {
      play.childInput = { kind: "encounter", groupId: local.groupId, movesLeft: local.movesLeft };
      ctx.startChild("encounter");
      return { local: { ...local, encounterPending: true }, passComplete: false };
    }

    // #1161 / #1164: hold the turn until Warden token confirmation or daytime strike picks finish.
    if (hasPendingWarden(play)) {
      if (!local.awaitingPress) {
        offerWardenPrompts(play, ctx);
        return { local: { ...local, awaitingPress: true }, passComplete: false };
      }
      return { local, passComplete: false };
    }

    if (local.movesLeft <= 0) {
      if (
        local.landedOnBuildingWithNoMoves &&
        group &&
        !group.insideBuilding &&
        canEnterHere(play, group.spaceId)
      ) {
        if (!local.awaitingPress) {
          offerEnterOrEndTurn(local, ctx);
          return { local: { ...local, awaitingPress: true }, passComplete: false };
        }
        return { local, passComplete: false };
      }
      // The last move was a tap Back can still give back (Q5.1): the turn waits for Back or End turn.
      if ((undoOf(local).length > 0 || local.awaitEnd) && group && !group.insideBuilding) {
        if (!local.awaitingPress) {
          offerEnterOrEndTurn(local, ctx);
          return { local: { ...local, awaitingPress: true }, passComplete: false };
        }
        return { local, passComplete: false };
      }
      return { local, passComplete: true };
    }

    if (!local.awaitingPress) {
      offerMoveMap(local, ctx);
      return { local: { ...local, awaitingPress: true }, passComplete: false };
    }

    return { local, passComplete: false };
  },
  exit: (local) => {
    const play = playState();
    if (isGameLost(play) || local.gameWon) return true;
    if (hasPendingWarden(play) || pendingPieces(play)) return false;
    const group = groupById(play, local.groupId);
    if (group?.insideBuilding || local.tower) return false;
    if (local.landedOnBuildingWithNoMoves && group && !group.insideBuilding) {
      if (canEnterHere(play, group.spaceId)) return false;
    }
    return (
      local.movesLeft <= 0 &&
      !local.encounterPending &&
      undoOf(local).length === 0 &&
      !local.awaitEnd
    );
  },
  resultUp: (local) => {
    // DEC-472, DEC-473: turn-end gold losses, once (an Uncertain pick already ended the turn).
    if (!isGameLost(playState())) endGroupTurn(playState(), local.groupId);
    return { groupId: local.groupId, ...(local.gameWon ? { gameWon: true } : {}) };
  },
};

export const applyWalk = (groupId: string, targetSpaceId: string): boolean => {
  const play = playState();
  const group = groupById(play, groupId);
  if (!group || group.insideBuilding) return false;
  const board = play.content.board;
  const neighbor = neighborsOf(board, group.spaceId).find((s) => s.id === targetSpaceId);
  if (!neighbor) return false;
  group.cameFrom = group.spaceId;
  group.spaceId = targetSpaceId;
  endFirstMove(play);
  maybeTriggerWardenEntryStrike(play, targetSpaceId);
  return true;
};

export const applyEnter = (groupId: string, spaceId: string): boolean => {
  const play = playState();
  const group = groupById(play, groupId);
  if (!group || group.spaceId !== spaceId) return false;
  if (!canEnterHere(play, spaceId)) return false;
  group.insideBuilding = true;
  endFirstMove(play);
  return true;
};

/**
 * A press of a virtue's option. First press wins: a virtue already answered this turn refuses a
 * second one (it is no longer offered, so only a stale press gets here). A refusal changes nothing;
 * `virtuePressRefusal` tells the shell, which logs it.
 */
const pressVirtueChoice = (
  local: GroupTurnLocal,
  press: { groupId: string; virtueId: string; optionId: string },
): GroupTurnLocal => {
  const reopened = { ...local, awaitingPress: false };
  if (!local.virtue || press.groupId !== local.groupId) return reopened;
  if (local.virtue.picks[press.virtueId]) return reopened;
  const label = applyVirtueChoice(playState(), local.groupId, press.virtueId, press.optionId);
  if (label === null) return reopened;
  return {
    ...reopened,
    virtue: {
      ...local.virtue,
      picks: { ...local.virtue.picks, [press.virtueId]: { optionId: press.optionId, label } },
    },
  };
};

/**
 * The words for a virtue press the turn did not take, or null when it took it. The shell logs and
 * toasts it (CLAUDE.md, Errors). Read after the press, from the same local the press produced.
 */
export const virtuePressRefusal = (
  local: GroupTurnLocal,
  promptId: string,
  actionId: string,
): string | null => {
  const press = parseVirtuePrompt(promptId);
  if (actionId !== "record" || !press) return null;
  if (local.virtue?.picks[press.virtueId]?.optionId === press.optionId) return null;
  return `The virtue ${press.virtueId} could not take "${press.optionId}", so nothing changed.`;
};

/** The turn is over and the moves left are lost: End turn, or tonight's skull (DEC-149, DEC-1004). */
export const endTurnNow = (local: GroupTurnLocal): GroupTurnLocal => {
  endFirstMove(playState());
  return {
    ...local,
    ...(local.virtue ? { virtue: { ...local.virtue, open: false } } : {}),
    movesLeft: 0,
    awaitingPress: false,
    landedOnBuildingWithNoMoves: false,
    undo: [],
    awaitEnd: false,
  };
};

/** The group stands on the Board, between moves. Inside a building, Tower, or Warden step it does not. */
export const isBetweenMoves = (play: PlayState, local: GroupTurnLocal): boolean =>
  !local.encounterPending &&
  !local.tower &&
  !groupById(play, local.groupId)?.insideBuilding &&
  !hasPendingWarden(play) &&
  !pendingPieces(play);

export const handleGroupTurnPress = (
  local: GroupTurnLocal,
  promptId: string,
  actionId: string,
  arrivalProbe: ArrivalProbe = defaultArrivalProbe,
): GroupTurnLocal => {
  const tokenPress = parseWardenTokenDonePrompt(promptId);
  if (actionId === "continue" && tokenPress) {
    confirmWardenTokenMove(playState(), tokenPress.day, tokenPress.reason);
    return { ...local, awaitingPress: false };
  }

  const strikePress = parseWardenStrikePrompt(promptId);
  if (actionId === "choose" && strikePress) {
    applyWardenStrikePick(playState(), strikePress.day, strikePress.heroId, strikePress.choice);
    return { ...local, awaitingPress: false };
  }

  if (parsePiecesDone(promptId) !== null || pendingPieces(playState())) {
    // Nothing else moves while a prompt is open, and a late Done changes nothing.
    const play = playState();
    if (pressPieceTask(play, promptId, actionId)) checkpointPieces(play);
    return { ...local, awaitingPress: false };
  }

  // Regroup is the only step that splits or joins (DEC-640). A mid-turn press is refused.
  if (actionId === "split" || actionId === "join" || actionId === "regroup") {
    return { ...local, awaitingPress: false };
  }

  const virtue = parseVirtuePrompt(promptId);
  if (actionId === "record" && virtue) {
    return pressVirtueChoice(local, virtue);
  }

  // The panel is for the start of the turn: the first move, Enter or End turn closes it.
  if (
    local.virtue?.open &&
    (actionId === "walk" ||
      actionId === "enter" ||
      actionId === "end-turn" ||
      actionId === TOWER_ACTION)
  ) {
    local = { ...local, virtue: { ...local.virtue, open: false } };
  }

  // MEC-076 .1 and .2: Enter the Tower spends 1 move and, like Enter, closes the Back window.
  if (actionId === TOWER_ACTION) {
    const group = groupById(playState(), local.groupId);
    if (
      promptId !== towerEnterPrompt(local.groupId) ||
      local.movesLeft < 1 ||
      !group ||
      group.insideBuilding ||
      !towerOpenAt(playState(), group.spaceId)
    ) {
      return { ...local, awaitingPress: false };
    }
    const play = playState();
    endFirstMove(play);
    // DEC-968: the first group in closes the side jobs. A story that names its pieces closes them at
    // the press, so the table clears the Board before the Tower opens; `openTower` then finds none.
    if (tryChapters(play)?.plan.pieces && closeDetours(play).length > 0) checkpointPieces(play);
    return {
      ...local,
      movesLeft: local.movesLeft - 1,
      awaitingPress: false,
      landedOnBuildingWithNoMoves: false,
      undo: [],
      awaitEnd: false,
      tower: "entered",
    };
  }

  if (actionId === "end-turn" && promptId === `end-turn--${local.groupId}`) {
    return endTurnNow(local);
  }

  // Back (PT-19, Q5.2): one tap per press, back to the turn start or the last trigger. The seeded
  // stream is never touched (DEC-209), no hero changes, no tower command.
  if (actionId === "back") {
    const undo = undoOf(local);
    const last = undo.at(-1);
    const group = groupById(playState(), local.groupId);
    if (promptId !== backPromptId(local.groupId) || !last || !group || group.insideBuilding) {
      return { ...local, awaitingPress: false };
    }
    group.spaceId = last.fromSpaceId;
    if (last.cameFrom === undefined) delete group.cameFrom;
    else group.cameFrom = last.cameFrom;
    return {
      ...local,
      movesLeft: local.movesLeft + 1,
      awaitingPress: false,
      landedOnBuildingWithNoMoves: false,
      undo: undo.slice(0, -1),
    };
  }

  if (actionId === "walk") {
    const spaceId = parseWalkPrompt(promptId);
    if (!spaceId || local.movesLeft < 1) return { ...local, awaitingPress: false };
    const before = groupById(playState(), local.groupId);
    const fromSpaceId = before?.spaceId;
    const cameFrom = before?.cameFrom;
    if (!fromSpaceId || !applyWalk(local.groupId, spaceId)) {
      return { ...local, awaitingPress: false };
    }
    // A trigger closes the Back window and is never undone (Q5.1).
    const triggered = arrivalProbe(playState(), local.groupId, spaceId);
    const step = { fromSpaceId, ...(cameFrom === undefined ? {} : { cameFrom }) };
    const undo = triggered ? [] : [...undoOf(local), step];
    const movesLeft = local.movesLeft - 1;
    const landedOnBuildingWithNoMoves = movesLeft <= 0 && canEnterHere(playState(), spaceId);
    return {
      ...local,
      movesLeft,
      awaitingPress: false,
      landedOnBuildingWithNoMoves,
      undo,
    };
  }

  if (actionId === "enter") {
    const play = playState();
    const group = groupById(play, local.groupId);
    const press = group ? matchEnterPress(play, local.groupId, group.spaceId, promptId) : undefined;
    if (!group || !press || !applyEnter(local.groupId, group.spaceId)) {
      return { ...local, awaitingPress: false };
    }
    if (press.skulls !== null) recordVisit(play, group.id, group.spaceId, press.skulls);
    return { ...local, awaitingPress: false, landedOnBuildingWithNoMoves: false, undo: [] };
  }

  if (actionId === "leave" && promptId === `leave--${local.groupId}`) {
    handleEncounterLeave(local.groupId);
    return { ...local, awaitingPress: false };
  }

  return { ...local, awaitingPress: false };
};

export const formatGroupAction = (
  board: BoardGraph,
  promptId: string,
  actionId: string,
): string => {
  if (actionId === "walk") {
    const spaceId = parseWalkPrompt(promptId);
    return spaceId ? `walk ${spaceName(board, spaceId)}` : "walk";
  }
  if (actionId === "enter") return "enter";
  if (actionId === "leave") return "leave";
  if (actionId === "end-turn") return "end turn";
  if (actionId === "back") return "back";
  if (actionId === TOWER_ACTION) return "enter the Tower";
  return `${actionId}`;
};
