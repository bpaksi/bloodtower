// Where each image of a picture is at one moment (decision 0006). Pure: no DOM and no timers.
//
// An image is drawn larger than the frame, by its spare, and moves inside that. Every pose of every
// move lies within half the spare of the middle, so going from any pose to any other never shows an
// edge. A camera saved on the picture zooms about a point inside the frame, which cannot either.
import {
  type CameraMove,
  type CameraMoveKind,
  type ClipOf,
  clipsOn,
  clipWindow,
  groundTravelAt,
  STACK_DRIFT_SPARE,
  type StackLayer,
  type Timeline,
  travelLimit,
} from "@dark-tower/pack-core";

/** How far a flat picture travels over a whole move at strength 1. */
export const FLAT_TRAVEL = 0.08;

export type MotionLayer = Pick<StackLayer, "travel" | "drift" | "ground"> & {
  /** Something at this height on the image, not the image itself. On a ground each row has its own travel. */
  readonly at?: number | undefined;
};

/** The travel the ground has at a height, for something that lies on it. */
const groundAt = ({ ground, at }: MotionLayer): number | undefined =>
  ground === undefined || at === undefined ? undefined : groundTravelAt(ground, at);

/** One image's place: offsets as a share of the frame, then a zoom about its middle. */
export type Pose = { readonly x: number; readonly y: number; readonly zoom: number };

export const STILL: Pose = { x: 0, y: 0, zoom: 1 };

/** A position inside the spare: each number runs from -1 to 1, or 0 to 1 for the zoom. */
type Place = { readonly x: number; readonly y: number; readonly zoom: number };

/** Where each move starts and ends. `drift-right` moves the view right, so the picture goes left. */
const MOVES: Readonly<Record<CameraMoveKind, readonly [Place, Place]>> = {
  "drift-right": [
    { x: 1, y: 0, zoom: 0 },
    { x: -1, y: 0, zoom: 0 },
  ],
  "drift-left": [
    { x: -1, y: 0, zoom: 0 },
    { x: 1, y: 0, zoom: 0 },
  ],
  rise: [
    { x: 0, y: -1, zoom: 0 },
    { x: 0, y: 1, zoom: 0 },
  ],
  "push-in": [
    { x: 0, y: 0, zoom: 0 },
    { x: 0, y: 0, zoom: 1 },
  ],
  "pull-out": [
    { x: 0, y: 0, zoom: 1 },
    { x: 0, y: 0, zoom: 0 },
  ],
};

/** Even at both ends, and exactly halfway at half the time. */
export const ease = (share: number): number => {
  const at = Math.min(1, Math.max(0, share));
  return at * at * (3 - 2 * at);
};

const mix = (from: number, to: number, share: number): number => from + (to - from) * share;

/** How far image `index` travels in one movement. */
const travelOf = (clip: ClipOf<"camera">, layer: MotionLayer, index: number): number =>
  Math.min(groundAt(layer) ?? clip.travel?.[index] ?? layer.travel, travelLimit(layer)) *
  clip.strength;

/** Half the way across for a slide, and all of it for a zoom, since a zoom only ever adds. */
const placed = (place: Place, travel: number): Pose => ({
  x: (place.x * travel) / 2,
  y: (place.y * travel) / 2,
  zoom: place.zoom * travel,
});

/** The saved camera's frame at `share` of its length. */
function cameraAt(camera: CameraMove, share: number): CameraMove["keyframes"][number] {
  const frames = camera.keyframes;
  const next = frames.findIndex((frame) => frame.at > share);
  const to = frames[next === -1 ? frames.length - 1 : next];
  const from = frames[next === -1 ? frames.length - 1 : Math.max(0, next - 1)];
  if (from === undefined || to === undefined) return { at: 0, x: 0.5, y: 0.5, zoom: 1 };
  const part = to.at === from.at ? 0 : Math.max(0, (share - from.at) / (to.at - from.at));
  return {
    at: share,
    x: mix(from.x, to.x, part),
    y: mix(from.y, to.y, part),
    zoom: mix(from.zoom, to.zoom, part),
  };
}

export type PictureMotion = {
  readonly timeline: Timeline;
  readonly clip: ClipOf<"picture">;
  /** The stack's images, back to front. Left out for a flat picture, which moves as one piece. */
  readonly layers?: readonly MotionLayer[] | undefined;
  /** The camera saved on the picture. It plays when no movement names this picture. */
  readonly camera?: CameraMove | undefined;
  readonly reducedMotion?: boolean | undefined;
};

/** Where every image of one picture is, `ms` into the beat. */
export function posesAt(motion: PictureMotion, ms: number): Pose[] {
  const { timeline, clip, layers, camera, reducedMotion = false } = motion;
  const images: readonly MotionLayer[] = layers ?? [{ travel: FLAT_TRAVEL }];
  if (reducedMotion && layers !== undefined) return images.map(() => STILL);
  // Reduced motion holds a flat picture's first frame.
  const now = reducedMotion ? clip.startMs : Math.max(ms, clip.startMs);

  const moves = clipsOn(timeline, "camera")
    .filter((move) => move.picture === clip.id)
    .flatMap((move) => {
      const window = clipWindow(timeline, move);
      return window === undefined ? [] : [{ move, ...window }];
    })
    .sort((a, b) => a.startMs - b.startMs);

  if (moves.length === 0 && camera !== undefined) {
    const point = cameraAt(camera, ease((now - clip.startMs) / camera.durationMs));
    const furthest = Math.max(...images.map((image) => image.travel));
    return images.map((image) => {
      const depth = furthest === 0 ? 1 : (groundAt(image) ?? image.travel) / furthest;
      const zoom = 1 + (point.zoom - 1) * depth;
      const inner = swayed(image, { x: 0, y: 0, zoom: spareZoom(image, 0) }, now - clip.startMs);
      return {
        x: (zoom - 1) * (0.5 - point.x) + inner.x * zoom,
        y: (zoom - 1) * (0.5 - point.y) + inner.y * zoom,
        zoom: inner.zoom * zoom,
      };
    });
  }

  return images.map((image, index) => {
    const slides = moves.filter(({ move }) => move.move !== "push-in" && move.move !== "pull-out");
    // One size for as long as the picture shows, so no slide starts with a jump in size.
    const room = Math.max(0, ...slides.map(({ move }) => travelOf(move, image, index)));
    let at: Pose | undefined;
    for (const { move, startMs, endMs } of moves) {
      const travel = travelOf(move, image, index);
      const [from, to] = MOVES[move.move];
      const start: Pose = at ?? placed(from, travel);
      if (at !== undefined && now < startMs) break;
      const end = placed(to, travel);
      const share = ease((now - startMs) / Math.max(1, endMs - startMs));
      at = {
        x: mix(start.x, end.x, share),
        y: mix(start.y, end.y, share),
        zoom: mix(start.zoom, end.zoom, share),
      };
    }
    const pose = at ?? { x: 0, y: 0, zoom: 0 };
    return swayed(
      image,
      { x: pose.x, y: pose.y, zoom: spareZoom(image, room) + pose.zoom },
      now - clip.startMs,
    );
  });
}

/** How large an image is drawn to have `room` to travel, and to sway when it drifts. */
const spareZoom = (image: MotionLayer, room: number): number =>
  1 + room + (image.drift === undefined ? 0 : STACK_DRIFT_SPARE);

/** The sway of an image that drifts by itself: `drift` is its top speed, 0.05 each way. */
function swayed(image: MotionLayer, pose: Pose, elapsedMs: number): Pose {
  if (image.drift === undefined) return pose;
  const reach = STACK_DRIFT_SPARE / 2;
  const angle = (image.drift / reach) * (Math.max(0, elapsedMs) / 1000);
  return { ...pose, x: pose.x + reach * Math.sin(angle) };
}

const percent = (share: number): number => Math.round(share * 1_000_000) / 10_000;

/** A pose as CSS, about the element's middle. */
export const poseTransform = ({ x, y, zoom }: Pose): string =>
  `translate3d(${percent(x)}%, ${percent(y)}%, 0) scale(${Math.round(zoom * 1_000_000) / 1_000_000})`;
