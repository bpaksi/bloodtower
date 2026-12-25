import { beforeEach, describe, expect, it } from "vitest";
import { afterFrame, NEW_PACE, nextBeat, type Pace, pagePace, qualityOf } from "./quality.ts";

const run = (pace: Pace, frameMs: number, seconds: number): Pace => {
  let now = pace;
  for (let ms = 0; ms < seconds * 1000; ms += frameMs) now = afterFrame(now, frameMs);
  return now;
};

describe("how sharp a living picture is drawn (#1321)", () => {
  it("stays sharp at 60 and at 50 frames a second", () => {
    expect(run(run(NEW_PACE, 16.7, 60), 20, 60).step).toBe(0);
  });

  it("gets less sharp in steps, and then leaves the effects out", () => {
    let pace = run(NEW_PACE, 60, 2.1);
    expect(qualityOf(pace)).toEqual({ width: 1600, effects: true });
    pace = run(pace, 50, 2.1);
    expect(qualityOf(pace)).toEqual({ width: 1280, effects: true });
    pace = run(pace, 45, 2.1);
    expect(qualityOf(pace)).toEqual({ width: 1280, effects: false });
    expect(run(pace, 10, 60)).toBe(pace);
  });

  it("never goes back up inside a beat, and tries one step sharper in the next", () => {
    const slow = run(NEW_PACE, 60, 2.1);
    expect(run(slow, 10, 60).step).toBe(1);
    expect(nextBeat(slow).step).toBe(0);
  });

  it("does not count a stall or a hidden tab", () => {
    expect(afterFrame(NEW_PACE, 5000).step).toBe(0);
    expect(run(afterFrame(run(NEW_PACE, 16.7, 1), 900), 16.7, 5).step).toBe(0);
  });

  it("leaves the effects out early where nothing draws them fast enough", () => {
    const none = { width: 1280, effects: false };
    // Once may be a page that loads. It keeps its effects when it runs well after that.
    const once = run(NEW_PACE, 100, 2.1);
    expect(qualityOf(run(once, 16.7, 20))).toEqual({ width: 1600, effects: true });
    expect(qualityOf(run(once, 100, 2.1))).toEqual(none);
    // Each frame alone could be a stall. Two seconds of them, and at least four, are a computer
    // without a graphics card.
    expect(run(NEW_PACE, 260, 1.8).step).toBe(0);
    expect(run(NEW_PACE, 400, 1.6).step).toBe(0);
    expect(qualityOf(run(NEW_PACE, 400, 2))).toEqual(none);
    expect(run(NEW_PACE, 1500, 4.5).step).toBe(0);
    expect(qualityOf(run(NEW_PACE, 1500, 6))).toEqual(none);
    let now = NEW_PACE;
    for (let at = 0; at < 20; at += 1) now = afterFrame(afterFrame(now, 400), 16.7);
    expect(now.step).toBe(0);
  });

  it("takes a 30 Hz TV for what it is: full sharpness, effects on, no more measuring", () => {
    const pace = run(NEW_PACE, 33.3, 6.5);
    expect(pace).toMatchObject({ step: 0, display: true });
    expect(run(pace, 60, 60)).toBe(pace);
    expect(nextBeat(pace)).toMatchObject({ step: 0, display: true });
  });
});

describe("the page's own pace", () => {
  beforeEach(() => pagePace.reset());
  it("counts two pictures of one frame once, and says each step", () => {
    const told: string[] = [];
    for (let at = 1000; at < 4000; at += 50) {
      for (const now of [at, at + 1]) {
        const text = pagePace.frame(now, true);
        if (text !== undefined) told.push(text);
      }
    }
    expect(told).toEqual(["Frames are too slow. Living pictures are drawn 1600 wide."]);
  });
  it("counts a frame that drew one of two pictures, and none that drew nothing", () => {
    for (let at = 1000; at < 20_000; at += 60) expect(pagePace.frame(at, false)).toBeUndefined();
    const told: string[] = [];
    for (let at = 20_000; at < 23_000; at += 60) {
      for (const [now, drew] of [[at, false] as const, [at + 1, true] as const]) {
        const text = pagePace.frame(now, drew);
        if (text !== undefined) told.push(text);
      }
    }
    expect(told).toHaveLength(1);
  });
  it("does not count the time it rested", () => {
    for (let at = 1; at < 20; at += 1) {
      pagePace.rest();
      expect(pagePace.frame(at * 900, true)).toBeUndefined();
    }
    expect(pagePace.quality()).toEqual({ width: 1920, effects: true });
    pagePace.reset();
  });
});
