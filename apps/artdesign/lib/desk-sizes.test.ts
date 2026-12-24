import { afterEach, describe, expect, it, vi } from "vitest";
import { FIRST_SIZES, readSizes, timelineHeight, within } from "./desk-sizes.ts";

afterEach(() => vi.restoreAllMocks());

describe("the desk's panel sizes", () => {
  it("keeps each panel between its limits", () => {
    expect([within("left", 10), within("left", 900), within("right", 400.4)]).toEqual([
      230, 520, 400,
    ]);
  });

  it("reads what was kept, and starts fresh from anything else", () => {
    expect(readSizes(null)).toEqual(FIRST_SIZES);
    expect(readSizes('{"left":300,"right":9999,"timeline":"tall"}')).toEqual({
      left: 300,
      right: 620,
      timeline: null,
    });
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(readSizes("{")).toEqual(FIRST_SIZES);
    expect(said).toHaveBeenCalledOnce();
  });

  it("makes the timeline as tall as its rows until the author sets it", () => {
    expect(timelineHeight(FIRST_SIZES, 6)).toBeGreaterThan(timelineHeight(FIRST_SIZES, 3));
    expect(timelineHeight(FIRST_SIZES, 40)).toBe(400);
    expect(timelineHeight({ ...FIRST_SIZES, timeline: 222 }, 40)).toBe(222);
  });
});
