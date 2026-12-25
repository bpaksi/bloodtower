import { MOUTH_MAP_SHAPES } from "@dark-tower/pack-core";
import { mouthFrameOfShape } from "@dark-tower/stage-player";
import { expect, it } from "vitest";
import { isMouthShape, MOUTH_NAMES, MOUTH_PICTURES } from "./mouths.ts";

it("shows a closed mouth for X and A, and one picture for each other shape", () => {
  expect(MOUTH_MAP_SHAPES.map((shape) => mouthFrameOfShape(shape, MOUTH_PICTURES))).toEqual([
    0, 0, 1, 2, 3, 4, 5, 6, 7,
  ]);
  expect(
    Math.max(...MOUTH_MAP_SHAPES.map((shape) => mouthFrameOfShape(shape, MOUTH_PICTURES))),
  ).toBe(MOUTH_PICTURES - 1);
  expect(isMouthShape("H")).toBe(true);
  expect(isMouthShape("I")).toBe(false);
});
