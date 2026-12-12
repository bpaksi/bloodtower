// The backdrop's camera move (#1029) as CSS: each keyframe zooms the frame toward its point. Pure.
import type { CameraMove } from "@dark-tower/pack-core";

/**
 * The transform for one keyframe, about the element's centre. The point `x`, `y` stays where it
 * is, so the picture always covers the frame.
 */
export function cameraTransform(frame: CameraMove["keyframes"][number]): string {
  const shift = (at: number) => Math.round((frame.zoom - 1) * (0.5 - at) * 100_000) / 1000;
  return `translate(${shift(frame.x)}%, ${shift(frame.y)}%) scale(${frame.zoom})`;
}

/** Web Animations keyframes; the first and last hold to the move's start and end. */
export function cameraFrames(move: CameraMove): { offset: number; transform: string }[] {
  const frames = move.keyframes.map((frame) => ({
    offset: frame.at,
    transform: cameraTransform(frame),
  }));
  const first = frames[0];
  const last = frames.at(-1);
  if (first !== undefined && first.offset > 0) frames.unshift({ ...first, offset: 0 });
  if (last !== undefined && last.offset < 1) frames.push({ ...last, offset: 1 });
  return frames;
}
