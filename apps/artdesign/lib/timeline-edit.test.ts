import { timelineIssues, timelineSchema, VISUAL_KINDS } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  clipOf,
  rowsOfBeat,
  spanOf,
} from "./beat-timeline.ts";
import {
  addClip,
  addEffect,
  addFoe,
  type Edited,
  type EditResult,
  fadeLongBed,
  inRow,
  moveClip,
  needsMask,
  placeInside,
  removeClip,
  removeFoe,
  setAsset,
  setCue,
  setEffect,
  setEnding,
  setFade,
  setFoe,
  setMouth,
  setMovement,
  setTransition,
  setVoice,
  splitClip,
  transitionMs,
} from "./timeline-edit.ts";

const edited = (result: EditResult): BeatTimeline => {
  if ("refused" in result) throw new Error(result.refused);
  return result.timeline;
};
/** What the pack's rules say, without the assets, which these tests have none of. */
const issues = (timeline: BeatTimeline) =>
  timelineIssues(timeline, () => undefined).map(({ message }) => message);

/** The approved example: two pictures, movements, two lines, a mouth, a bed and a crow. */
const beat = (): BeatTimeline => ({
  type: "timeline",
  durationMs: 30_000,
  clips: [
    {
      id: "road",
      track: "picture",
      ref: "road",
      startMs: 0,
      durationMs: 15_000,
      in: { kind: "through-black", durationMs: 1000 },
    },
    {
      id: "tomas",
      track: "picture",
      ref: "close",
      startMs: 14_000,
      durationMs: 16_000,
      in: { kind: "crossfade", durationMs: 1000 },
    },
    {
      id: "road-move",
      track: "camera",
      picture: "road",
      fit: true,
      move: "drift-right",
      strength: 1,
    },
    {
      id: "tomas-move",
      track: "camera",
      picture: "tomas",
      startMs: 16_000,
      durationMs: 8000,
      move: "push-in",
      strength: 0.5,
    },
    {
      id: "line-1",
      track: "dialogue",
      caption: "c1",
      voice: "v1",
      startMs: 8000,
      durationMs: 6000,
    },
    {
      id: "line-2",
      track: "dialogue",
      caption: "c2",
      voice: "v2",
      startMs: 15_600,
      durationMs: 6600,
    },
    { id: "mouth-2", track: "mouth", follows: "line-2", character: "tomas" },
    {
      id: "wind",
      track: "ambience",
      ref: "wind",
      startMs: 0,
      durationMs: 30_000,
      fadeInMs: 1500,
      fadeOutMs: 2000,
    },
    { id: "crow", track: "effects", ref: "crow", startMs: 3000, durationMs: 1600 },
  ],
});

/** What must hold after every edit. */
function sound(timeline: BeatTimeline): void {
  expect(new Set(timeline.clips.map((clip) => clip.id)).size).toBe(timeline.clips.length);
  let last = 0;
  for (const { clips } of rowsOfBeat(timeline, {})) {
    clips.forEach((clip, i) => {
      const { start, end } = spanOf(clip, timeline);
      last = Math.max(last, end);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      const next = clips[i + 1];
      if (next === undefined || clip.track === "mouth") return;
      const over = next.track === "picture" ? transitionMs(next) : 0;
      if (clip.track === "camera" && next.track === "camera" && clip.picture !== next.picture)
        return;
      expect(end, `${clip.id} into ${next.id}`).toBeLessThanOrEqual(
        spanOf(next, timeline).start + over,
      );
    });
  }
  expect(timeline.durationMs).toBe(last);
}
const ok = (result: EditResult): Edited => {
  if ("refused" in result) throw new Error(result.refused);
  sound(result.timeline);
  return result;
};
const no = (result: EditResult): string => {
  if ("refused" in result) return result.refused;
  throw new Error("it was allowed");
};
const at = (result: EditResult, id: string) => {
  const { timeline } = ok(result);
  const clip = clipOf(timeline, id);
  if (!clip) throw new Error(id);
  const { start, end } = spanOf(clip, timeline);
  return [start, end];
};
const get = (timeline: BeatTimeline, id: string): BeatClip | undefined => clipOf(timeline, id);

describe("moving and trimming", () => {
  it("moves in tenths and stays between its neighbours", () => {
    expect(at(moveClip(beat(), "crow", "move", 5040), "crow")).toEqual([5000, 6600]);
    expect(at(moveClip(beat(), "crow", "move", -400), "crow")).toEqual([0, 1600]);
    expect(at(moveClip(beat(), "line-1", "move", 12_000), "line-1")).toEqual([9600, 15_600]);
    expect(at(moveClip(beat(), "line-2", "start", 9000), "line-2")).toEqual([14_000, 22_200]);
  });

  it("sticks to edges and the playhead, less when zoomed in", () => {
    const snap = { playhead: 5000, zoom: 1 };
    expect(at(moveClip(beat(), "crow", "move", 5200, snap), "crow")).toEqual([5000, 6600]);
    expect(at(moveClip(beat(), "crow", "move", 6200, snap), "crow")).toEqual([6400, 8000]);
    expect(at(moveClip(beat(), "crow", "move", 5200, { ...snap, zoom: 4 }), "crow")).toEqual([
      5200, 6800,
    ]);
  });

  it("never makes a piece shorter than half a second", () => {
    expect(at(moveClip(beat(), "crow", "end", 0), "crow")).toEqual([3000, 3500]);
    expect(at(moveClip(beat(), "crow", "start", 9000), "crow")).toEqual([4100, 4600]);
  });

  it("lets pictures overlap for their transition and no longer", () => {
    expect(at(moveClip(beat(), "road", "end", 20_000), "road")).toEqual([0, 15_000]);
    expect(at(moveClip(beat(), "tomas", "start", 3000), "tomas")).toEqual([14_000, 30_000]);
  });

  it("moves a mouth and a fitted movement with what they follow", () => {
    const { timeline } = ok(moveClip(beat(), "line-2", "move", 17_000));
    const mouth = get(timeline, "mouth-2");
    expect(mouth && spanOf(mouth, timeline)).toEqual({ start: 17_000, end: 23_600 });
    expect(no(moveClip(beat(), "mouth-2", "move", 0))).toContain("line");
    expect(at(moveClip(beat(), "road", "end", 12_000), "road-move")).toEqual([0, 12_000]);
  });

  it("gives a movement its own time once it is moved, inside its picture", () => {
    expect(at(moveClip(beat(), "road-move", "start", 4000), "road-move")).toEqual([4000, 15_000]);
    expect(at(moveClip(beat(), "tomas-move", "move", 28_000), "tomas-move")).toEqual([
      22_000, 30_000,
    ]);
    expect(at(moveClip(beat(), "tomas", "start", 20_000), "tomas-move")).toEqual([20_000, 28_000]);
  });

  it("makes the beat longer and takes the ambience along", () => {
    const { timeline } = ok(moveClip(beat(), "tomas", "end", 35_000));
    expect(timeline.durationMs).toBe(35_000);
    expect(get(timeline, "wind")).toMatchObject({ durationMs: 35_000, fadeOutMs: 2000 });
    const own = ok(moveClip(beat(), "wind", "end", 20_000)).timeline;
    expect(own.durationMs).toBe(30_000);
    expect(get(own, "wind")).toMatchObject({ durationMs: 20_000 });
  });
});

describe("adding, splitting and removing", () => {
  it("adds at the playhead and shortens what it lands on", () => {
    const { timeline, select } = ok(addClip(beat(), { track: "picture", ref: "new" }, 5000));
    expect(select && get(timeline, select)).toMatchObject({ startMs: 5000, durationMs: 9000 });
    expect(get(timeline, "road")).toMatchObject({ durationMs: 5000 });
  });

  it("puts a line and an effect in the next free place", () => {
    const line = ok(addClip(beat(), { track: "dialogue", caption: "c3", lengthMs: 9000 }, 9000));
    expect(get(line.timeline, line.select ?? "")).toMatchObject({
      startMs: 14_000,
      durationMs: 1600,
    });
    const late = ok(addClip(beat(), { track: "dialogue", caption: "c3", lengthMs: 9000 }, 25_000));
    expect(late.timeline.durationMs).toBe(34_000);
    const effect = ok(addClip(beat(), { track: "effects", ref: "bell" }, 4000));
    expect(get(effect.timeline, effect.select ?? "")).toMatchObject({
      startMs: 4600,
      durationMs: 2000,
    });
  });

  it("starts a new row's bed with the beat, and an empty beat with something to see", () => {
    const { timeline } = ok(
      addClip(beat(), { track: "ambience", ref: "crowd" }, 9000, { newRow: true }),
    );
    expect(inRow(timeline, "ambience", 1)).toMatchObject([
      { row: 1, startMs: 0, durationMs: 30_000 },
    ]);
    const empty: BeatTimeline = { type: "timeline", durationMs: 0, clips: [] };
    expect(ok(addClip(empty, { track: "music", ref: "cello" }, 0)).timeline.durationMs).toBe(
      10_000,
    );
  });

  it("gives a still picture a movement for all its time, and a moving one the rest", () => {
    const still = ok(removeClip(beat(), "road-move", "Drift right")).timeline;
    const { timeline, select } = ok(addClip(still, { track: "camera" }, 3000));
    expect(get(timeline, select ?? "")).toMatchObject({ picture: "road", fit: true });
    const more = ok(addClip(beat(), { track: "camera", move: "rise" }, 26_000));
    expect(get(more.timeline, more.select ?? "")).toMatchObject({
      startMs: 26_000,
      durationMs: 4000,
    });
    expect(
      no(addClip({ type: "timeline", durationMs: 0, clips: [] }, { track: "camera" }, 0)),
    ).toContain("picture");
  });

  it("says when there is no room", () => {
    const full = ok(moveClip(beat(), "line-2", "start", 14_000)).timeline;
    expect(no(addClip(full, { track: "dialogue", caption: "c", lengthMs: 1000 }, 9000))).toContain(
      "no room",
    );
  });

  it("splits a picture with its movement, and refuses at an edge or in a line", () => {
    const { timeline, select } = ok(splitClip(beat(), "road", 6000));
    expect(get(timeline, "road")).toMatchObject({ durationMs: 6000 });
    expect(get(timeline, select ?? "")).toEqual({
      id: select,
      track: "picture",
      ref: "road",
      startMs: 6000,
      durationMs: 9000,
    });
    expect(timeline.clips.filter((clip) => clip.track === "camera")).toHaveLength(3);
    expect(no(splitClip(beat(), "road", 200))).toContain("playhead");
    expect(no(splitClip(beat(), "line-1", 9000))).toContain("recording");
  });

  it("takes a row away with its last piece, and all that hung on a picture", () => {
    const { timeline, said } = ok(removeClip(beat(), "crow", "Crow"));
    expect(rowsOfBeat(timeline, {}).some((row) => row.track === "effects")).toBe(false);
    expect(said).toContain("row");
    const gone = ok(removeClip(beat(), "tomas", "Tomas")).timeline;
    expect(get(gone, "tomas-move")).toBeUndefined();
    expect(gone.durationMs).toBe(22_200);
    expect(get(ok(removeClip(beat(), "line-2", "Line")).timeline, "mouth-2")).toBeUndefined();
  });
});

describe("one piece's settings", () => {
  it("shortens the picture before when a transition gets shorter", () => {
    const cut = ok(setTransition(beat(), "tomas", "cut")).timeline;
    expect(get(cut, "road")).toMatchObject({ durationMs: 14_000 });
    expect(get(cut, "tomas")).not.toHaveProperty("in");
    const half = ok(setTransition(beat(), "tomas", "wipe", 500)).timeline;
    expect(get(half, "tomas")).toMatchObject({ in: { kind: "wipe", durationMs: 500 } });
    expect(no(setTransition(beat(), "road", "wipe"))).toContain("first picture");
  });

  it("fits a movement to its picture and back", () => {
    const fitted = ok(setMovement(beat(), "tomas-move", { fit: true })).timeline;
    expect(get(fitted, "tomas-move")).toEqual({
      id: "tomas-move",
      track: "camera",
      picture: "tomas",
      fit: true,
      move: "push-in",
      strength: 0.5,
    });
    expect(at(setMovement(beat(), "road-move", { fit: false, move: "rise" }), "road-move")).toEqual(
      [0, 15_000],
    );
  });

  it("keeps fades inside half of the piece", () => {
    expect(get(ok(setFade(beat(), "crow", "fadeInMs", 5000)).timeline, "crow")).toMatchObject({
      fadeInMs: 800,
    });
    expect(get(ok(setFade(beat(), "wind", "fadeInMs", 0)).timeline, "wind")).not.toHaveProperty(
      "fadeInMs",
    );
  });

  it("makes a line a caption alone, and stops its mouth", () => {
    const { timeline } = ok(setVoice(beat(), "line-2", undefined));
    expect(get(timeline, "line-2")).not.toHaveProperty("voice");
    expect(get(timeline, "mouth-2")).toBeUndefined();
    expect(no(setMouth(timeline, "line-2", { character: "tomas" }))).toContain("caption");
    const bare: BeatTimeline = {
      ...beat(),
      clips: [{ id: "l", track: "dialogue", voice: "v", startMs: 0, durationMs: 1000 }],
    };
    expect(no(setVoice(bare, "l", undefined))).toContain("no written words");
  });

  it("turns a line's mouth on and off", () => {
    const on = ok(setMouth(beat(), "line-1", { character: "tomas", mood: "sad" })).timeline;
    expect(on.clips.filter((clip) => clip.track === "mouth")).toHaveLength(2);
    expect(get(on, "line-1")).not.toHaveProperty("still");
    const off = ok(setMouth(on, "line-1", undefined)).timeline;
    expect(off.clips).toHaveLength(beat().clips.length);
    expect(get(off, "line-1")).toMatchObject({ still: true });
    const again = ok(setMouth(off, "line-1", { character: "tomas" })).timeline;
    expect(get(again, "line-1")).not.toHaveProperty("still");
  });

  it("keeps the start of a new take and says when it touches the next piece", () => {
    const short = ok(setAsset(beat(), "line-1", "v1b", 4210));
    expect(get(short.timeline, "line-1")).toMatchObject({
      voice: "v1b",
      startMs: 8000,
      durationMs: 4210,
    });
    expect(short.said).toBeUndefined();
    const long = ok(setAsset(beat(), "line-1", "v1b", 9000));
    expect(get(long.timeline, "line-1")).toMatchObject({ durationMs: 7600 });
    expect(long.said).toContain("touches the next piece");
  });
});

it("holds after any run of edits", () => {
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % below;
  };
  let timeline = beat();
  for (let i = 0; i < 3000; i++) {
    const clip = timeline.clips[random(timeline.clips.length)];
    const time = random(40) * 1000 + random(10) * 100;
    const edits: (() => EditResult)[] = [
      () => moveClip(timeline, clip?.id ?? "", "move", time, { playhead: 7000, zoom: 1 }),
      () => moveClip(timeline, clip?.id ?? "", "start", time),
      () => moveClip(timeline, clip?.id ?? "", "end", time),
      () => splitClip(timeline, clip?.id ?? "", time),
      () =>
        timeline.clips.length > 4 ? removeClip(timeline, clip?.id ?? "", "It") : { refused: "" },
      () => addClip(timeline, { track: "picture", ref: "x" }, time),
      () => addClip(timeline, { track: "camera", move: "rise" }, time),
      () => addClip(timeline, { track: "effects", ref: "x" }, time, { newRow: random(5) === 0 }),
      () =>
        setTransition(
          timeline,
          clip?.id ?? "",
          (["cut", "crossfade", "wipe"] as const)[random(3)] ?? "cut",
          random(30) * 100,
        ),
      () => setMovement(timeline, clip?.id ?? "", { fit: random(2) === 0 }),
    ];
    const result = edits[random(edits.length)]?.();
    if (result && !("refused" in result)) {
      sound(result.timeline);
      timeline = result.timeline;
    }
  }
}, 15_000);

describe("a bed longer than its clip", () => {
  const cut = (): BeatTimeline => ({
    ...beat(),
    clips: [
      { id: "wind", track: "ambience", ref: "wind", startMs: 0, durationMs: 10_000 },
      { id: "end", track: "music", ref: "low", startMs: 20_000, durationMs: 10_000 },
    ],
  });
  it("fades out when it is cut before the beat ends, and only then", () => {
    expect(get(fadeLongBed(cut(), "wind", 40_000), "wind")).toMatchObject({ fadeOutMs: 2000 });
    // It loops, it is carried on past the beat, or its length is not known.
    expect(fadeLongBed(cut(), "wind", 4000)).toEqual(cut());
    expect(fadeLongBed(cut(), "end", 40_000)).toEqual(cut());
    expect(fadeLongBed(cut(), "wind")).toEqual(cut());
  });
  it("leaves the author's own fade", () => {
    const own = ok(setFade(cut(), "wind", "fadeOutMs", 500)).timeline;
    expect(fadeLongBed(own, "wind", 40_000)).toEqual(own);
  });
});

describe("effects on a picture (decision 0007)", () => {
  const effect = (id: string, more: object = {}): BeatClip => ({
    id,
    track: "visual",
    picture: "road",
    kind: "mist",
    strength: 1,
    speed: 1,
    ...more,
  });
  const lit = (...effects: BeatClip[]): BeatTimeline => {
    const plain = beat();
    return { ...plain, clips: [...plain.clips, ...effects] };
  };
  const effects = (timeline: BeatTimeline) =>
    timeline.clips.filter((clip) => clip.track === "visual");

  it("has its own row, and lasts as long as its picture when it says no time", () => {
    const timeline = lit(effect("fog"));
    expect(rowsOfBeat(timeline, {}).map((row) => row.label)).toContain("Effects");
    const [fog] = effects(timeline);
    expect(fog && spanOf(fog, timeline)).toEqual({ start: 0, end: 15_000 });
  });

  const one = (timeline: BeatTimeline, id = "fog") => {
    const clip = clipOf(timeline, id);
    if (clip?.track !== "visual") throw new Error(`no effect ${id}`);
    return clip;
  };

  it("is moved and trimmed inside its picture, and removed", () => {
    const timeline = lit(effect("fog", { startMs: 2000, durationMs: 4000 }));
    expect(one(edited(moveClip(timeline, "fog", "move", 5000)))).toMatchObject({ startMs: 5000 });
    // The picture ends at 15 s and begins at 0.
    expect(one(edited(moveClip(timeline, "fog", "move", 14_000)))).toMatchObject({
      startMs: 11_000,
      durationMs: 4000,
    });
    expect(one(edited(moveClip(timeline, "fog", "end", 20_000)))).toMatchObject({
      startMs: 2000,
      durationMs: 13_000,
    });
    expect(effects(edited(removeClip(timeline, "fog", "Mist")))).toEqual([]);
  });

  it("goes in two at the playhead, and a figure that passes once does not", () => {
    const next = edited(splitClip(lit(effect("fog")), "fog", 5000));
    const halves = effects(next).map((clip) => spanOf(clip, next));
    expect(halves).toEqual([
      { start: 0, end: 5000 },
      { start: 5000, end: 15_000 },
    ]);
    const passer = lit(effect("passer", { kind: "figure", atMs: 3000 }));
    expect(splitClip(passer, "passer", 5000)).toHaveProperty("refused");
  });

  it("is added to the picture at the playhead, on a row of its own", () => {
    const first = edited(addEffect(lit(), "mist", 20_000));
    const second = edited(addEffect(first, "sparks", 20_000));
    const elsewhere = edited(addEffect(second, "bats", 1000));
    const added = effects(elsewhere);
    expect(added.map(({ kind, picture, row }) => [kind, picture, row ?? 0])).toEqual([
      ["mist", "tomas", 0],
      ["sparks", "tomas", 1],
      ["bats", "road", 0],
    ]);
    expect(issues(elsewhere)).toEqual(issues(lit()));
    expect(addEffect({ type: "timeline", durationMs: 1000, clips: [] }, "mist", 0)).toHaveProperty(
      "refused",
    );
  });

  it("keeps the pack's rules for every kind, with a mask where one is needed", () => {
    for (const kind of VISUAL_KINDS) {
      const next = edited(addEffect(lit(), kind, 1000, needsMask(kind) ? "water.mask" : undefined));
      const wrong = issues(next).filter((issue) => !issues(lit()).includes(issue));
      expect(wrong, kind).toEqual([]);
    }
  });

  it("has times of its own, or its picture's", () => {
    const own = edited(setEffect(lit(effect("fog")), "fog", { fit: false }));
    expect(one(own)).toMatchObject({ startMs: 0, durationMs: 15_000 });
    const again = edited(setEffect(own, "fog", { fit: true, strength: 0.5 }));
    expect(one(again).startMs).toBeUndefined();
    expect(one(again).strength).toBe(0.5);
    // A longer one goes to a free row, away from what stood next to it.
    const pair = lit(
      effect("fog", { startMs: 0, durationMs: 4000 }),
      effect("rain", { startMs: 5000, durationMs: 4000 }),
    );
    expect(one(edited(setEffect(pair, "fog", { fit: true }))).row).toBe(1);
  });

  it("stays on the painting wherever its place is put", () => {
    expect(placeInside({ x: 0.9, y: -1, width: 0.4, height: 0 })).toEqual({
      x: 0.6,
      y: 0,
      width: 0.4,
      height: 0.01,
    });
  });

  it("stays as it is through an edit of another piece, and goes with its picture", () => {
    const timeline = lit(effect("fog"), effect("crow", { startMs: 2000, durationMs: 4000 }));
    const next = edited(moveClip(timeline, "tomas-move", "move", 18_000));
    expect(effects(next)).toEqual(effects(timeline));
    expect(effects(edited(removeClip(timeline, "road", "Road")))).toEqual([]);
  });

  it("goes along when its picture is moved, and keeps its place in it", () => {
    const timeline = lit(
      effect("fog"),
      effect("rain", { startMs: 17_000, durationMs: 2000 }),
      effect("passer", { kind: "figure", atMs: 18_000 }),
    );
    const own = timeline.clips.map((clip) =>
      clip.track === "visual" ? { ...clip, picture: "tomas" } : clip,
    );
    const next = edited(moveClip({ ...timeline, clips: own }, "tomas", "move", 25_000));
    const picture = next.clips.find((clip) => clip.id === "tomas");
    const was = timeline.clips.find((clip) => clip.id === "tomas");
    if (picture?.track !== "picture" || was?.track !== "picture") throw new Error("no picture");
    const by = picture.startMs - was.startMs;
    expect(by).toBeGreaterThan(5000);
    expect(effects(next)).toEqual([
      { ...effect("fog"), picture: "tomas" },
      { ...effect("rain", { startMs: 17_000 + by, durationMs: 2000 }), picture: "tomas" },
      { ...effect("passer", { kind: "figure", atMs: 18_000 + by }), picture: "tomas" },
    ]);
  });

  it("goes when the moment a figure passes is cut away", () => {
    const timeline = lit(effect("passer", { kind: "figure", atMs: 12_000 }));
    expect(effects(edited(moveClip(timeline, "road", "end", 14_000)))).toHaveLength(1);
    expect(effects(edited(moveClip(timeline, "road", "end", 10_000)))).toEqual([]);
  });

  it("ends with its picture when that gets shorter", () => {
    const timeline = lit(
      effect("long", { startMs: 2000, durationMs: 12_000 }),
      effect("late", { startMs: 11_000, durationMs: 2000 }),
    );
    const next = edited(moveClip(timeline, "road", "end", 10_000));
    expect(effects(next)).toEqual([effect("long", { startMs: 2000, durationMs: 8000 })]);
  });

  it("is on both halves of a picture that is split", () => {
    const timeline = lit(
      effect("fog"),
      effect("rain", { startMs: 4000, durationMs: 4000 }),
      effect("passer", { kind: "figure", atMs: 9000 }),
    );
    const next = edited(splitClip(timeline, "road", 6000));
    const second = next.clips.find((clip) => clip.track === "picture" && clip.startMs === 6000)?.id;
    expect(second).toBeDefined();
    const on = (picture: string | undefined) =>
      effects(next)
        .filter((clip) => clip.track === "visual" && clip.picture === picture)
        .map((clip) => spanOf(clip, next));
    expect(on("road")).toEqual([
      { start: 0, end: 6000 },
      { start: 4000, end: 6000 },
    ]);
    expect(on(second)).toHaveLength(3);
    expect(on(second)).toContainEqual({ start: 6000, end: 8000 });
    const ids = next.clips.map((clip) => clip.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the Tower's rows (#1340)", () => {
  const assets = {
    dim: { type: "atomic", kind: "tower_cue", tower: { kind: "lights", sequence: "dungeonIdle" } },
    red: {
      type: "atomic",
      kind: "tower_cue",
      tower: { kind: "lights", sequence: "angryStrobe01" },
    },
    wolves: { type: "atomic", kind: "tower_cue", tower: { kind: "sound", sound: 74 } },
  } as unknown as Assets;
  const tower = (id: string, ref: string, startMs: number, durationMs: number): BeatClip => ({
    id,
    track: "tower",
    ref,
    startMs,
    durationMs,
  });
  const lit = (): BeatTimeline => ({
    ...beat(),
    clips: [
      ...beat().clips,
      tower("dim", "dim", 0, 5000),
      tower("red", "red", 6000, 4000),
      tower("howl", "wolves", 2000, 1000),
    ],
  });
  const time = (timeline: BeatTimeline, id: string) => {
    const clip = clipOf(timeline, id);
    if (clip?.track !== "tower") throw new Error(`no cue ${id}`);
    return [clip.startMs, clip.durationMs];
  };

  it("stops lights at lights, and lets a sound stand anywhere", () => {
    expect(time(edited(moveClip(lit(), "dim", "end", 9000, undefined, assets)), "dim")).toEqual([
      0, 6000,
    ]);
    expect(time(edited(moveClip(lit(), "howl", "move", 7000, undefined, assets)), "howl")).toEqual([
      7000, 1000,
    ]);
    expect(moveClip(lit(), "howl", "end", 7000, undefined, assets)).toHaveProperty("refused");
    expect(splitClip(lit(), "dim", 2000)).toHaveProperty("refused");
  });

  it("sticks to the edges of a movement and of a line", () => {
    const snap = { playhead: 0, zoom: 1 };
    // Tomas's movement starts at 16 s.
    const next = edited(moveClip(lit(), "howl", "move", 16_100, snap, assets));
    expect(time(next, "howl")[0]).toBe(16_000);
    const line = clipOf(lit(), "line-1");
    if (line?.track !== "dialogue") throw new Error("no line");
    const near = edited(moveClip(lit(), "howl", "move", line.startMs + 90, snap, assets));
    expect(time(near, "howl")[0]).toBe(line.startMs);
  });

  it("adds each kind to its own row, and says which row has gone with its last clip", () => {
    const dark: BeatTimeline = { ...beat() };
    const light = edited(
      addClip(dark, { track: "tower", lane: "lights", ref: "dim" }, 3000, {}, assets),
    );
    const both = edited(
      addClip(light, { track: "tower", lane: "sound", ref: "wolves" }, 3000, {}, assets),
    );
    expect(
      rowsOfBeat(both, assets).flatMap(({ lane, clips }) => (lane ? [[lane, clips.length]] : [])),
    ).toEqual([
      ["lights", 1],
      ["sound", 1],
    ]);
    const [cue] = rowsOfBeat(both, assets).find(({ lane }) => lane === "lights")?.clips ?? [];
    expect(removeClip(both, cue?.id ?? "", "Dungeon idle", assets)).toHaveProperty(
      "said",
      expect.stringContaining("row"),
    );
  });

  it("changes a cue and keeps where it stands", () => {
    const next = edited(setCue(lit(), "dim", "red"));
    expect(clipOf(next, "dim")).toMatchObject({ ref: "red", startMs: 0, durationMs: 5000 });
    const timed = edited(setCue(lit(), "howl", "wolves", { lengthMs: 4200 }));
    expect(time(timed, "howl")).toEqual([2000, 4200]);
    // Nobody timed it, so it has the second that stands for a cue, and never zero.
    expect(time(edited(setCue(timed, "howl", "wolves", { lengthMs: undefined })), "howl")).toEqual([
      2000, 1000,
    ]);
  });
});

it("keeps an ending, and holds without one", () => {
  const loop = edited(setEnding(beat(), { kind: "loop" }));
  expect(loop.ending).toEqual({ kind: "loop" });
  expect(edited(setEnding(loop, { kind: "hold" }))).toEqual(beat());
});

describe("a foe layer (#1435)", () => {
  const slotOf = (timeline: BeatTimeline, id = "road") => {
    const clip = clipOf(timeline, id);
    return clip?.track === "picture" ? clip.foeSlot : undefined;
  };
  const withFoe = () => edited(addFoe(beat(), "road"));

  it("starts with the schema's own numbers, and only on a picture", () => {
    expect(slotOf(withFoe())).toEqual({ anchor: { x: 0.5, y: 0.88 }, scale: 0.75 });
    const twice = edited(setFoe(withFoe(), "road", { scale: 1.2 }));
    expect(edited(addFoe(twice, "road"))).toEqual(twice);
    for (const id of ["nothing", "wind"]) expect(addFoe(beat(), id)).toHaveProperty("refused");
    expect(setFoe(beat(), "road", { scale: 1 })).toHaveProperty("refused");
  });

  it("changes one thing, keeps the rest, and still passes the pack's schema and rules", () => {
    let now = edited(setFoe(withFoe(), "road", { anchor: { x: 0.3, y: 0.9 } }));
    now = edited(setFoe(now, "road", { shadow: { width: 0.5 } }));
    now = edited(setFoe(now, "road", { shadow: { opacity: 0.2 } }));
    now = edited(setFoe(now, "road", { tint: {} }));
    now = edited(setFoe(now, "road", { tint: { strength: 0.6 } }));
    expect(slotOf(now)).toEqual({
      anchor: { x: 0.3, y: 0.9 },
      scale: 0.75,
      shadow: { opacity: 0.2, width: 0.5, height: 0.08, blur: 0.35, offsetY: 0 },
      tint: { color: "#1c2838", strength: 0.6, brightness: 1, contrast: 1 },
    });
    expect(timelineSchema.parse(JSON.parse(JSON.stringify(now)))).toEqual(now);
    expect(issues(now)).toEqual([]);
    now = edited(setFoe(now, "road", { shadow: undefined, tint: undefined }));
    expect(slotOf(now)).toEqual({ anchor: { x: 0.3, y: 0.9 }, scale: 0.75 });
  });

  it("refuses what the schema refuses, and leaves nothing behind when it goes", () => {
    for (const change of [{ scale: 4 }, { anchor: { x: 2, y: 0 } }, { shadow: { width: 0 } }])
      expect(setFoe(withFoe(), "road", change)).toHaveProperty("refused");
    expect(edited(removeFoe(withFoe(), "road"))).toEqual(beat());
    expect("foeSlot" in (clipOf(edited(removeFoe(withFoe(), "road")), "road") ?? {})).toBe(false);
  });

  it("leaves every time alone, also when a sound outlasts the picture", () => {
    const loop: BeatTimeline = {
      type: "timeline",
      durationMs: 2000,
      ending: { kind: "loop" },
      clips: [
        { id: "p", track: "picture", ref: "road", startMs: 0, durationMs: 500 },
        { id: "wind", track: "ambience", ref: "wind", startMs: 0, durationMs: 2000 },
      ],
    };
    const added = edited(addFoe(loop, "p"));
    const changed = edited(setFoe(added, "p", { scale: 1.2 }));
    for (const now of [added, changed]) {
      expect(now.durationMs).toBe(2000);
      expect(now.clips[1]).toEqual(loop.clips[1]);
      expect(issues(now)).toEqual([]);
    }
    expect(edited(removeFoe(changed, "p"))).toEqual(loop);
  });

  it("stands in both halves of a picture that is split", () => {
    const now = edited(splitClip(withFoe(), "road", 6000));
    const halves = now.clips.filter((clip) => clip.track === "picture" && clip.ref === "road");
    expect(halves.map((clip) => slotOf(now, clip.id)?.scale)).toEqual([0.75, 0.75]);
  });
});
