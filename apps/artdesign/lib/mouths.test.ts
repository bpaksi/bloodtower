import { expect, it } from "vitest";
import { isMouthShape, MOUTH_PICTURES, MOUTH_SHAPES, pictureOf } from "./mouths.ts";

it("shows a closed mouth for X and A, and one picture for each other shape", () => {
  expect(MOUTH_SHAPES.map(pictureOf)).toEqual([0, 0, 1, 2, 3, 4, 5, 6, 7]);
  expect(Math.max(...MOUTH_SHAPES.map(pictureOf))).toBe(MOUTH_PICTURES - 1);
  expect(isMouthShape("H")).toBe(true);
  expect(isMouthShape("I")).toBe(false);
});
