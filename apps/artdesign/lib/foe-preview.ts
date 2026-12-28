// What the desk's TV shows while a foe layer is placed (#1435): any foe, in any room. It only changes
// what is played here. The beat keeps its own picture, and the game brings the foe. Pure.
import type { RuntimeAsset } from "@dark-tower/pack-core";
import type { StageLibrary } from "@dark-tower/stage-player";
import type { Assets, BeatTimeline } from "./beat-timeline.ts";

export const ROOM_PLACES = ["Tomb", "Cave", "Tower"] as const;
export type RoomPlace = (typeof ROOM_PLACES)[number];

export type PreviewChoice = { id: string; name: string };
export type PreviewGroup = { label: string; choices: PreviewChoice[] };

/** An id no pack can have, because of its space. */
const STAND_IN = "stand-in ";
export const STAND_IN_FOE = `${STAND_IN}foe`;
const roomOf = (place: RoomPlace) => `${STAND_IN}${place.toLowerCase()}`;

const svg = (width: number, height: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`,
  )}`;
const room = (wall: string, light: string, floor: string) =>
  svg(
    1920,
    1080,
    `<defs><radialGradient id="g" cx=".5" cy=".4" r=".7"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${wall}"/></radialGradient></defs><path fill="url(#g)" d="M0 0h1920v1080H0z"/><path fill="${floor}" d="M0 1080V900l420-180h1080l420 180v180z"/><path fill="none" stroke="${wall}" stroke-width="6" d="M0 900l420-180h1080l420 180M420 720V0M1500 720V0"/>`,
  );
const PICTURES: Readonly<Record<string, string>> = {
  [STAND_IN_FOE]: svg(
    500,
    900,
    `<path fill="#8d8a84" d="M250 20c55 0 88 42 88 98 0 40-16 70-40 90 82 18 132 70 142 160l34 250-62 10-52-190-8 180 40 282H270l-20-230-20 230H108l40-282-8-180-52 190-62-10 34-250c10-90 60-142 142-160-24-20-40-50-40-90 0-56 33-98 88-98z"/>`,
  ),
  [roomOf("Tomb")]: room("#14181d", "#4b5661", "#30363c"),
  [roomOf("Cave")]: room("#17110c", "#6b4a2e", "#3a2a1d"),
  [roomOf("Tower")]: room("#15131c", "#575070", "#2e2b38"),
};

/** The library with the desk's own shapes in it, for a pack that has no such picture yet. */
export function withStandIns(library: StageLibrary): StageLibrary {
  const assets: Record<string, RuntimeAsset> = { ...library.assets };
  for (const id of Object.keys(PICTURES))
    assets[id] = { type: "atomic", kind: "image", file: id } as RuntimeAsset;
  return {
    ...library,
    assets,
    resolveUrl: (file) =>
      Object.hasOwn(PICTURES, file)
        ? (PICTURES[file] as string)
        : (library.resolveUrl?.(file) ?? file),
  };
}

const says = (id: string, word: string) =>
  new RegExp(`(^|[^a-z])${word}s?([^a-z]|$)`, "i").test(id);
const isFoe = (id: string, assets: Assets) => {
  const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
  return says(id, "foe") || (asset?.type === "atomic" && asset.foeEffects !== undefined);
};
const filled = (groups: PreviewGroup[]) => groups.filter(({ choices }) => choices.length > 0);

/** The foes to look at: a plain shape, the pack's foes, then every other picture. */
export function foeChoices(pictures: readonly PreviewChoice[], assets: Assets): PreviewGroup[] {
  return filled([
    { label: "Stand-in", choices: [{ id: STAND_IN_FOE, name: "Plain shape" }] },
    { label: "Foes", choices: pictures.filter(({ id }) => isFoe(id, assets)) },
    { label: "Other pictures", choices: pictures.filter(({ id }) => !isFoe(id, assets)) },
  ]);
}

/** The rooms to look at. A place the pack has no picture of gets a plain one, and says so. */
export function roomChoices(pictures: readonly PreviewChoice[], assets: Assets): PreviewGroup[] {
  const rooms = pictures.filter(({ id }) => !isFoe(id, assets));
  const placeOf = ({ id }: PreviewChoice) => ROOM_PLACES.find((place) => says(id, place));
  return filled([
    ...ROOM_PLACES.map((place) => {
      const own = rooms.filter((item) => placeOf(item) === place);
      return {
        label: place,
        choices: own.length > 0 ? own : [{ id: roomOf(place), name: `Plain ${place} (stand-in)` }],
      };
    }),
    { label: "Other pictures", choices: rooms.filter((item) => placeOf(item) === undefined) },
  ]);
}

/**
 * The library with no picture moving by itself: without the camera a painting has everywhere, or images
 * that drift. With no movement on the timeline either, a picture then stands exactly in its frame.
 */
export const stillLibrary = (library: StageLibrary): StageLibrary => ({
  ...library,
  assets: Object.fromEntries(
    Object.entries(library.assets).map(([id, asset]) => {
      if (asset.type !== "atomic") return [id, asset];
      const { camera: _, ...rest } = asset;
      const stack = asset.stack?.map(({ drift: __, ...layer }) => layer);
      return [id, stack === undefined ? rest : { ...rest, stack }];
    }),
  ),
});

/**
 * The timeline as the TV plays it for a look: one picture in another room, or held still while the foe
 * is moved on it. What belongs to the painting itself (its effects, how far its images travel) stays
 * out of another room. The timeline given is never changed.
 */
export function previewTimeline(
  timeline: BeatTimeline,
  look: { clip: string; room?: string | undefined; still?: boolean | undefined },
): BeatTimeline {
  const { clip, room: other, still } = look;
  if (other === undefined && !still) return timeline;
  return {
    ...timeline,
    clips: timeline.clips.flatMap((item) => {
      if (item.track === "picture" && item.id === clip)
        // Held still it is all there at once, not still coming in from black.
        return [
          {
            ...item,
            ...(other === undefined ? {} : { ref: other }),
            ...(still ? { in: { kind: "cut" as const } } : {}),
          },
        ];
      if (item.track === "camera" && item.picture === clip) {
        if (still) return [];
        const { travel: _, ...rest } = item;
        return [rest];
      }
      if (item.track === "visual" && item.picture === clip && other !== undefined) return [];
      return [item];
    }),
  };
}
