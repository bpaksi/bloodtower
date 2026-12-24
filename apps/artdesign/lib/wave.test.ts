import { expect, it } from "vitest";
import { waveOf } from "./wave.ts";

it("repeats an ambience that is shorter than its piece, and ends an effect", () => {
  expect(waveOf([0.5, 0.25], 1000, 2000, true, 4)).toEqual([1, 0.5, 1, 0.5]);
  expect(waveOf([0.5, 0.25], 1000, 2000, false, 4)).toEqual([1, 0.5, 0, 0]);
});

it("draws silence as nothing, and no recording as no bars", () => {
  expect(waveOf([0, 0], 1000, 1000, false, 2)).toEqual([0, 0]);
  expect(waveOf([], 1000, 1000, false)).toEqual([]);
});
