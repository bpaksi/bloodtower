import { MISS_TOWER } from "@dark-tower/pack-core";
import {
  ensureClock,
  isFallen,
  isGameLost,
  knownSkulls,
  recordMissedJobSkull,
} from "../day/clock.ts";
import { fellPromptId, parseFellPrompt } from "../day/skull.ts";
import { recordOffer } from "../session/shellRef.ts";
import { type ChapterStore, tryChapters } from "./chapters.ts";
import {
  confirmPieceTask,
  openPieceTask,
  PIECES_ACTION,
  type PieceTask,
  parsePiecesDone,
  piecesDonePromptId,
} from "./pieces.ts";
import type { PlayState } from "./playState.ts";
import { availableDetours, closeDetours } from "./route.ts";

/*
 * DEC-1042, #1386: the days a side job stays open, and what the party pays for a missed one. The
 * numbers and the words are the pack's, kept in the chapter plan. A skull that goes in the Tower is
 * owed to the night (`closeDetours`); one that goes on a building is paid as its prompt is answered.
 */

/** A chapter opens: the days of its own side jobs start. No other count moves. */
export const startSideJobDays = (store: ChapterStore, chapter: number): void => {
  for (const detour of store.plan.route?.detours ?? []) {
    if (detour.chapter !== chapter || detour.days === undefined) continue;
    store.sideJobDays = { ...store.sideJobDays, [detour.id]: detour.days };
  }
};

/**
 * Nightfall: every open side job has one day less, and one with none left is missed. It runs once a
 * day, whatever Continue replays. False when no job was counting.
 */
export const endSideJobDay = (play: PlayState): boolean => {
  const store = tryChapters(play);
  const days = store?.sideJobDays;
  if (!store || !days || store.sideJobsDay === play.dayNumber) return false;
  store.sideJobsDay = play.dayNumber;
  const left = availableDetours(play).flatMap(({ id }) => {
    const count = days[id];
    return count === undefined ? [] : [{ id, count: Math.max(0, count - 1) }];
  });
  if (left.length === 0) return false;
  store.sideJobDays = {
    ...days,
    ...Object.fromEntries(left.map(({ id, count }) => [id, count])),
  };
  const over = left.filter(({ count }) => count === 0).map(({ id }) => id);
  if (over.length > 0) closeDetours(play, "expired", over);
  return true;
};

/** A missed job's prompt that asks for a skull on a building that still stands. */
const buildingOwed = (play: PlayState, task: PieceTask): string | null => {
  const to = task.skull?.to;
  return to !== undefined && to !== MISS_TOWER && !isFallen(play, to) ? to : null;
};

/** True while any missed job's prompt waits for the table. */
export const missedJobAsks = (play: PlayState): boolean =>
  (tryChapters(play)?.pieceTasks ?? []).some((task) => task.missed);

/** True while a missed job's skull may stand on its building with nobody having said so. */
export const buildingSkullOwed = (play: PlayState): boolean =>
  (tryChapters(play)?.pieceTasks ?? []).some((task) => buildingOwed(play, task) !== null);

/** A skull too many has to be answered for first: it can be the very one a missed job costs. */
export const waitsOnExtra = (play: PlayState, task: PieceTask | null): boolean =>
  task?.missed === true && ensureClock(play).night.extra > 0 && !isGameLost(play);

const skullLine = (play: PlayState, task: PieceTask): string | null => {
  const { skull } = task;
  const clock = ensureClock(play);
  if (skull?.to === MISS_TOWER) {
    if (skull.paid) {
      return "The skull in the Tower counts as this one, so the night does not ask again.";
    }
    return clock.questsWon > 0 && clock.tuning.questSkips
      ? "A quest was won today, so it waits for the next night."
      : null;
  }
  const spaceId = buildingOwed(play, task);
  if (!skull || !spaceId) return null;
  const known = knownSkulls(clock, spaceId);
  const name = play.content.board.spaceById.get(spaceId)?.name ?? spaceId;
  if (known === null) {
    return skull.again
      ? `If that skull is already on ${name}, do not add another. If it was the 4th there, report that the building fell. If not, press Done.`
      : "If that is its 4th skull, report that the building fell.";
  }
  if (known === 3) return "That is its 4th skull, so it falls.";
  if (!skull.again) return null;
  return `${name} then has ${known + 1} ${known === 0 ? "skull" : "skulls"} in all.`;
};

/** A prompt's lines as they stand now: what to move, what a missed job costs, and what to know. */
export const pieceTaskLines = (play: PlayState, task: PieceTask): string[] => {
  const cost = task.skull && (task.skull.to === MISS_TOWER || buildingOwed(play, task) !== null);
  const last = waitsOnExtra(play, task)
    ? "First say where the extra skull went."
    : skullLine(play, task);
  return [...task.lines, ...(cost && task.skull ? [task.skull.line] : []), ...(last ? [last] : [])];
};

type OfferCtx = { offerPrompt: (promptId: string, actionId: string) => void };

/** The open prompt's presses: Done, and the building's fall where the app has no count (DEC-1003). */
export const offerPieceTask = (play: PlayState, ctx: OfferCtx): void => {
  const task = openPieceTask(tryChapters(play));
  if (!task || waitsOnExtra(play, task)) return;
  const offer = (promptId: string, actionId: string) => {
    ctx.offerPrompt(promptId, actionId);
    recordOffer(promptId, actionId);
  };
  const spaceId = buildingOwed(play, task);
  if (spaceId && knownSkulls(ensureClock(play), spaceId) === null) {
    offer(fellPromptId(play.dayNumber, spaceId), "record");
  }
  // Done last: it is the one a save names as the open prompt.
  offer(piecesDonePromptId(task.id), PIECES_ACTION);
};

/**
 * Takes a press at the open prompt. The skull is paid as the prompt leaves, so it is paid once. A
 * late press, or one while an extra skull is unanswered, changes nothing and returns false.
 */
export const pressPieceTask = (play: PlayState, promptId: string, actionId: string): boolean => {
  const store = tryChapters(play);
  const task = openPieceTask(store);
  if (!task || isGameLost(play) || waitsOnExtra(play, task)) return false;
  const spaceId = buildingOwed(play, task);
  const done = actionId === PIECES_ACTION && parsePiecesDone(promptId) === task.id;
  const fell = actionId === "record" ? parseFellPrompt(promptId) : null;
  const itFell =
    spaceId !== null &&
    fell?.spaceId === spaceId &&
    fell.day === play.dayNumber &&
    knownSkulls(ensureClock(play), spaceId) === null;
  if (!done && !itFell) return false;
  if (spaceId) recordMissedJobSkull(play, spaceId, itFell);
  return confirmPieceTask(store, task.id);
};

/** A saved game is set back up: the building's skull may stand there already, so the prompt says so. */
export const askAgain = (play: PlayState): void => {
  const store = tryChapters(play);
  const [open, ...rest] = store?.pieceTasks ?? [];
  if (!store || !open?.skull || open.skull.to === MISS_TOWER) return;
  store.pieceTasks = [{ ...open, skull: { ...open.skull, again: true } }, ...rest];
};
