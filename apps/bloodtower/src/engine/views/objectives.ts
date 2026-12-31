import { type ChapterStore, tryChapters } from "../loops/chapter/chapters.ts";
import type { PlayState } from "../loops/chapter/playState.ts";
import { type DetourRow, detourRows } from "../loops/chapter/route.ts";
import { ensureQuests } from "../loops/quest/store.ts";

/*
 * DEC-1039, DEC-1051: what the party is told to do next. The words come from the story pack and sit
 * in the chapter plan, so the TV, the iPads and Check the Board say the same thing after Continue.
 * Everything here is read from finished and open quests, so nothing can speak early (DEC-984).
 */

export type SideJob = {
  id: string;
  line: string;
  /** The days it has left in words, or null when the game holds no count. Never a made-up 0. */
  countdown: string | null;
  /** This is its last day. */
  lastDay: boolean;
};

export type Objectives = {
  current: string;
  /** Every open side job, the one the TV shows first (DEC-1051). */
  side: SideJob[];
  goal: string;
  /** The Ultimate Goal has turned into its second one. */
  goalChanged: boolean;
  /** "What you know", in the order the party learned it. */
  clues: string[];
};

/** `early`: days the count has already lost to a night the table is still in. */
const daysOf = (store: ChapterStore, row: DetourRow, early = 0): number | null => {
  const days = store.sideJobDays?.[row.id];
  return days === undefined ? null : days + early;
};

/** Fewest days first, an unknown count last; then the job that opened first, then pack order. */
const openJobs = (play: PlayState, store: ChapterStore): DetourRow[] => {
  const rank = (row: DetourRow) => daysOf(store, row) ?? Number.POSITIVE_INFINITY;
  return detourRows(play)
    .filter((row) => row.state === "open")
    .map((row, order) => ({ row, order }))
    .sort((a, b) => {
      const [left, right] = [rank(a.row), rank(b.row)];
      if (left !== right) return left < right ? -1 : 1;
      // A side job opens with its chapter.
      return a.row.chapter - b.row.chapter || a.order - b.order;
    })
    .map(({ row }) => row);
};

/** The goal has changed: the quest that turns it is done. False for a story with no objectives. */
export const goalHasChanged = (play: PlayState): boolean => {
  const goal = tryChapters(play)?.plan.objectives?.goal;
  return goal !== undefined && ensureQuests(play).done.includes(goal.changesAfter);
};

/**
 * The party's objectives now, or null for a story that names none: it keeps its Day N band.
 * `inDay` is true while a day is on the table. A side job's count drops at nightfall, and until the
 * morning the table reads the old one, or "Last day" would show as that night's skulls fall.
 */
export const buildObjectives = (
  play: PlayState | null | undefined,
  inDay: boolean,
): Objectives | null => {
  const store = play ? tryChapters(play) : null;
  const words = store?.plan.objectives;
  if (!play || !store || !words) return null;
  const { done } = ensureQuests(play);
  const goalChanged = goalHasChanged(play);
  const early = inDay && store.sideJobsDay === play.dayNumber ? 1 : 0;
  return {
    current: words.current.find((row) => !done.includes(row.quest))?.line ?? words.tower,
    side: openJobs(play, store).flatMap((row) => {
      const line = words.side.find((side) => side.quest === row.id)?.line;
      if (line === undefined) return [];
      const days = daysOf(store, row, early);
      const lastDay = days !== null && days <= 1;
      return [
        {
          id: row.id,
          line,
          countdown:
            days === null
              ? null
              : lastDay
                ? words.timer.lastDay
                : words.timer.daysLeft.replaceAll("{days}", String(days)),
          lastDay,
        },
      ];
    }),
    goal: goalChanged ? words.goal.after : words.goal.before,
    goalChanged,
    clues: done.flatMap((id) => words.clues.find((clue) => clue.quest === id)?.line ?? []),
  };
};
