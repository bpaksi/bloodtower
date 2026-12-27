import { type BeatLookup, beatsFrom, clipsOn, type RuntimeAsset } from "@dark-tower/pack-core";
import type { StageFoe, StageLibrary } from "@dark-tower/stage-player";
import type { BattleScene, StageRoomView, TombScene, TowerScene } from "bloodtower-protocols";
import { useMemo } from "react";
import { pinnedStageLibrary, useLoadedStagePack } from "./StageLayer.tsx";

/*
 * What of the host's room (`stageRoom`) a panel may draw (#1409, #1411, #1412). `StageLayer` plays
 * the beat's sound; the Tomb, the Tower and the battle draw its pictures in their own place.
 */

export type RoomPicture = {
  /** The room's timeline, with its pictures and effects and no sound. */
  readonly library: StageLibrary;
  readonly beat: string;
  readonly ref: string;
  readonly seq: number;
  readonly elapsedMs: number;
  /** The address of its first picture, which stands under it. */
  readonly still: string;
  /** The addresses of all its pictures. */
  readonly pictures: readonly string[];
  /** Every picture of it has a place for a foe. */
  readonly foeSlot: boolean;
};

const lookupIn =
  (library: Pick<StageLibrary, "assets">): BeatLookup =>
  (id) =>
    Object.hasOwn(library.assets, id) ? library.assets[id] : undefined;

/** The timeline a pinned ref plays: a pool the host drew from holds only the variant it gave. */
const timelineOf = (library: StageLibrary, ref: string): string | null => {
  const lookup = lookupIn(library);
  let id: string | undefined = ref;
  for (let hop = 0; hop < 8 && id !== undefined; hop += 1) {
    const asset: RuntimeAsset | undefined = lookup(id);
    if (asset?.type === "timeline") return id;
    id = asset?.type === "pool" ? asset.refs[0] : undefined;
  }
  return null;
};

/** The room's beat as a panel draws it, or null for one without a picture. */
export const roomPictureOf = (library: StageLibrary, room: StageRoomView): RoomPicture | null => {
  const pinned = pinnedStageLibrary(library, room.picks);
  const ref = timelineOf(pinned, room.ref);
  if (ref === null) return null;
  const lookup = lookupIn(pinned);
  const assets: Record<string, RuntimeAsset> = { ...pinned.assets };
  const pictures: string[] = [];
  let foeSlot = true;
  for (const id of beatsFrom(lookup, ref)) {
    const beat = assets[id];
    if (beat?.type !== "timeline") continue;
    assets[id] = {
      ...beat,
      clips: beat.clips.filter(
        ({ track }) => track === "picture" || track === "camera" || track === "visual",
      ),
    };
    for (const clip of clipsOn(beat, "picture")) {
      if (clip.foeSlot === undefined) foeSlot = false;
      let picture = lookup(clip.ref);
      if (picture?.type === "pool") picture = lookup(picture.refs[0] ?? "");
      if (picture?.type === "atomic" && picture.file !== undefined) {
        pictures.push(pinned.resolveUrl?.(picture.file) ?? picture.file);
      }
    }
  }
  const [still] = pictures;
  if (still === undefined) return null;
  return {
    library: { ...pinned, assets },
    beat: room.beat,
    ref,
    seq: room.seq,
    elapsedMs: room.clock.elapsedMs,
    still,
    pictures,
    foeSlot,
  };
};

/** The room's picture, once the story's pack is there. Stable while the room is the same. */
export function useRoomPicture(room: StageRoomView | null | undefined): RoomPicture | null {
  const pack = useLoadedStagePack(room?.packId ?? null);
  const seq = room?.seq ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seq` names the room; a later clock must not start its picture again.
  return useMemo(
    () => (pack && room ? roomPictureOf(pack.library, room) : null),
    [pack, seq, room?.packId],
  );
}

const TOMB_ROOM_BEATS: Record<TombScene["view"], readonly string[]> = {
  corridors: ["dungeon.enter", "dungeon.corridor"],
  threshold: ["dungeon.threshold"],
  trap: ["dungeon.trap"],
  // The room they fight in is the one they walked into.
  battle: ["dungeon.enter", "dungeon.corridor", "dungeon.threshold"],
  signet: ["dungeon.signet"],
  exit: ["dungeon.exit"],
};

/** The room, when it is the one the Tomb shows. A view never wears another view's picture. */
export const tombRoomOf = (
  tomb: Pick<TombScene, "view" | "trap">,
  room: StageRoomView | null | undefined,
): StageRoomView | null => {
  if (!room || !TOMB_ROOM_BEATS[tomb.view].includes(room.beat)) return null;
  if (tomb.view === "trap" && room.phase !== tomb.trap?.kind) return null;
  return room;
};

const TOWER_ROOM_BEATS: Record<TowerScene["view"], readonly string[]> = {
  door: ["tower.door", "finale.approach"],
  shrine: ["tower.shrine"],
  stairs: ["tower.stairs"],
  trap: ["tower.trap"],
  // A guard may stand behind the next door of a shrine they did not rest at: no beat between.
  battle: ["tower.door", "finale.approach", "tower.shrine"],
  warden: ["tower.warden.arrive"],
};

/** The room, when it is the one the Tower shows, on the level it shows. */
export const towerRoomOf = (
  tower: Pick<TowerScene, "view" | "levelName">,
  room: StageRoomView | null | undefined,
): StageRoomView | null => {
  if (!room || !TOWER_ROOM_BEATS[tower.view].includes(room.beat)) return null;
  // The approach is outside the levels, and leads to the first door.
  if (room.beat !== "finale.approach" && room.phase !== tower.levelName) return null;
  return room;
};

/**
 * The beat a fight that is a scene of its own stands in: the Warden's, in the phase he is in now, or
 * on the road the battle's own.
 */
export const battleRoomOf = (
  foe: Pick<BattleScene["foe"], "boss">,
  room: StageRoomView | null | undefined,
): StageRoomView | null => {
  if (!room) return null;
  if (!foe.boss) return room.beat === "battle.start" ? room : null;
  // A pack binds one reveal for all his phases, so its picture is his first phase's: a Warden who
  // comes back wounded shows the painting of the phase he is in.
  const his =
    room.beat === "boss.phase_change" || (room.beat === "boss.reveal" && foe.boss.phase === 1);
  return his && room.phase === String(foe.boss.phase) ? room : null;
};

/** The pack's transparent picture of an ordinary foe of a level, to stand in a room (#1411). */
export const foeCutoutId = (level: number): string => `foe.level-${level}~cutout`;

/**
 * The foe to stand in the room, or null when its own painting shows: a boss and a guardian keep
 * theirs, and a room needs a place for it and the pack a transparent picture.
 */
export const foeInRoom = (
  foe: BattleScene["foe"],
  picture: RoomPicture | null,
  hasOwnPainting: boolean,
): StageFoe | null => {
  if (foe.boss || hasOwnPainting || !picture?.foeSlot) return null;
  const ref = foeCutoutId(foe.as ?? foe.level);
  const asset = lookupIn(picture.library)(ref);
  return asset?.type === "atomic" && asset.kind === "image" && asset.file !== undefined
    ? { id: foe.id, ref }
    : null;
};
