// Timed lip-sync (#1031): asset-studio's `line.json` cues on the voice's clock, shown with the four
// frames of a mouth set, and the mask that anchors the mouth on a calibrated point. Pure.

/** asset-studio's mouth shapes (`@asset-studio/formats` `SHAPE_IDS`). */
export type MouthShape =
  | "REST"
  | "MBP"
  | "CONS/EE"
  | "EH/AE"
  | "AH"
  | "OH/ER"
  | "OO/W"
  | "FV"
  | "L"
  | "TH";

export type MouthCue = { readonly time: number; readonly shape: MouthShape };

/** The part of a `line.json` the player uses. */
export type LineTiming = { readonly cues: readonly MouthCue[] };

/** How often a timed mouth samples the voice's clock. */
export const LIPSYNC_TICK_MS = 30;

/** A mouth set has four frames, closed (0) to wide open (3). */
const FRAME_OF_SHAPE: Readonly<Record<MouthShape, number>> = {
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
};

export const mouthFrameOfShape = (shape: MouthShape): number => FRAME_OF_SHAPE[shape];

/** The shape showing `seconds` into the line: the last cue reached, or rest before the first. */
export function shapeAt(cues: readonly MouthCue[], seconds: number): MouthShape {
  let shape: MouthShape = "REST";
  for (const cue of cues) {
    if (cue.time > seconds) break;
    shape = cue.shape;
  }
  return shape;
}

/** A mouth point on a portrait, as fractions of its width and height. */
export type MouthPoint = { readonly x: number; readonly y: number };

/**
 * A mask that shows the mouth frame only around `point`. The box is about the size of
 * asset-studio's example anchor (a quarter of the width, under a third of the height).
 */
export const mouthPointMask = ({ x, y }: MouthPoint): string => {
  const percent = (n: number) => `${Math.round(n * 1000) / 10}%`;
  return `radial-gradient(ellipse 13% 14.5% at ${percent(x)} ${percent(y)}, #000 90%, transparent 100%)`;
};
