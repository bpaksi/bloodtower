// The mouth shapes of a spoken line, and which picture of a character shows each (#1279). Pure.

import { MOUTH_MAP_SHAPES, type MouthMapShape } from "@dark-tower/pack-core";

export type MouthShape = MouthMapShape;

/** A character's mouths, left to right in one strip. X and A share the first. */
export const MOUTH_PICTURES = 8;

export const isMouthShape = (value: string): value is MouthShape =>
  (MOUTH_MAP_SHAPES as readonly string[]).includes(value);

/** What each picture of the strip is for, in order. */
export const MOUTH_NAMES = [
  "Closed",
  "S, T, EE",
  "E, A",
  "AH",
  "OH",
  "OO, W",
  "F, V",
  "L",
] as const;
