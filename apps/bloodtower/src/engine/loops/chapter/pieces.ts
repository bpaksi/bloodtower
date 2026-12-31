import type { QuestPiece } from "@dark-tower/pack-core";
import { ensureQuests } from "../quest/store.ts";
import type { BoardGraph, KingdomId } from "./board.ts";
import type { ChapterQuest, ChapterStore } from "./chapters.ts";
import type { PlayState } from "./playState.ts";

/*
 * DEC-1040, #1385: the piece each quest stands as on the Board, and the prompts that put pieces
 * down and take them off. The plan's `pieces` come from the pack; a plan without them (every other
 * story, and a save from before them) has no gate and asks for nothing here.
 */

/** One prompt: its lines, and one Done for all of them. The id never repeats in a game. */
export type PieceTask = {
  id: string;
  lines: string[];
  /** A side job with a timer or a cost was missed (#1386). Absent for every other prompt. */
  missed?: true;
  /**
   * What the miss costs: `line` says it, and `to` is the Tower or a building. `again`: a Continue
   * came between, so the skull can stand there already. `paid`: one stuck in the Tower was it.
   */
  skull?: { to: string; line: string; again?: true; paid?: true };
};

/** Why a piece comes off: its job is done, its days ran out (#1386), or the Tower was entered. */
export type RemovalReason = "done" | "expired" | "tower";

export const PIECE_NAMES: Record<QuestPiece, string> = {
  "quest-marker": "Quest marker",
  "dungeon-token": "Dungeon token",
  "foe-token": "Foe token",
};

const SIDES: Record<KingdomId, string> = { N: "North", E: "East", S: "South", W: "West" };

/** "Utar's Barrows (East)", as the setup list names a space. */
const placeOf = (board: BoardGraph, spaceId: string): string => {
  const space = board.spaceById.get(spaceId);
  return space ? `${space.name} (${SIDES[space.kingdom as KingdomId]})` : spaceId;
};

/** The name of the piece a quest stands as, or null for a story that names none. */
export const pieceName = (store: ChapterStore | null, questId: string): string | null => {
  const piece = store?.plan.pieces?.quests[questId]?.piece;
  return piece ? PIECE_NAMES[piece] : null;
};

/** True while a quest waits for another of its chapter: it is not on the Board, nor enterable. */
const isWaiting = (play: PlayState, store: ChapterStore, questId: string): boolean => {
  const after = store.plan.pieces?.quests[questId]?.opensAfter;
  return after !== undefined && !ensureQuests(play).done.includes(after);
};

const takeOff = (play: PlayState, store: ChapterStore, quest: ChapterQuest): void => {
  const quests = ensureQuests(play);
  for (const map of [
    store.tokens,
    quests.bySpace,
    ...Object.values(quests.markersByChapter ?? {}),
  ]) {
    if (map[quest.spaceId] === quest.id) delete map[quest.spaceId];
  }
};

/** Puts a quest on the Board: its token, and the marker that makes it enterable. */
const putDown = (
  play: PlayState,
  store: ChapterStore,
  quest: ChapterQuest,
  chapter: number,
): void => {
  const quests = ensureQuests(play);
  store.tokens[quest.spaceId] = quest.id;
  quests.bySpace[quest.spaceId] = quest.id;
  const markers = quests.markersByChapter?.[chapter];
  if (markers) markers[quest.spaceId] = quest.id;
};

/**
 * The pack's quests load with every chapter's markers down. This lifts the ones that wait, before the
 * first chapter shows, so nothing can enter or list them early.
 */
export const holdWaitingQuests = (play: PlayState, store: ChapterStore): void => {
  if (!store.plan.pieces) return;
  for (const chapter of store.plan.chapters) {
    for (const quest of chapter.quests) {
      if (isWaiting(play, store, quest.id)) takeOff(play, store, quest);
    }
  }
};

/** A chapter opens: its quests go on the Board, but for one that still waits. */
export const placeChapterQuests = (play: PlayState, store: ChapterStore, chapter: number): void => {
  const def = store.plan.chapters.find((row) => row.index === chapter);
  for (const quest of def?.quests ?? []) {
    if (!isWaiting(play, store, quest.id)) putDown(play, store, quest, chapter);
  }
};

const queue = (store: ChapterStore, task: PieceTask): void => {
  store.pieceTasks = [...(store.pieceTasks ?? []), task];
};

/** Asks the table to take a quest's piece off the Board. */
export const queueRemoval = (
  play: PlayState,
  store: ChapterStore,
  quest: ChapterQuest,
  reason: RemovalReason,
  missed: Pick<PieceTask, "missed" | "skull"> = {},
): void => {
  const line = store.plan.pieces?.remove[reason];
  if (!line) return;
  queue(store, {
    id: `${quest.id}-${reason}`,
    lines: [line.replaceAll("{place}", placeOf(play.content.board, quest.spaceId))],
    ...missed,
  });
};

/** A quest is done: its piece comes off, then whatever waited for it goes on. */
export const piecesAfterQuest = (play: PlayState, store: ChapterStore, questId: string): void => {
  const { pieces, chapters } = store.plan;
  if (!pieces) return;
  for (const chapter of chapters) {
    const quest = chapter.quests.find((row) => row.id === questId);
    if (!quest) continue;
    // A quest never put on the Board (a test's call) has no piece to take off.
    if (store.tokens[quest.spaceId] === questId) queueRemoval(play, store, quest, "done");
    if (!store.entered.includes(chapter.index)) continue;
    for (const next of chapter.quests) {
      if (pieces.quests[next.id]?.opensAfter === questId) {
        putDown(play, store, next, chapter.index);
      }
    }
  }
  const lines = pieces.onDone[questId];
  if (lines) queue(store, { id: `${questId}-opens`, lines: [...lines] });
};

/** The prompt the turn waits on now, or null. */
export const openPieceTask = (store: ChapterStore | null): PieceTask | null =>
  store?.pieceTasks?.[0] ?? null;

const PIECES_PREFIX = "pieces-done--";
export const PIECES_ACTION = "continue";

export const piecesDonePromptId = (taskId: string): string => `${PIECES_PREFIX}${taskId}`;

export const parsePiecesDone = (promptId: string): string | null =>
  promptId.startsWith(PIECES_PREFIX) ? promptId.slice(PIECES_PREFIX.length) : null;

/** Done on a prompt. Only the open one can be confirmed; a late or repeated press changes nothing. */
export const confirmPieceTask = (store: ChapterStore | null, taskId: string): boolean => {
  if (!store || openPieceTask(store)?.id !== taskId) return false;
  store.pieceTasks = (store.pieceTasks ?? []).slice(1);
  return true;
};
