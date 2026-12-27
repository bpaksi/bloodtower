import { foeSlotSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { BED_FADE_MS, DUCK_GAIN } from "./controller.ts";
import {
  COMPOSITE_LAYERS,
  foeFilterCss,
  frameAt,
  type ResolvedFoe,
  resolveFoeComposite,
  towerClipsBetween,
} from "./frame.ts";
import { beat, bed, line, picture } from "./timeline.fixture.ts";

const two = (into: string) =>
  beat(10_000, picture("a", 0, 5000), picture("b", 4000, 6000, into, 1000));

const shown = (into: string, ms: number, reducedMotion = false) => {
  const { pictures, veil } = frameAt(two(into), ms, { reducedMotion });
  return {
    pictures: pictures.map((one) => [one.clip.id, one.opacity, one.uncovered]),
    ...(veil && { veil: [veil.color, veil.opacity] }),
  };
};
const A = ["a", 1, 1];
const B = ["b", 1, 1];

describe("pictures", () => {
  it.each([
    ["crossfade", { pictures: [A, ["b", 0, 1]] }, { pictures: [A, ["b", 0.5, 1]] }],
    ["wipe", { pictures: [A, ["b", 1, 0]] }, { pictures: [A, ["b", 1, 0.5]] }],
    ["through-black", { pictures: [A], veil: ["black", 0] }, { pictures: [B], veil: ["black", 1] }],
    ["flash", { pictures: [A], veil: ["white", 0] }, { pictures: [B], veil: ["white", 1] }],
  ])("%s has the right mix at the start, the middle and the end", (into, start, middle) => {
    expect(shown(into, 3999)).toEqual({ pictures: [A] });
    expect(shown(into, 4000)).toEqual(start);
    expect(shown(into, 4500)).toEqual(middle);
    expect(shown(into, 5000)).toEqual({ pictures: [B] });
  });

  it("takes the old picture halfway to black at a quarter, and brings the new one half back", () => {
    expect(shown("through-black", 4250)).toEqual({ pictures: [A], veil: ["black", 0.5] });
    expect(shown("through-black", 4750)).toEqual({ pictures: [B], veil: ["black", 0.5] });
  });

  it("makes a flash and a wipe a crossfade under reduced motion, and leaves black as it is", () => {
    for (const into of ["flash", "wipe"]) {
      expect(shown(into, 4500, true)).toEqual({ pictures: [A, ["b", 0.5, 1]] });
    }
    expect(shown("through-black", 4500, true)).toEqual({ pictures: [B], veil: ["black", 1] });
  });

  it("cuts at once, and holds a picture over a gap and past the end", () => {
    const gap = beat(9000, picture("a", 0, 2000), picture("b", 4000, 2000, "cut"));
    const at = (ms: number) => frameAt(gap, ms).pictures.map((one) => one.clip.id);
    expect([at(3000), at(4000), at(8000), at(20_000)]).toEqual([["a"], ["b"], ["b"], ["b"]]);
  });

  it("starts black when a first picture comes through black", () => {
    const first = beat(4000, picture("a", 0, 4000, "through-black"));
    expect(frameAt(first, 0).veil).toEqual({ color: "black", opacity: 1 });
    expect(frameAt(first, 250).pictures).toEqual([]);
    expect(frameAt(first, 750).veil).toEqual({ color: "black", opacity: 0.5 });
  });

  it("shows no picture when there is none, so the one before stays up", () => {
    expect(frameAt(beat(1000, bed("effects", "x", 0, 500)), 100).pictures).toEqual([]);
  });
});

describe("sounds", () => {
  const level = (
    timeline: Parameters<typeof frameAt>[0],
    id: string,
    ms: number,
    silent?: string,
  ) =>
    frameAt(timeline, ms, { silent: new Set(silent === undefined ? [] : [silent]) }).sounds.find(
      (one) => one.clip.id === id,
    )?.gain;

  it("is at half level in the middle of each fade", () => {
    const faded = beat(
      10_000,
      bed("ambience", "w", 1000, 8000, { fadeInMs: 1000, fadeOutMs: 2000 }),
    );
    expect(level(faded, "w", 999)).toBeUndefined();
    expect(level(faded, "w", 1500)).toBe(0.5);
    expect(level(faded, "w", 5000)).toBe(1);
    expect(level(faded, "w", 8000)).toBe(0.5);
    expect(level(faded, "w", 9000)).toBeUndefined();
  });

  it("lowers the beds under a voice, and not the effects or under a caption alone", () => {
    const spoken = beat(
      10_000,
      bed("ambience", "w", 0, 10_000),
      bed("effects", "crow", 0, 10_000),
      line("one", 2000, 2000),
      line("two", 6000, 2000, false),
    );
    expect(level(spoken, "w", 2000)).toBe(1);
    expect(level(spoken, "w", 2000 + BED_FADE_MS / 2)).toBeCloseTo((1 + DUCK_GAIN) / 2);
    expect(level(spoken, "w", 3000)).toBeCloseTo(DUCK_GAIN);
    expect(level(spoken, "w", 4000 + BED_FADE_MS / 2)).toBeCloseTo((1 + DUCK_GAIN) / 2);
    expect(level(spoken, "w", 7000)).toBe(1);
    expect(level(spoken, "crow", 3000)).toBe(1);
    // A voice that cannot play is a caption alone.
    expect(level(spoken, "w", 3000, "one")).toBe(1);
    expect(level(spoken, "one", 3000, "one")).toBeUndefined();
  });

  it("carries ambience and music on past the end, unless they fade out or stop before", () => {
    const ends = beat(
      5000,
      bed("ambience", "on", 0, 5000),
      bed("ambience", "short", 0, 4000, { row: 1 }),
      bed("ambience", "fades", 0, 5000, { row: 2, fadeOutMs: 500 }),
      bed("music", "tune", 1000, 4000),
      bed("effects", "bang", 0, 5000),
    );
    const after = frameAt(ends, 60_000).sounds;
    expect(after.map((one) => [one.clip.id, one.carried, one.gain])).toEqual([
      ["on", true, 1],
      ["tune", true, 1],
    ]);
  });
});

describe("lines and mouths", () => {
  const talk = beat(
    12_000,
    line("one", 1000, 2000),
    line("two", 5000, 2000),
    line("three", 8000, 2000, false),
    { id: "m1", track: "mouth", follows: "one", character: "mara" },
    { id: "m3", track: "mouth", follows: "three", character: "tomas" },
  );
  const at = (ms: number) => {
    const { line: on, mouth } = frameAt(talk, ms);
    return [on?.id, mouth?.clip.id, mouth?.speaking];
  };

  it("shows a line for its own time, and a speaker until another one's line", () => {
    expect(at(0)).toEqual([undefined, undefined, undefined]);
    expect(at(1000)).toEqual(["one", "m1", true]);
    expect(at(3000)).toEqual([undefined, "m1", false]);
    // Another's words: the speaker stays with a closed mouth.
    expect(at(5500)).toEqual(["two", "m1", false]);
    // A caption alone moves no mouth.
    expect(at(8500)).toEqual(["three", "m3", false]);
    expect(at(30_000)).toEqual([undefined, "m3", false]);
  });

  it("gives how far into its line a mouth is", () => {
    expect(frameAt(talk, 1700).mouth?.lineMs).toBe(700);
  });
});

it("passes a Tower clip once", () => {
  const cue = beat(4000, { id: "t", track: "tower", ref: "cue", startMs: 1000, durationMs: 500 });
  const ids = (from: number, to: number) => towerClipsBetween(cue, from, to).map((one) => one.id);
  expect([ids(0, 999), ids(999, 1000), ids(1000, 3000)]).toEqual([[], ["t"], []]);
});

describe("a loop that comes round (#1324)", () => {
  const road = beat(
    6000,
    picture("a", 0, 3000, "through-black"),
    picture("b", 3000, 3000),
    bed("ambience", "wind", 0, 6000, { fadeInMs: 1000 }),
    bed("music", "tune", 2000, 4000),
  );
  const level = (ms: number, round: number, id: string) =>
    frameAt(road, ms, { loop: true, round }).sounds.find((one) => one.clip.id === id);

  it("goes from the last picture to the first with no black", () => {
    const frame = frameAt(road, 500, { loop: true, round: 1 });
    expect(frame.veil).toBeUndefined();
    expect(frame.pictures.map((one) => [one.clip.id, one.opacity])).toEqual([
      ["b", 1],
      ["a", 0.5],
    ]);
    expect(frameAt(road, 500, { loop: true }).veil?.color).toBe("black");
  });

  it("keeps the last picture on until the first one starts", () => {
    const late = beat(4000, picture("a", 1000, 1000), picture("b", 2000, 2000));
    expect(frameAt(late, 500).pictures).toEqual([]);
    expect(frameAt(late, 500, { loop: true, round: 1 }).pictures.map((one) => one.clip.id)).toEqual(
      ["b"],
    );
  });

  it("plays a bed of the whole beat straight on, and fades out one that is not", () => {
    expect(level(100, 0, "wind")?.gain).toBeCloseTo(0.1);
    expect(level(100, 1, "wind")).toMatchObject({ gain: 1, offsetMs: 6100 });
    expect(level(5700, 0, "tune")?.gain).toBeCloseTo(0.5);
    expect(frameAt(road, 5700).sounds.find((one) => one.clip.id === "tune")?.gain).toBe(1);
    expect(level(100, 1, "tune")).toBeUndefined();
  });

  it("goes to black from the beat before when there is one", () => {
    expect(frameAt(road, 100).veil?.opacity).toBe(1);
    expect(frameAt(road, 100, { over: true }).veil?.opacity).toBeCloseTo(0.2);
  });
});

describe("resolveFoeComposite (#1410)", () => {
  const foe: ResolvedFoe = {
    id: "wight",
    assetId: "foe.wight",
    url: "/p/wight.png",
    file: "wight.png",
    effects: [{ kind: "glow", color: "#66ffcc", strength: 1, speed: 1 }],
  };

  it("returns undefined when either slot or foe is missing", () => {
    const slot = foeSlotSchema.parse({});
    expect(resolveFoeComposite(undefined, foe, { imageCount: 1 })).toBeUndefined();
    expect(resolveFoeComposite(slot, undefined, { imageCount: 1 })).toBeUndefined();
  });

  it("clamps slotOver to rendered imageCount, exposes 7-layer order, tint filter, and reducedMotion", () => {
    const slot = foeSlotSchema.parse({
      anchor: { x: 0.48, y: 0.9 },
      scale: 0.8,
      over: 2,
      tint: { color: "#223344", strength: 0.4, brightness: 0.85, contrast: 1.15 },
    });
    const stacked = resolveFoeComposite(slot, foe, { imageCount: 4, reducedMotion: false });
    expect(stacked?.layers).toEqual(COMPOSITE_LAYERS);
    expect(stacked?.slotOver).toBe(2);
    expect(stacked?.filterCss).toBe("brightness(0.85) contrast(1.15)");
    expect(stacked?.effects).toHaveLength(1);

    const fallback = resolveFoeComposite(slot, foe, {
      imageCount: 1,
      reducedMotion: true,
      effects: false,
    });
    expect(fallback?.slotOver).toBe(0);
    expect(fallback?.reducedMotion).toBe(true);
    expect(fallback?.effects).toEqual([]);
    expect(fallback?.shadow.opacity).toBeGreaterThan(0);
    expect(foeFilterCss(undefined)).toBeUndefined();
  });
});
