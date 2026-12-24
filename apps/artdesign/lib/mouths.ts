// The mouth shapes of a spoken line, and which picture of a character shows each (#1279). Pure.

/** Rhubarb's shapes. X is a closed mouth at rest, and A is one closed on an M, B or P. */
export const MOUTH_SHAPES = ["X", "A", "B", "C", "D", "E", "F", "G", "H"] as const;
export type MouthShape = (typeof MOUTH_SHAPES)[number];

/** A character's mouths, left to right in one strip. X and A share the first. */
export const MOUTH_PICTURES = 8;

export const isMouthShape = (value: string): value is MouthShape =>
  (MOUTH_SHAPES as readonly string[]).includes(value);

/** Where a shape stands in the strip: X and A are 0, and B to H are 1 to 7. */
export const pictureOf = (shape: MouthShape): number =>
  Math.max(0, MOUTH_SHAPES.indexOf(shape) - 1);
