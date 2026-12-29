import type { BattleScene } from "../../../protocols/v2/views.ts";
import type { PlayState } from "../chapter/playState.ts";
import { tryQuests } from "../quest/store.ts";
import { type BattleState, revealedCard } from "./loop.ts";

/*
 * DEC-969: a victory at The Last Stand softens The Warden's opening attack, once. Every Tower room
 * and stair guard stays. The two settings below are TRIAL values, open for Bob's tuning (#1152
 * measures them): change them here and nowhere else.
 */

export type OpeningSoftening = {
  /** Hit points taken off each hero the softened card strikes; a hit never drops below 1. */
  hitPointsOff: number;
  /**
   * An opening card that deals no damage (a Howl): `carry` leaves the softening waiting for the
   * first card that does; `spent` uses it up on the harmless card.
   */
  harmlessOpener: "carry" | "spent";
};

export const LAST_STAND_TRIAL: OpeningSoftening = { hitPointsOff: 3, harmlessOpener: "carry" };

/** Written by a won quest battle only (`endQuestBattle`), so a loss or a skip never holds it. */
const LAST_STAND_WON = "battle-won:last-stand";

let replayingNoLastStand = false;

/** Replays a log written before DEC-969 reached the engine, so no hit the table saw changes. */
export const withNoLastStand = <T>(step: () => T): T => {
  const before = replayingNoLastStand;
  replayingNoLastStand = true;
  try {
    return step();
  } finally {
    replayingNoLastStand = before;
  }
};

/**
 * The softening The Warden's battle starts with, or null. `firstMeeting` is false once a retreat or
 * a fall has left him standing, so a return never grants it again.
 */
export const lastStandSoftening = (
  play: PlayState,
  firstMeeting: boolean,
): OpeningSoftening | null => {
  if (replayingNoLastStand || !firstMeeting) return null;
  return tryQuests(play)?.log.includes(LAST_STAND_WON) ? { ...LAST_STAND_TRIAL } : null;
};

/** The reward as the TV shows it while it waits. Reads the state; draws nothing. */
export const lastStandOf = (s: BattleState): Pick<BattleScene, "lastStand"> => {
  if (!s.opening || (s.node !== "choice" && s.node !== "actions" && s.node !== "strike")) return {};
  const card = revealedCard(s);
  const opener = !card
    ? "coming"
    : card.strikes !== "none"
      ? "softened"
      : s.opening.harmlessOpener === "carry"
        ? "held"
        : "wasted";
  return { lastStand: { hitPointsOff: s.opening.hitPointsOff, opener } };
};
