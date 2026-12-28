import { useSyncExternalStore } from "react";

/**
 * What the timeline on stage says to the rest of the board (#1295). `StageLayer` plays the beat and
 * knows its clock; the caption band and the road only read this. `seq` is the beat it is about, so
 * nothing of an old beat shows under a new one.
 */
export type StageTimelineNow = {
  readonly seq: number;
  /** It has lines, so it has the caption band, also while nobody speaks. */
  readonly lines: boolean;
  readonly picture: boolean;
  /** The words of the line on show. */
  readonly line: string | null;
};

let now: StageTimelineNow | null = null;
const listeners = new Set<() => void>();

export const setStageTimeline = (next: StageTimelineNow | null): void => {
  if (next === now) return;
  if (
    next !== null &&
    now !== null &&
    next.seq === now.seq &&
    next.lines === now.lines &&
    next.picture === now.picture &&
    next.line === now.line
  )
    return;
  now = next;
  for (const listener of listeners) listener();
};

/** The line changed. Ignored when another beat has the stage by now. */
export const setStageLine = (seq: number, line: string | null): void => {
  if (now === null || now.seq !== seq || now.line === line) return;
  setStageTimeline({ ...now, line });
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useStageTimeline = (): StageTimelineNow | null =>
  useSyncExternalStore(
    subscribe,
    () => now,
    () => null,
  );

let roomBed = false;

/** A room's own ambience or music sounds on the stage, so the TV's signature bed rests (#1409). */
export const setRoomBed = (on: boolean): void => {
  if (on === roomBed) return;
  roomBed = on;
  for (const listener of listeners) listener();
};

export const useRoomBed = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => roomBed,
    () => false,
  );
