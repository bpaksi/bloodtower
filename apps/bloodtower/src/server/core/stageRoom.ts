import { type BeatLookup, beatsFrom, clipsOn, type RuntimePack } from "@dark-tower/pack-core";
import type { StageBeatView, StageRoomView } from "bloodtower-protocols";
import type { ShellState } from "../../engine/loops/session/state.ts";

/*
 * The room the heroes stand in, on the TV (#1409, #1411, #1412). `stage` holds only the last beat
 * of a step, so a Listen or a battle would take the room's picture away. The host keeps it here,
 * with the variants it drew, until the next room. It is no part of the game's state or its save: a
 * Continue has none until the next beat, and the boards show their still paintings.
 */

export type StageRoom = Omit<StageRoomView, "clock"> & {
  /** When the host made it, by its own clock. */
  readonly atMs: number;
};

export type MadeBeat = {
  readonly view: StageBeatView;
  /** The timeline that plays, or null. */
  readonly timeline: string | null;
};

const ROOM_BEATS: readonly string[] = [
  "dungeon.enter",
  "dungeon.corridor",
  "dungeon.threshold",
  "dungeon.trap",
  "dungeon.signet",
  "dungeon.exit",
  "tower.door",
  "tower.trap",
  "tower.shrine",
  "tower.stairs",
  "tower.warden.arrive",
  "finale.approach",
  "boss.reveal",
  "boss.phase_change",
];

/** What happens inside a room and leaves it as it is. */
const KEEPS_ROOM: readonly string[] = [
  "dungeon.listen.quiet",
  "dungeon.listen.trap",
  "dungeon.listen.danger",
  "battle.start",
  "battle.victory",
  "battle.defeat",
  "boss.reveal",
  "boss.defeat",
];

const lookupIn =
  (manifest: RuntimePack): BeatLookup =>
  (id) =>
    Object.hasOwn(manifest.assets, id) ? manifest.assets[id] : undefined;

/** The timeline, or one its endings lead to, shows a picture. */
export const hasPictures = (manifest: RuntimePack, timeline: string | null): boolean => {
  if (timeline === null) return false;
  const lookup = lookupIn(manifest);
  return beatsFrom(lookup, timeline).some((ref) => {
    const beat = lookup(ref);
    return beat?.type === "timeline" && clipsOn(beat, "picture").length > 0;
  });
};

/** A Tomb or a Tower is open, whatever stands over it. */
const inCrawl = (state: ShellState): boolean =>
  state.loops.stack.some((row) => row.loopId === "tomb" || row.loopId === "tower");

const inBattle = (state: ShellState): boolean =>
  state.loops.stack.some((row) => row.loopId === "battle");

/**
 * The room after one step's beats, in their order. A new room without a picture of its own clears
 * the one before it, so no room shows another's. A step that leaves the crawl and the battle
 * clears it, also when it made no beat.
 */
export const roomAfter = (
  room: StageRoom | null,
  made: readonly MadeBeat[],
  manifest: RuntimePack | undefined,
  state: ShellState,
  atMs: number,
): StageRoom | null => {
  const crawl = inCrawl(state);
  if (!manifest || (!crawl && !inBattle(state))) return null;
  let now = room;
  let approach: StageRoom | null = null;
  for (const { view, timeline } of made) {
    // Out on the road a battle's own beat is its place.
    const isRoom = ROOM_BEATS.includes(view.beat) || (view.beat === "battle.start" && !crawl);
    if (isRoom && view.ref !== null && hasPictures(manifest, timeline)) {
      now = {
        seq: view.seq,
        packId: view.packId,
        beat: view.beat,
        ref: view.ref,
        ...(view.context.phase ? { phase: view.context.phase } : {}),
        picks: view.picks,
        atMs,
      };
      if (view.beat === "finale.approach") approach = now;
    } else if (view.beat === "tower.door" && approach) now = approach;
    else if (!KEEPS_ROOM.includes(view.beat)) now = null;
  }
  return now;
};

export const roomView = (room: StageRoom, nowMs: number): StageRoomView => {
  const { atMs, ...view } = room;
  return { ...view, clock: { elapsedMs: Math.max(0, Math.round(nowMs - atMs)) } };
};

/**
 * One step can make several beats, and one of them goes on stage: the last, unless the one before
 * it must be heard. A beat the story binds nothing to never takes the stage from one that plays.
 * The approach to the Tower keeps it from the first door, and a boss's own arrival from the battle
 * beat that every fight has.
 */
export const stageKeeps = (on: MadeBeat | null, next: MadeBeat): boolean => {
  if (!on || on.view.ref === null) return false;
  if (next.view.ref === null) return true;
  if (on.view.beat === "finale.approach") return next.view.beat === "tower.door";
  return (
    on.view.beat === "boss.reveal" && on.timeline !== null && next.view.beat === "battle.start"
  );
};
