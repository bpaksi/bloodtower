// Where a point of the painting is on the screen, for an image that moves as one piece and for the
// ground, whose rows move by different amounts. Pure. The shader does the same (`shaders.ts`).
import type { Ground } from "@dark-tower/pack-core";
import type { Pose } from "../motion.ts";

export type Point = { readonly x: number; readonly y: number };

/** An image's place: one pose, or a pose for each row between `top` and the bottom edge. */
export type Placement =
  | { readonly kind: "flat"; readonly pose: Pose }
  | {
      readonly kind: "ground";
      readonly top: Ground["top"];
      readonly far: Pose;
      readonly near: Pose;
    };

/**
 * The part of the painting the frame shows when both are not the same shape, as `object-fit: cover`
 * does it: 1 along the side that fits, less along the one that is cut.
 */
export function coverFit(painting: number, frame: number): Point {
  return frame > painting ? { x: 1, y: painting / frame } : { x: frame / painting, y: 1 };
}

const mix = (from: number, to: number, share: number): number => from + (to - from) * share;

/** The pose of the row at height `y` of the painting. */
export function rowPose(placement: Placement, y: number): Pose {
  if (placement.kind === "flat") return placement.pose;
  const { top, far, near } = placement;
  const share = Math.min(1, Math.max(0, (y - top) / (1 - top)));
  return {
    x: mix(far.x, near.x, share),
    y: mix(far.y, near.y, share),
    zoom: mix(far.zoom, near.zoom, share),
  };
}

/** Where a point of the painting shows, both as shares of width and height from the top left. */
export function toScreen(placement: Placement, point: Point, fit: Point = { x: 1, y: 1 }): Point {
  const { x, y, zoom } = rowPose(placement, point.y);
  return {
    x: ((point.x - 0.5) / fit.x) * zoom + 0.5 + x,
    y: ((point.y - 0.5) / fit.y) * zoom + 0.5 + y,
  };
}

/** Which point of the painting shows at a point of the screen: `toScreen` the other way. */
export function toPainting(placement: Placement, point: Point, fit: Point = { x: 1, y: 1 }): Point {
  let pose = placement.kind === "flat" ? placement.pose : placement.far;
  if (placement.kind === "ground") {
    // Along a row the pose is a mix of two, so the row at a height of the screen is the root of a
    // square: a·k² + b·k + c = 0, with k the share of the way from `top` to the bottom edge.
    const { far, near } = placement;
    const top = (placement.top - 0.5) / fit.y;
    const depth = (1 - placement.top) / fit.y;
    const c = top * far.zoom + far.y + 0.5 - point.y;
    if (c < 0) {
      const zoom = near.zoom - far.zoom;
      const a = depth * zoom;
      const b = top * zoom + depth * far.zoom + near.y - far.y;
      const k = Math.min(1.5, (-2 * c) / (b + Math.sqrt(Math.max(0, b * b - 4 * a * c))));
      pose = {
        x: mix(far.x, near.x, k),
        y: mix(far.y, near.y, k),
        zoom: mix(far.zoom, near.zoom, k),
      };
    }
  }
  return {
    x: ((point.x - 0.5 - pose.x) / pose.zoom) * fit.x + 0.5,
    y: ((point.y - 0.5 - pose.y) / pose.zoom) * fit.y + 0.5,
  };
}
