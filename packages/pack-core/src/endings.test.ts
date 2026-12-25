import { describe, expect, it } from "vitest";
import type { RuntimeAsset } from "./assets.ts";
import { beatsFrom, nextBeat, positionAt } from "./endings.ts";

const beat = (durationMs: number, ending?: object) =>
  ({
    type: "timeline",
    durationMs,
    clips: [],
    ...(ending ? { ending } : {}),
  }) as unknown as RuntimeAsset;
const goTo = (id: string) => ({ kind: "go-to", beat: id });
const assets: Record<string, RuntimeAsset> = {
  hold: beat(4000),
  loop: beat(3000, { kind: "loop" }),
  intro: beat(2000, goTo("loop")),
  first: beat(1000, goTo("ring-a")),
  "ring-a": beat(2000, goTo("ring-b")),
  "ring-b": beat(3000, goTo("ring-a")),
  lost: beat(1000, goTo("nowhere")),
  "to-hold": beat(1000, goTo("hold")),
};
const lookup = (id: string) => assets[id];
const at = (ref: string, ms: number) => {
  const found = positionAt(lookup, ref, ms);
  return found && [found.ref, found.ms, found.round, found.ended, found.beganMs];
};

describe("which beat is on (#1324)", () => {
  it("holds, and says that it is over", () => {
    expect(at("hold", 3999)).toEqual(["hold", 3999, 0, false, 0]);
    expect(at("hold", 9000)).toEqual(["hold", 9000, 0, true, 0]);
    expect(at("to-hold", 6000)).toEqual(["hold", 5000, 0, true, 1000]);
  });

  it("goes round a loop, and counts", () => {
    expect(at("loop", 3000)).toEqual(["loop", 0, 1, false, 3000]);
    expect(at("intro", 2500)).toEqual(["loop", 500, 0, false, 2000]);
    expect(at("intro", 2000 + 3000 * 1_000_000 + 7)).toEqual([
      "loop",
      7,
      1_000_000,
      false,
      2000 + 3000 * 1_000_000,
    ]);
  });

  it("goes round a ring of beats, without the one that led into it", () => {
    expect(at("first", 500)).toEqual(["first", 500, 0, false, 0]);
    expect(at("first", 5999)).toEqual(["ring-b", 2999, 0, false, 3000]);
    expect(at("first", 6000)).toEqual(["ring-a", 0, 1, false, 6000]);
    expect(at("first", 13_500)).toEqual(["ring-b", 500, 2, false, 13_000]);
  });

  it("holds when the beat it goes to is not there", () => {
    expect(at("lost", 5000)).toEqual(["lost", 5000, 0, true, 0]);
    expect(positionAt(lookup, "nowhere", 0)).toBeUndefined();
    expect(nextBeat(lookup, assets.lost as never)).toBeUndefined();
  });

  it("lists every beat an ending leads to once", () => {
    expect(beatsFrom(lookup, "first")).toEqual(["first", "ring-a", "ring-b"]);
    expect(beatsFrom(lookup, "loop")).toEqual(["loop"]);
    expect(beatsFrom(lookup, "nowhere")).toEqual([]);
  });
});
