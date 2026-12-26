// Timed lip-sync: a recording's mouth map (#1279), or an older `line.json` (#1031), on the
// voice's clock, shown with the four or eight mouths of a set. And the mask that anchors an older mouth
// on a calibrated point.

import { MOUTH_MAP_SHAPES, type MouthMapShape, mouthMapSchema } from "@dark-tower/pack-core";
import type { StageLibrary, StageMedia } from "./plan.ts";
import { MOUTH_FRAMES } from "./portrait.ts";

/** The mouth shapes of an older `line.json`, by name. */
type OldShape = "REST" | "MBP" | "CONS/EE" | "EH/AE" | "AH" | "OH/ER" | "OO/W" | "FV" | "L" | "TH";
export type MouthShape = OldShape | MouthMapShape;

export type MouthCue = {
  readonly time: number;
  readonly shape: MouthShape;
  /** The mouth rests from here to the next cue. Without it, the cue lasts until the next. */
  readonly end?: number | undefined;
};

/** The part of a `line.json` or a mouth map the player uses. */
export type LineTiming = { readonly cues: readonly MouthCue[] };

/** How often a timed mouth samples the voice's clock. */
export const LIPSYNC_TICK_MS = 30;

/** Which of four mouths a shape shows, closed (0) to wide open (3). */
const OF_FOUR: Readonly<Record<MouthShape, number>> = {
  REST: 0,
  MBP: 0,
  FV: 1,
  "CONS/EE": 1,
  "OO/W": 1,
  L: 1,
  TH: 1,
  "EH/AE": 2,
  "OH/ER": 2,
  AH: 3,
  X: 0,
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 2,
  F: 1,
  G: 1,
  H: 1,
};

/** Where Rhubarb's shape stands in a set of eight: X and A are the first, and B to H the rest. */
export const mouthOfShape = (shape: MouthMapShape): number =>
  Math.max(0, MOUTH_MAP_SHAPES.indexOf(shape) - 1);

/** Which of eight an older shape shows. */
const OLD_OF_EIGHT: Readonly<Record<OldShape, number>> = {
  REST: 0,
  MBP: 0,
  "CONS/EE": 1,
  "EH/AE": 2,
  AH: 3,
  "OH/ER": 4,
  "OO/W": 5,
  FV: 6,
  L: 7,
  TH: 7,
};

const isOld = (shape: MouthShape): shape is OldShape => Object.hasOwn(OLD_OF_EIGHT, shape);

/** The mouth to show for a shape, in a set of this many. */
export const mouthFrameOfShape = (shape: MouthShape, frames: number): number =>
  frames < MOUTH_FRAMES ? OF_FOUR[shape] : isOld(shape) ? OLD_OF_EIGHT[shape] : mouthOfShape(shape);

/**
 * When a voice's mouth moves: its mouth map, else the `line.json` the host finds, else nothing. A map
 * that cannot be read rejects.
 */
export async function lineTiming(
  library: StageLibrary,
  { file, map }: StageMedia,
): Promise<LineTiming | undefined> {
  if (map === undefined) {
    return file === undefined ? undefined : library.loadLineTiming?.(file);
  }
  const response = await fetch(library.resolveUrl?.(map) ?? map);
  if (!response.ok) throw new Error(`the mouth map answered ${response.status}`);
  const read = mouthMapSchema.safeParse(await response.json());
  if (!read.success) throw new Error("the mouth map is not one");
  return { cues: read.data.shapes.map(({ shape, start }) => ({ time: start, shape })) };
}

/** One name for a recording and the map it has now, so a corrected map is read again. */
export const timingKey = ({ file, map }: StageMedia): string => `${file} ${map ?? ""}`;

/** The shape showing `seconds` into the line: the last cue reached, or `rest` where there is none. */
export function shapeAt(
  cues: readonly MouthCue[],
  seconds: number,
  rest: MouthShape = "REST",
): MouthShape {
  let last: MouthCue | undefined;
  for (const cue of cues) {
    if (cue.time > seconds) break;
    last = cue;
  }
  return last === undefined || seconds >= (last.end ?? Number.POSITIVE_INFINITY)
    ? rest
    : last.shape;
}

/** A mouth point on a portrait, as fractions of its width and height. */
export type MouthPoint = { readonly x: number; readonly y: number };

/**
 * A mask that shows the mouth frame only around `point`. The box is about the size of
 * an avatar's own anchor (a quarter of the width, under a third of the height).
 */
export const mouthPointMask = ({ x, y }: MouthPoint): string => {
  const percent = (n: number) => `${Math.round(n * 1000) / 10}%`;
  return `radial-gradient(ellipse 13% 14.5% at ${percent(x)} ${percent(y)}, #000 90%, transparent 100%)`;
};
