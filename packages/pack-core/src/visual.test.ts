import { describe, expect, it } from "vitest";
import {
  endingRingIssues,
  foeEffectSchema,
  foeSlotSchema,
  groundTravelAt,
  refsOf,
  rejectMasksOf,
  runtimeAtomicSchema,
  type SourceAsset,
  type StackLayer,
  sourceAssetSchema,
  sourceAtomicSchema,
  stackIssues,
  stackSchema,
  type Timeline,
  timelineClipSchema,
  timelineIssues,
  timelineSchema,
  VISUAL_KINDS,
  visualTravel,
} from "./index.ts";

/** The approved demo's ground (design/mockups/living-beats). */
const ground = { top: 0.5, far: 0.05, near: 0.27 };
const rooted = [
  { name: "Wood", file: "back.png", travel: 0.05 },
  { name: "Road", file: "road.png", ground },
  { name: "Trunks", file: "trunks.png", foot: 0.63 },
  { name: "Stumps", file: "stumps.png", foot: 0.9 },
];
const rules = (stack: object[]) =>
  stackIssues(stackSchema.parse(stack)).map((item) => `${item.rule} ${item.index}`);
const change = (index: number, more: object) =>
  rooted.map((layer, at) => (at === index ? { ...layer, ...more } : layer));

describe("standing things", () => {
  it("travel as far as the ground at their foot", () => {
    expect(groundTravelAt(ground, 0.2)).toBe(0.05);
    expect(groundTravelAt(ground, 0.8)).toBeCloseTo(0.182, 10);
    expect(groundTravelAt(ground, 1)).toBeCloseTo(0.27, 10);
    const stack = stackSchema.parse(rooted);
    expect(stack.map((layer) => Number(layer.travel.toFixed(4)))).toEqual([
      0.05, 0.27, 0.1072, 0.226,
    ]);
    expect(stackIssues(stack)).toEqual([]);
  });

  it("parse to the same stack a second time, and leave an older stack as it was", () => {
    const once = stackSchema.parse(rooted);
    expect(stackSchema.parse(JSON.parse(JSON.stringify(once)))).toEqual(once);
    const plain = rooted.map(({ name, file }) => ({ name, file, travel: 0.1 }));
    expect(JSON.stringify(stackSchema.parse(plain))).toBe(JSON.stringify(plain));
  });

  it("need a travel only when nothing roots them", () => {
    const { travel: _travel, ...bare } = rooted[0] as { travel?: number };
    expect(stackSchema.safeParse([bare, ...rooted.slice(1)]).error?.issues[0]).toMatchObject({
      path: [0, "travel"],
    });
  });

  it("cannot be given another travel (ST-8), and the message says to remove it", () => {
    expect(rules(change(2, { travel: 0.107 }))).toEqual([]);
    expect(rules(change(2, { travel: 0.24 }))).toEqual(["ST-8 2"]);
    expect(rules(change(1, { travel: 0.1 }))).toEqual(["ST-8 1"]);
    // An earlier save filled the travels in, and then the ground changed.
    const saved = stackSchema.parse(rooted);
    const moved = saved.map((layer) =>
      layer.ground ? { ...layer, travel: 0.2, ground: { ...ground, near: 0.2 } } : layer,
    );
    const found = stackIssues(moved);
    expect(found.map((item) => item.index)).toEqual([2, 3]);
    expect(found[0]?.message).toContain("Remove its `travel`");
  });

  it("need one ground that moves like ground (ST-7)", () => {
    const flat = rooted.map(({ ground: _ground, ...layer }) => ({ travel: 0.1, ...layer }));
    expect(rules(flat)).toEqual(["ST-7 2", "ST-7 3"]);
    expect(rules(change(0, { travel: 0.27, ground }))).toEqual(["ST-7 1"]);
    expect(rules(change(1, { foot: 0.9 }))).toEqual(["ST-7 1"]);
    expect(rules(change(2, { drift: 0.01 }))).toEqual(["ST-7 2"]);
    expect(rules(change(1, { ground: { top: 0.5, far: 0.3, near: 0.2 } }))).toContain("ST-7 1");
  });
});

const assets: Record<string, SourceAsset> = Object.fromEntries(
  Object.entries({
    road: { type: "atomic", kind: "image", file: "road.png", stack: rooted },
    tavern: { type: "atomic", kind: "image", file: "tavern.png" },
    either: { type: "pool", refs: ["road", "tavern"] },
    glow: { type: "atomic", kind: "image", file: "glow.png", mask_of: "tavern" },
    loose: { type: "atomic", kind: "image", file: "loose.png" },
    fire: { type: "atomic", kind: "image", file: "fire.png" },
    song: { type: "atomic", kind: "music", file: "song.ogg" },
    next: { type: "timeline", durationMs: 1000, clips: [] },
  }).map(([id, asset]) => [id, sourceAssetSchema.parse(asset)]),
);
const lookup = (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
const place = { x: 0.4, y: 0.4, width: 0.2, height: 0.5 };
const beat = (clips: object[], more: object = {}): Timeline =>
  timelineSchema.parse({
    type: "timeline",
    durationMs: 6000,
    clips: [
      { id: "p1", track: "picture", ref: "tavern", startMs: 0, durationMs: 3000 },
      { id: "p2", track: "picture", ref: "road", startMs: 3000, durationMs: 3000 },
      ...clips,
    ],
    ...more,
  });
const effect = (more: object) => ({ id: "e1", track: "visual", picture: "p1", ...more });
const found = (...clips: object[]) =>
  timelineIssues(beat(clips), lookup).map((item) => `${item.rule} ${item.path}`);

describe("effects you see", () => {
  const good: Record<string, object> = {
    light: { mask: "glow" },
    mist: { color: "#6b6254" },
    fire: { picture: "p2", over: 1, art: "fire", place, foot: 0.8 },
    sparks: { picture: "p2", over: 1, place },
    water: { mask: "glow" },
    figure: { mask: "glow", place, everyMs: 80_000, atMs: 1000 },
    bats: {},
  };
  it.each(VISUAL_KINDS)("%s is accepted with what it needs", (kind) => {
    expect(found(effect({ kind, ...good[kind] }))).toEqual([]);
  });

  it("starts at the approved look and speed, and lasts as long as its picture", () => {
    expect(timelineClipSchema.parse(effect({ kind: "bats" }))).toMatchObject({
      strength: 1,
      speed: 1,
    });
    expect(found(effect({ kind: "bats", startMs: 500, durationMs: 1000 }))).toEqual([]);
  });

  it("belongs to a picture of the beat (EF-1), inside its time (EF-2)", () => {
    expect(found(effect({ kind: "mist", picture: "gone" }))).toEqual(["EF-1 clips.2"]);
    expect(found(effect({ kind: "mist", startMs: 500 }))).toEqual(["EF-2 clips.2"]);
    expect(found(effect({ kind: "mist", startMs: 2500, durationMs: 1000 }))).toEqual([
      "EF-2 clips.2",
    ]);
    expect(found(effect({ kind: "figure", mask: "glow", place, atMs: 4000 }))).toEqual([
      "EF-2 clips.2",
    ]);
  });

  it("is in front of an image the picture has (EF-3)", () => {
    expect(found(effect({ kind: "mist", over: 0 }))).toEqual(["EF-3 clips.2"]);
    expect(found(effect({ kind: "mist", picture: "p2", over: 3 }))).toEqual([]);
    const three = {
      ...assets,
      road: { ...assets.road, stack: stackSchema.parse(rooted.slice(1)) },
    };
    const issues = timelineIssues(
      beat([effect({ kind: "mist", picture: "p2", over: 3 })]),
      (id) => (three as Record<string, SourceAsset>)[id],
    );
    expect(issues.map((item) => item.rule)).toEqual(["EF-3"]);
  });

  it("uses its own painting's mask, and an image for its fire (EF-4)", () => {
    expect(found(effect({ kind: "light", picture: "p2", mask: "glow" }))).toEqual(["EF-4 clips.2"]);
    expect(found(effect({ kind: "light", mask: "loose" }))).toEqual(["EF-4 clips.2"]);
    expect(found(effect({ kind: "light", mask: "song" }))).toEqual(["EF-4 clips.2"]);
    expect(found(effect({ kind: "fire", place, art: "song" }))).toEqual(["EF-4 clips.2"]);
    const pooled = beat([effect({ kind: "light", mask: "glow" })]);
    const first = pooled.clips[0];
    if (first?.track === "picture") first.ref = "either";
    expect(timelineIssues(pooled, lookup)).toMatchObject([
      { rule: "EF-4", message: expect.stringContaining("is a pool") },
    ]);
  });

  it("has what its kind needs and nothing it cannot use (EF-5)", () => {
    for (const lacking of [
      { kind: "light" },
      { kind: "fire" },
      { kind: "sparks" },
      { kind: "water", place },
      { kind: "figure", mask: "glow" },
      { kind: "bats", place },
      { kind: "fire", place, foot: 0.8 },
      { kind: "sparks", place, foot: 0.8 },
      { kind: "sparks", place, foot: 0.8, picture: "p2" },
    ]) {
      expect(found(effect(lacking)), JSON.stringify(lacking)).toEqual(["EF-5 clips.2"]);
    }
  });

  it("may share a picture with another on its own row", () => {
    const mist = effect({ kind: "mist" });
    const more = { ...effect({ kind: "bats" }), id: "e2" };
    expect(found(mist, more)).toEqual(["TL-3 clips.3"]);
    expect(found(mist, { ...more, row: 1 })).toEqual([]);
    expect(found(mist, { ...more, picture: "p2" })).toEqual([]);
  });

  it("keeps its place inside the painting, and its color a color", () => {
    const parse = (more: object) => timelineClipSchema.safeParse(effect(more)).success;
    expect(parse({ kind: "sparks", place: { x: 0.7, y: 0.9, width: 0.3, height: 0.1 } })).toBe(
      true,
    );
    expect(parse({ kind: "sparks", place: { ...place, x: 0.9 } })).toBe(false);
    expect(parse({ kind: "mist", color: "grey" })).toBe(false);
    expect(parse({ kind: "mist", strength: 2.1 })).toBe(false);
  });

  it("names its mask and its fire as assets the beat plays", () => {
    const fire = effect({ kind: "fire", place, art: "fire", mask: "glow" });
    expect(refsOf(beat([fire]))).toEqual(["tavern", "road", "glow", "fire"]);
  });
});

describe("how an effect moves with a stack", () => {
  const stack: StackLayer[] = stackSchema.parse(rooted);
  const travel = (more: object) =>
    visualTravel({ kind: "sparks", place, ...more } as Parameters<typeof visualTravel>[0], stack);

  it("stands on the ground at its foot, as the campfire does at 0.8", () => {
    const fire = { kind: "fire", art: "fire", over: 1 };
    expect(travel({ ...fire, foot: 0.8 })).toEqual({ travel: expect.closeTo(0.182, 10) });
    expect(travel({ over: 1, foot: 0.8 })).toEqual({ travel: expect.closeTo(0.182, 10) });
    // With no foot it stands on the bottom of its place: 0.9.
    expect(travel(fire)).toEqual({ travel: expect.closeTo(0.226, 10) });
  });

  it("lies on the ground row by row, and flies with its far edge", () => {
    expect(travel({ kind: "mist", over: 1 })).toEqual({ ground });
    expect(travel({ kind: "fire", over: 1 })).toEqual({ ground });
    expect(travel({ kind: "bats", over: 1 })).toEqual({ travel: 0.05 });
  });

  it("moves with any other image, and with the front one when none is named", () => {
    expect(travel({ over: 0 })).toEqual({ travel: 0.05 });
    expect(travel({ over: 2 })).toEqual({ travel: stack[2]?.travel });
    expect(travel({})).toEqual({ travel: stack[3]?.travel });
  });
});

describe("a movement of a rooted stack", () => {
  const move = (travel: number[]) => ({
    id: "m1",
    track: "camera",
    picture: "p2",
    move: "drift-left",
    travel,
  });
  it("keeps standing things on the ground (ST-8)", () => {
    expect(found(move([0.02, 0.27, 0.107, 0.226]))).toEqual([]);
    expect(found(move([0.02, 0.27, 0.107, 0.3]))).toEqual(["ST-8 clips.2"]);
  });
});

describe("a beat's ending", () => {
  const ends = (ending: object, durationMs = 6000) =>
    timelineIssues(beat([], { ending, durationMs }), lookup).map((item) => item.rule);

  it("is hold, loop or another beat, and nothing is written when it is left out", () => {
    expect(beat([])).not.toHaveProperty("ending");
    expect(ends({ kind: "hold" })).toEqual([]);
    expect(ends({ kind: "loop" })).toEqual([]);
    expect(ends({ kind: "go-to", beat: "next", in: { kind: "cut" } })).toEqual([]);
  });

  it("goes only to a timeline that is there (EN-1)", () => {
    expect(ends({ kind: "go-to", beat: "nowhere" })).toEqual(["EN-1"]);
    expect(ends({ kind: "go-to", beat: "tavern" })).toEqual(["EN-1"]);
  });

  const ring = (lengths: Record<string, [number, string?]>) =>
    endingRingIssues(
      Object.fromEntries(
        Object.entries(lengths).map(([id, [durationMs, next]]) => [
          id,
          timelineSchema.parse({
            type: "timeline",
            durationMs,
            clips: [],
            ...(next === undefined ? {} : { ending: { kind: "go-to", beat: next } }),
          }),
        ]),
      ),
    ).map(({ id, issue }) => `${issue.rule} ${id}`);

  it("does not spin with no time in it (EN-2)", () => {
    const quick = timelineIssues(
      timelineSchema.parse({
        type: "timeline",
        durationMs: 999,
        clips: [],
        ending: { kind: "loop" },
      }),
      lookup,
    );
    expect(quick.map((item) => item.rule)).toContain("EN-2");
    expect(ring({ a: [400, "b"], b: [500, "a"] })).toEqual(["EN-2 a"]);
    expect(ring({ in: [9000, "a"], a: [400, "b"], b: [500, "a"] })).toEqual(["EN-2 a"]);
    expect(ring({ a: [10, "a"] })).toEqual(["EN-2 a"]);
    expect(ring({ a: [500, "b"], b: [500, "a"] })).toEqual([]);
    expect(ring({ a: [10, "b"], b: [10] })).toEqual([]);
  });

  it("does not make two beats that lead to each other a cycle of assets", () => {
    expect(refsOf(beat([], { ending: { kind: "go-to", beat: "next" } }))).toEqual([
      "tavern",
      "road",
    ]);
  });
});

describe("a replaced painting's masks", () => {
  it("go to rejects as drafts, in this pack only and for that painting only", () => {
    const mask = (file: string, of: string) => ({
      type: "atomic",
      kind: "image",
      file,
      mask_of: of,
    });
    const pack = {
      assets: {
        light: { ...mask("light.png", "hall"), status: "final", rejects: ["older.png"] },
        water: mask("water.png", "lake"),
        empty: { type: "atomic", kind: "image", mask_of: "hall" },
      },
      overrides: { assets: { base: { op: "replace", value: mask("base.png", "hall") } } },
    };
    expect(rejectMasksOf(pack, "hall")).toEqual(["light", "base"]);
    expect(pack.assets.light).toEqual({
      type: "atomic",
      kind: "image",
      mask_of: "hall",
      status: "draft",
      rejects: ["older.png", "light.png"],
    });
    expect(pack.assets.water.file).toBe("water.png");
    expect(pack.assets.empty).not.toHaveProperty("status");
  });
});

describe("dynamic foe compositing schema (#1410)", () => {
  it("validates foeSlot defaults, bounds, shadow, and tint", () => {
    const parsed = foeSlotSchema.parse({});
    expect(parsed).toEqual({ anchor: { x: 0.5, y: 0.88 }, scale: 0.75 });
    expect(
      foeSlotSchema.safeParse({
        anchor: { x: 0.45, y: 0.9 },
        scale: 0.8,
        over: 1,
        shadow: { opacity: 0.6, width: 0.35, height: 0.09, blur: 0.4, offsetY: 0.02 },
        tint: { color: "#1c2838", strength: 0.4, brightness: 0.85, contrast: 1.1 },
      }).success,
    ).toBe(true);
    expect(foeSlotSchema.safeParse({ anchor: { x: 1.2, y: 0.5 } }).success).toBe(false);
    expect(foeSlotSchema.safeParse({ scale: 0 }).success).toBe(false);
    expect(foeSlotSchema.safeParse({ scale: 3.5 }).success).toBe(false);
    expect(foeSlotSchema.safeParse({ tint: { color: "blue" } }).success).toBe(false);
  });

  it("checks foeSlot.over against picture stack length (EF-3)", () => {
    const withSlot = (ref: string, over: number) =>
      timelineSchema.parse({
        type: "timeline",
        durationMs: 4000,
        clips: [
          {
            id: "p1",
            track: "picture",
            startMs: 0,
            durationMs: 4000,
            ref,
            foeSlot: { over },
          },
        ],
      });
    // Flat picture (`tavern`) rejects `foeSlot.over`
    expect(timelineIssues(withSlot("tavern", 0), lookup).map((i) => `${i.rule} ${i.code}`)).toEqual(
      ["EF-3 timeline-foe-slot"],
    );
    // 4-layer stack (`road`) accepts 0..3; 3-layer stack rejects 3; schema rejects 4
    expect(timelineIssues(withSlot("road", 1), lookup)).toEqual([]);
    expect(timelineIssues(withSlot("road", 3), lookup)).toEqual([]);
    const threeLookup = (id: string) =>
      id === "tri"
        ? sourceAssetSchema.parse({
            type: "atomic",
            kind: "image",
            file: "tri.webp",
            stack: rooted.slice(0, 3),
          })
        : lookup(id);
    expect(
      timelineIssues(withSlot("tri", 3), threeLookup).map((i) => `${i.rule} ${i.code}`),
    ).toEqual(["EF-3 timeline-foe-slot"]);
    expect(foeSlotSchema.safeParse({ over: 4 }).success).toBe(false);
  });

  it("allows procedural foeEffects on image assets only", () => {
    expect(
      foeEffectSchema.parse({
        kind: "glow",
        place: { x: 0.4, y: 0.15, width: 0.2, height: 0.1 },
        color: "#66ffcc",
      }),
    ).toMatchObject({ kind: "glow", strength: 1, speed: 1 });
    expect(
      sourceAtomicSchema.safeParse({
        type: "atomic",
        kind: "image",
        file: "wight.png",
        foeEffects: [{ kind: "aura", color: "#44aa88" }],
      }).success,
    ).toBe(true);
    expect(
      runtimeAtomicSchema.safeParse({
        type: "atomic",
        kind: "image",
        file: "wight.png",
        foeEffects: [{ kind: "smoke" }, { kind: "sparks", speed: 1.5 }],
      }).success,
    ).toBe(true);
    expect(
      sourceAtomicSchema.safeParse({
        type: "atomic",
        kind: "sfx",
        file: "hit.wav",
        foeEffects: [{ kind: "glow" }],
      }).success,
    ).toBe(false);
  });
});
