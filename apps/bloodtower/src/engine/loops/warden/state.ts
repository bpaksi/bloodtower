import { gainCorruption } from "../../rules/corruption/index.ts";
import { spaceName } from "../chapter/board.ts";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { routeUnlockFired } from "../chapter/route.ts";
import {
  ensureClock,
  heroSheet,
  isFallen,
  isGameLost,
  knownSkulls,
  recordWardenArrivalSkull,
  reportFallen,
  setHeroSheet,
} from "../day/clock.ts";
import { CORRUPTION_LOSS_LIMIT } from "../day/rules.ts";
import { ensureQuests } from "../quest/store.ts";
import { tryShellState } from "../session/shellRef.ts";
import {
  pickWardenTarget,
  WARDEN_COPY,
  WARDEN_TOWER_ORIGIN,
  wardenNextStep,
  wardenSpaceLabel,
  wardenStrikeHpLoss,
} from "./rules.ts";

export type WardenStatus = "unborn" | "roaming" | "returned";

export type WardenLastNight = {
  day: number;
  kind: "moved" | "arrived-building" | "arrived-wild" | "cancelled-by-lock" | "returned";
  fromSpaceId?: string | null;
  toSpaceId?: string | null;
  spaceName?: string | null;
  skullPlaced?: boolean;
};

export type WardenTokenMove = {
  reason: "enter" | "move" | "return";
  fromSpaceId: string | null;
  toSpaceId: string | null;
  spaceName: string | null;
  buildingSkull?: boolean;
};

export type WardenFallenCheck = {
  day: number;
  spaceId: string;
  spaceName: string;
};

export type WardenStrike = {
  day: number;
  spaceId: string;
  spaceName: string;
  chapter: number;
  hpLoss: number;
  groupIds: string[];
  heroIds: string[];
  pendingHeroIds: string[];
  choices: Record<string, "corruption" | "hp">;
};

export type WardenState = {
  status: WardenStatus;
  spaceId: string | null;
  targetGroupId: string | null;
  targetSpaceId: string | null;
  daysToTarget: number | null;
  struckDay: number | null;
  returnedDay: number | null;
  lastNight?: WardenLastNight | null;
  pendingTokenMove?: WardenTokenMove | null;
  pendingFallenCheck?: WardenFallenCheck | null;
  pendingStrike?: WardenStrike | null;
};

let replayingNoWarden = false;

/** Runs `step` under the pre-Warden engine rule during replay of older saves (before `0.0.0-warden-bazaar`). */
export const withNoWarden = <T>(step: () => T): T => {
  const before = replayingNoWarden;
  replayingNoWarden = true;
  try {
    return step();
  } finally {
    replayingNoWarden = before;
  }
};

export const isNoWardenReplay = (): boolean => replayingNoWarden;

/** True when this story's route enables 1.0 Warden roaming (The Ruined Keep). */
export const storyHasWardenRoaming = (play: PlayState): boolean =>
  Boolean(tryChapters(play)?.plan.route?.wardenRoamsAfter);

/** Prompt builders and parsers for Warden token confirmation, fallen check, and strike picks. */
export const wardenTokenDonePromptId = (day: number, reason: WardenTokenMove["reason"]): string =>
  `warden-token-done--${day}--${reason}`;

export const parseWardenTokenDonePrompt = (
  promptId: string,
): { day: number; reason: WardenTokenMove["reason"] } | null => {
  const parts = promptId.split("--");
  if (parts.length !== 3 || parts[0] !== "warden-token-done") return null;
  const day = Number(parts[1]);
  const reason = parts[2];
  if (!Number.isInteger(day) || day < 1) return null;
  if (reason !== "enter" && reason !== "move" && reason !== "return") return null;
  return { day, reason };
};

export const wardenFallenPromptId = (day: number, answer: "yes" | "no"): string =>
  `warden-fallen--${day}--${answer}`;

export const parseWardenFallenPrompt = (
  promptId: string,
): { day: number; answer: "yes" | "no" } | null => {
  const parts = promptId.split("--");
  if (parts.length !== 3 || parts[0] !== "warden-fallen") return null;
  const day = Number(parts[1]);
  const answer = parts[2];
  if (!Number.isInteger(day) || day < 1) return null;
  if (answer !== "yes" && answer !== "no") return null;
  return { day, answer };
};

export const wardenStrikePromptId = (
  day: number,
  heroId: string,
  choice: "corruption" | "hp",
): string => `warden-strike--${day}--${heroId}--${choice}`;

export const parseWardenStrikePrompt = (
  promptId: string,
): { day: number; heroId: string; choice: "corruption" | "hp" } | null => {
  const parts = promptId.split("--");
  if (parts.length !== 4 || parts[0] !== "warden-strike") return null;
  const day = Number(parts[1]);
  const heroId = parts[2];
  const choice = parts[3];
  if (!Number.isInteger(day) || day < 1 || !heroId) return null;
  if (choice !== "corruption" && choice !== "hp") return null;
  return { day, heroId, choice };
};

export const isWardenPrompt = (promptId: string): boolean =>
  parseWardenTokenDonePrompt(promptId) !== null ||
  parseWardenFallenPrompt(promptId) !== null ||
  parseWardenStrikePrompt(promptId) !== null;

const blankWarden = (): WardenState => ({
  status: "unborn",
  spaceId: null,
  targetGroupId: null,
  targetSpaceId: null,
  daysToTarget: null,
  struckDay: null,
  returnedDay: null,
  lastNight: null,
  pendingTokenMove: null,
  pendingFallenCheck: null,
  pendingStrike: null,
});

/** Recomputes the Warden's nearest-group target when he is roaming. */
export const refreshWardenTarget = (
  play: PlayState,
  groupsInTower: ReadonlySet<string> = new Set(),
): void => {
  const warden = play.warden;
  if (!warden || warden.status !== "roaming" || !warden.spaceId) return;
  const target = pickWardenTarget(play, warden.spaceId, groupsInTower);
  if (!target) {
    warden.targetGroupId = null;
    warden.targetSpaceId = null;
    warden.daysToTarget = null;
    return;
  }
  warden.targetGroupId = target.groupId;
  warden.targetSpaceId = target.spaceId;
  warden.daysToTarget = target.distance;
};

/**
 * Idempotent initialization when an old save (without `play.warden`) crosses into the Warden-enabled
 * engine version (during replay or live Continue). Non-roaming stories stay `undefined`.
 */
export const ensureWardenOnUpgrade = (
  play: PlayState,
  groupsInTower: ReadonlySet<string> = new Set(),
): WardenState | null => {
  if (replayingNoWarden) return null;
  if (!storyHasWardenRoaming(play)) return null;
  if (play.warden) {
    refreshWardenTarget(play, groupsInTower);
    return play.warden;
  }
  const chapters = tryChapters(play);
  const route = chapters?.plan.route;
  if (!chapters || !route?.wardenRoamsAfter) return null;
  const done = ensureQuests(play).done;
  const warden = blankWarden();
  if (routeUnlockFired(play, chapters) === true) {
    warden.status = "returned";
  } else if (done.includes(route.wardenRoamsAfter)) {
    warden.status = "roaming";
    warden.spaceId = WARDEN_TOWER_ORIGIN;
  }
  play.warden = warden;
  refreshWardenTarget(play, groupsInTower);
  return warden;
};

/**
 * Called when a quest completes (`quest.ts`).
 * - If it is `route.wardenRoamsAfter` (The Barrow), Warden enters at the Tower edge and requests token placement.
 * - If it is `route.unlockQuest` (The Lock), Warden immediately returns to the Tower (DEC-976, DEC-977).
 */
export const onQuestCompletedForWarden = (
  play: PlayState,
  questId: string,
  groupsInTower: ReadonlySet<string> = new Set(),
): void => {
  if (replayingNoWarden) return;
  const chapters = tryChapters(play);
  const route = chapters?.plan.route;
  if (!chapters || !route?.wardenRoamsAfter) return;
  const warden = play.warden ?? blankWarden();
  play.warden = warden;

  if (questId === route.wardenRoamsAfter && warden.status === "unborn") {
    warden.status = "roaming";
    warden.spaceId = WARDEN_TOWER_ORIGIN;
    warden.pendingTokenMove = {
      reason: "enter",
      fromSpaceId: null,
      toSpaceId: WARDEN_TOWER_ORIGIN,
      spaceName: null,
    };
    refreshWardenTarget(play, groupsInTower);
    return;
  }

  if (questId === route.unlockQuest && warden.status === "roaming") {
    const prevSpace = warden.spaceId;
    warden.status = "returned";
    warden.returnedDay = play.dayNumber;
    warden.spaceId = null;
    warden.targetGroupId = null;
    warden.targetSpaceId = null;
    warden.daysToTarget = null;
    warden.pendingFallenCheck = null;
    warden.pendingTokenMove = {
      reason: "return",
      fromSpaceId: prevSpace,
      toSpaceId: null,
      spaceName: null,
    };
  }
};

/** Confirms the physical Warden token move (`MEC-034 .27`). Returns false when no matching prompt is open. */
export const confirmWardenTokenMove = (
  play: PlayState,
  day: number,
  reason: WardenTokenMove["reason"],
): boolean => {
  const warden = play.warden;
  if (!warden?.pendingTokenMove) return false;
  if (day !== play.dayNumber || warden.pendingTokenMove.reason !== reason) return false;
  warden.pendingTokenMove = null;
  return true;
};

/** Starts a Board strike on every group currently sharing `spaceId` (once per day, DEC-775). */
export const startWardenStrikeAt = (
  play: PlayState,
  spaceId: string,
  groupsInTower: ReadonlySet<string> = new Set(),
): WardenStrike | null => {
  if (replayingNoWarden || isGameLost(play)) return null;
  const warden = play.warden;
  if (!warden || warden.status !== "roaming" || warden.spaceId !== spaceId) return null;
  if (warden.struckDay === play.dayNumber) return null;
  if (warden.pendingStrike) return warden.pendingStrike;

  const struckGroups = play.groups.filter(
    (group) => !groupsInTower.has(group.id) && group.spaceId === spaceId,
  );
  if (struckGroups.length === 0) return null;

  const heroIds = struckGroups.flatMap((group) => group.heroIds);
  if (heroIds.length === 0) return null;

  const chapter = tryChapters(play)?.current ?? 1;
  const strike: WardenStrike = {
    day: play.dayNumber,
    spaceId,
    spaceName: spaceName(play.content.board, spaceId),
    chapter,
    hpLoss: wardenStrikeHpLoss(chapter),
    groupIds: struckGroups.map((g) => g.id),
    heroIds,
    pendingHeroIds: [...heroIds],
    choices: {},
  };
  warden.pendingStrike = strike;
  return strike;
};

/**
 * Checks whether a group entering `spaceId` (via walk or battle retreat) triggers a daytime strike.
 * Returns true if a strike started.
 */
export const maybeTriggerWardenEntryStrike = (
  play: PlayState,
  spaceId: string,
  groupsInTower: ReadonlySet<string> = new Set(),
): boolean => startWardenStrikeAt(play, spaceId, groupsInTower) !== null;

/** True when a hero can still pick "Take a corruption" on a Warden strike (MEC-013: < 2 corruptions). */
export const heroCanPickStrikeCorruption = (play: PlayState, heroId: string): boolean => {
  const sheet = heroSheet(ensureClock(play), heroId);
  return sheet.corruptions < CORRUPTION_LOSS_LIMIT - 1;
};

/**
 * Applies one hero's strike pick (`corruption` or `hp`).
 * Clamps HP at `Math.max(Math.min(hp, 1), hp - loss)` so 0 HP is never healed; unknown HP stays unavailable.
 */
export const applyWardenStrikePick = (
  play: PlayState,
  day: number,
  heroId: string,
  choice: "corruption" | "hp",
  heroNameOf: (id: string) => string = (id) => id,
): { ok: true; done: boolean; line: string } | { ok: false; reason: string } => {
  const warden = play.warden;
  const strike = warden?.pendingStrike;
  if (!warden || !strike) return { ok: false, reason: "No Warden strike is active." };
  if (day !== strike.day) return { ok: false, reason: "This strike prompt is from another day." };
  if (!strike.pendingHeroIds.includes(heroId)) {
    return { ok: false, reason: `${heroNameOf(heroId)} already picked for this strike.` };
  }
  if (choice === "corruption" && !heroCanPickStrikeCorruption(play, heroId)) {
    return {
      ok: false,
      reason: `${heroNameOf(heroId)} already holds 2 corruptions and cannot take another.`,
    };
  }

  const clock = ensureClock(play);
  if (choice === "corruption") {
    gainCorruption(play, tryShellState()?.seed ?? "warden-strike", heroId);
  } else {
    const sheet = heroSheet(clock, heroId);
    if (sheet.hp) {
      const nextHp = Math.max(Math.min(sheet.hp.hp, 1), sheet.hp.hp - strike.hpLoss);
      setHeroSheet(play, heroId, { ...sheet, hp: { hp: nextHp, max: sheet.hp.max } });
    }
  }

  strike.choices[heroId] = choice;
  strike.pendingHeroIds = strike.pendingHeroIds.filter((id) => id !== heroId);
  const heroLabel = heroNameOf(heroId);
  const line =
    choice === "corruption"
      ? WARDEN_COPY.strikeTookCorruption(heroLabel)
      : WARDEN_COPY.strikeTookHp(heroLabel, strike.hpLoss);

  const done = strike.pendingHeroIds.length === 0;
  if (done) {
    warden.struckDay = strike.day;
    clock.effects.push(WARDEN_COPY.effectStrike(strike.spaceName));
    warden.pendingStrike = null;
  }
  return { ok: true, done, line };
};

export type WardenNightOutcome =
  | { kind: "none" }
  | { kind: "cancelled-by-lock" }
  | {
      kind: "moved";
      toSpaceId: string;
      needsTokenConfirm: true;
      needsFallenCheck: boolean;
      lost: boolean;
    };

/**
 * Runs MEC-034 .23 at day's close (after skull drops, before `check`).
 * Handles:
 *  - Cancelled-by-Lock night (DEC-977)
 *  - Distance-0 stay-put (no move, no skull, no strike)
 *  - 1-space move toward nearest group (DEC-1013, DEC-1016)
 *  - Arrival skull on standing building only, branching on `knownSkulls` (never `landingsUnknown`)
 *  - Pushing night effect words to `clock.effects`
 */
export const runWardenNightMove = (
  play: PlayState,
  groupsInTower: ReadonlySet<string> = new Set(),
): WardenNightOutcome => {
  if (replayingNoWarden || isGameLost(play)) return { kind: "none" };
  const warden = ensureWardenOnUpgrade(play, groupsInTower);
  if (!warden) return { kind: "none" };
  const clock = ensureClock(play);

  // DEC-977: The Lock completed today cancels tonight's move, arrival skull, and strike.
  if (warden.status === "returned") {
    if (warden.returnedDay === play.dayNumber && warden.lastNight?.day !== play.dayNumber) {
      warden.lastNight = { day: play.dayNumber, kind: "cancelled-by-lock" };
      clock.effects.push(WARDEN_COPY.effectCancelledByLock);
      return { kind: "cancelled-by-lock" };
    }
    return { kind: "none" };
  }

  if (warden.status !== "roaming" || !warden.spaceId) return { kind: "none" };

  refreshWardenTarget(play, groupsInTower);
  if (!warden.targetSpaceId || warden.daysToTarget === null || warden.daysToTarget === 0) {
    // Distance 0 or no on-Board target: no move, no second skull, no strike (DEC-1036).
    return { kind: "none" };
  }

  const fromSpaceId = warden.spaceId;
  const nextSpaceId = wardenNextStep(play.content.board, fromSpaceId, warden.targetSpaceId);
  if (!nextSpaceId) return { kind: "none" };

  const space = play.content.board.spaceById.get(nextSpaceId);
  const label = space?.name ?? nextSpaceId;
  warden.spaceId = nextSpaceId;

  const isStandingBuilding = Boolean(space?.building) && !isFallen(play, nextSpaceId);
  let skullPlaced = false;
  let needsFallenCheck = false;

  if (isStandingBuilding) {
    const knownBefore = knownSkulls(clock, nextSpaceId);
    const arrival = recordWardenArrivalSkull(play, nextSpaceId);
    skullPlaced = arrival.spent;
    if (arrival.spent && !isGameLost(play) && knownBefore === null) {
      needsFallenCheck = true;
      warden.pendingFallenCheck = {
        day: play.dayNumber,
        spaceId: nextSpaceId,
        spaceName: label,
      };
    }
  }

  warden.lastNight = {
    day: play.dayNumber,
    kind: skullPlaced ? "arrived-building" : "arrived-wild",
    fromSpaceId,
    toSpaceId: nextSpaceId,
    spaceName: label,
    skullPlaced,
  };
  warden.pendingTokenMove = {
    reason: "move",
    fromSpaceId,
    toSpaceId: nextSpaceId,
    spaceName: label,
    buildingSkull: skullPlaced,
  };

  clock.effects.push(
    skullPlaced ? WARDEN_COPY.effectArriveBuilding(label) : WARDEN_COPY.effectArriveWild(label),
  );
  refreshWardenTarget(play, groupsInTower);

  return {
    kind: "moved",
    toSpaceId: nextSpaceId,
    needsTokenConfirm: true,
    needsFallenCheck,
    lost: isGameLost(play),
  };
};

/** Resolves the unknown-count building fallen check after a Warden arrival skull. */
export const applyWardenFallenAnswer = (
  play: PlayState,
  day: number,
  answer: "yes" | "no",
): boolean => {
  const warden = play.warden;
  const pending = warden?.pendingFallenCheck;
  if (!warden || !pending || pending.day !== day) return false;
  warden.pendingFallenCheck = null;
  if (answer === "yes") {
    reportFallen(play, pending.spaceId);
  }
  return true;
};

/** Threat bar words for The Warden (#1165, UI-053), or null before The Barrow. */
export const wardenThreatLine = (
  play: PlayState,
  groupsInTower: ReadonlySet<string> = new Set(),
): string | null => {
  const warden = play.warden;
  if (!warden || warden.status === "unborn") return null;
  if (warden.status === "returned") return WARDEN_COPY.threatReturned;
  if (!warden.spaceId) return null;

  const target = pickWardenTarget(play, warden.spaceId, groupsInTower);
  const targetSpace = target ? spaceName(play.content.board, target.spaceId) : null;
  if (warden.spaceId === WARDEN_TOWER_ORIGIN) {
    if (!target || !targetSpace) return WARDEN_COPY.threatReturned;
    return WARDEN_COPY.threatEntering(target.distance, targetSpace);
  }
  const here = wardenSpaceLabel(play.content.board, warden.spaceId) ?? warden.spaceId;
  if (!target || !targetSpace) return `The Warden: ${here}`;
  if (target.distance === 0) return WARDEN_COPY.threatSameSpace(here, targetSpace);
  return WARDEN_COPY.threatRoaming(here, target.distance, targetSpace);
};

/** Check the Board row for The Warden (#1165, UI-033). */
export const wardenBoardCheckRow = (
  play: PlayState,
  groupsInTower: ReadonlySet<string> = new Set(),
  groupLabelOf: (groupId: string) => string = (id) => id,
): { onBoard: boolean; line: string } => {
  const warden = play.warden;
  if (!warden || warden.status === "unborn") {
    return { onBoard: false, line: WARDEN_COPY.boardAbsent };
  }
  if (warden.status === "returned") {
    return { onBoard: false, line: WARDEN_COPY.boardReturned };
  }
  if (!warden.spaceId) return { onBoard: false, line: WARDEN_COPY.boardAbsent };

  const target = pickWardenTarget(play, warden.spaceId, groupsInTower);
  const targetGroup = target ? groupLabelOf(target.groupId) : "the party";
  const targetSpace = target ? spaceName(play.content.board, target.spaceId) : "the Board";

  if (warden.spaceId === WARDEN_TOWER_ORIGIN) {
    return { onBoard: true, line: WARDEN_COPY.boardEntering(targetGroup, targetSpace) };
  }
  const here = wardenSpaceLabel(play.content.board, warden.spaceId) ?? warden.spaceId;
  return { onBoard: true, line: WARDEN_COPY.boardRoaming(here, targetGroup, targetSpace) };
};
