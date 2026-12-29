import type { PlayState } from "../chapter/playState.ts";
import {
  type DayClock,
  ensureClock,
  forgetLandings,
  isFallen,
  knownSkulls,
  peekClock,
  returnSkull,
} from "../day/clock.ts";
import type { ShellState } from "../session/state.ts";
import type { TombLocal } from "./loop.ts";

/*
 * The skull a won Tomb takes off a building (DEC-1040), as Cleanse does: the reserve first, then the
 * table's hand. Two kinds of skull go back to the reserve without it and never count for it, or one
 * skull would be credited twice: tonight's early ones, which any won quest gives back (DEC-1006), and
 * the ones the Tower took too many, which never left the reserve.
 */

/** The Tombs that take a skull off a building, by quest id. */
const SKULL_REWARDS: Readonly<Record<string, string>> = { "grain-cache": "N-egans-end" };

let replayingNoCacheSkull = false;

/** Replays a log written before this reward, so a Tomb it won ends where it ended then. */
export const withNoCacheSkull = <T>(step: () => T): T => {
  const before = replayingNoCacheSkull;
  replayingNoCacheSkull = true;
  try {
    return step();
  } finally {
    replayingNoCacheSkull = before;
  }
};

/** The building this Tomb takes a skull off, or null when it takes none. */
export const skullRewardOf = (play: PlayState, questId: string): string | null => {
  const spaceId = Object.hasOwn(SKULL_REWARDS, questId) ? SKULL_REWARDS[questId] : undefined;
  if (replayingNoCacheSkull || !spaceId) return null;
  return play.content.board.spaceById.get(spaceId)?.building ? spaceId : null;
};

/** Tonight's skulls that winning a quest gives back: the test `markQuestWon` makes. */
const refundedByTheWin = ({ tuning, night }: DayClock): number =>
  tuning.questSkips && night.due === null ? night.taken : 0;

export type SkullReward =
  /** Nothing can come off. */
  | { kind: "none"; aside: number }
  /** The app placed the skulls itself, so it knows one stands there. */
  | { kind: "take"; aside: number }
  /** The Board knows (DEC-1003): the table is asked, leaving `aside` skulls out. */
  | { kind: "ask"; aside: number };

/** What the reward is now. Read again after every skull and every piece check. */
export const skullRewardNow = (
  play: PlayState,
  spaceId: string,
  towerLinked: boolean,
): SkullReward => {
  const clock = ensureClock(play);
  const early = refundedByTheWin(clock);
  const aside = early + clock.night.extra;
  const out = clock.tuning.supply - clock.supply - early;
  if (isFallen(play, spaceId) || out <= 0) return { kind: "none", aside };
  // A skull that goes in can push another out, and an extra leaves the saved counts as they were. So
  // a count is trusted only while the app has placed or been told every skull.
  if (towerLinked || clock.landingsUnknown || aside > 0) return { kind: "ask", aside };
  return { kind: (knownSkulls(clock, spaceId) ?? 0) > 0 ? "take" : "none", aside };
};

/**
 * Ends the reward: `taken` puts one skull of the building back in the reserve. The counts go when a
 * skull goes back from a building nobody named, or when the table's answer shows they were wrong.
 */
export const settleSkullReward = (
  play: PlayState,
  spaceId: string,
  aside: number,
  taken: boolean,
): void => {
  const clock = ensureClock(play);
  const known = knownSkulls(clock, spaceId);
  if (taken) returnSkull(play, spaceId);
  // A fallen building keeps its 4 (DEC-915): there was nothing to take.
  const fits = known === null || known >= 4 || known > 0 === taken;
  if (aside === 0 && fits) return;
  forgetLandings(clock);
  clock.visits = {};
};

type Stack = ShellState["loops"]["stack"];

/** The stack with a change to the Tomb's own part. */
const withTomb = (stack: Stack, change: (local: TombLocal) => TombLocal): Stack =>
  stack.map((frame) =>
    frame.loopId === "tomb" ? { ...frame, local: change(frame.local as TombLocal) } : frame,
  );

/**
 * Continue's piece check drops the skulls too many (`settleLooseSkulls`). With counts, it also sets
 * every building to them, so none is left over. Without, one can still stand on the Board after a
 * crash, so a Tomb with this reward holds them until it goes on.
 */
export const carryExtras = (play: PlayState | null, stack: Stack): Stack => {
  const clock = play ? peekClock(play) : null;
  const tomb = stack.find((frame) => frame.loopId === "tomb")?.local as TombLocal | undefined;
  if (!play || !tomb || !clock?.landingsUnknown || !skullRewardOf(play, tomb.questId)) return stack;
  const { night } = clock;
  const { extra } = night;
  if (extra < 1) return stack;
  night.extra = 0;
  return withTomb(stack, (local) => ({ ...local, carried: (local.carried ?? 0) + extra }));
};

/** The Tomb goes on: the table still owes the skulls it held. */
export const giveBackExtras = (play: PlayState, carried: number): void => {
  const { night } = ensureClock(play);
  night.extra += carried;
  night.serial += 1;
};

/** The table counted the Board and the reserve fits, so no skull is one too many any more. */
export const countedExtras = (play: PlayState, stack: Stack): Stack => {
  const night = peekClock(play)?.night;
  if (night) night.extra = 0;
  return withTomb(stack, (local) => (local.carried ? { ...local, carried: 0 } : local));
};
