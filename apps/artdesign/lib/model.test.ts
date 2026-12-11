// Pure editor models: beat bindings and the fallback chain, the mood matrix, edit targets, the
// timeline, audio loudness and the stage library.
import type {
  SourceAsset,
  SourceBasePack,
  SourceCharacter,
  SourceStoryPack,
} from "@dark-tower/pack-core";
import { sourceBasePackSchema, sourceStoryPackSchema } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { formatLufs, integratedLufs, peaks } from "./audio.ts";
import {
  bindingIssues,
  emptyAuthoring,
  fallbackChain,
  parseAuthoring,
  type StoredBinding,
} from "./authoring.ts";
import {
  addMood,
  moodMatrix,
  moodsOf,
  removeMood,
  setMoodDelivery,
  setMoodSlot,
  setProfile,
} from "./character.ts";
import { editableEntry, storageOf, storedValueFor } from "./edit-target.ts";
import { basePackJson, storyPackJson } from "./fixtures.ts";
import { buildRows, type Row } from "./rows.ts";
import { stageLibraryOf } from "./stage.ts";
import { addStep, moveStep, removeStep, setStep, timelineOf } from "./timeline.ts";

const base = sourceBasePackSchema.parse(basePackJson()) as SourceBasePack;
const story = sourceStoryPackSchema.parse(storyPackJson()) as SourceStoryPack;
const storyRows = buildRows({ mode: "story", base, story });
const baseRows = buildRows({ mode: "base", base });
const rowOf = (rows: Row[], key: string): Row => {
  const row = rows.find((item) => item.key === key);
  if (!row) throw new Error(`no row ${key}`);
  return row;
};

const binding = (patch: Partial<StoredBinding> = {}): StoredBinding => ({
  id: "arrive-north",
  beat: "space.arrive",
  scope: { kingdom: "north" },
  refs: ["keep-bg"],
  ...patch,
});

describe("beat bindings", () => {
  it("accepts a binding scoped by the beat's modifiers", () => {
    expect(bindingIssues(binding({ guard: { first_visit: true, chapter: "c1" } }))).toEqual([]);
  });

  it("refuses venue, unknown modifiers and modifiers the beat does not take", () => {
    expect(bindingIssues(binding({ scope: { venue: "inn" } as never })).join(" ")).toMatch(/venue/);
    expect(bindingIssues(binding({ scope: { boss: "x" } as never })).join(" ")).toMatch(
      /not a binding modifier/,
    );
    // building.leave takes chapter but not first_visit.
    expect(
      bindingIssues(binding({ beat: "building.leave", guard: { first_visit: true } })).join(" "),
    ).toMatch(/cannot be scoped by "first_visit"/);
  });

  it("refuses guards in scope, an unknown beat, no refs and refs that are not assets", () => {
    expect(bindingIssues(binding({ scope: { chapter: "c1" } as never })).join(" ")).toMatch(
      /is a guard/,
    );
    expect(bindingIssues(binding({ beat: "nope.beat" })).join(" ")).toMatch(
      /not in the Beat Registry/,
    );
    expect(bindingIssues(binding({ refs: [] })).join(" ")).toMatch(/at least one asset/);
    expect(bindingIssues(binding({ refs: ["ghost"] }), new Set(["keep-bg"])).join(" ")).toMatch(
      /"ghost" is not an asset/,
    );
  });

  it("parses a sidecar and reports every problem with its path", () => {
    const ok = parseAuthoring({
      version: 1,
      bindings: [binding()],
      anchors: { a: { x: 0.5, y: 0.2 } },
    });
    expect(ok.ok).toBe(true);
    const bad = parseAuthoring({
      version: 1,
      anchors: { a: { x: 2, y: 0 } },
      bindings: [binding(), binding()],
      extra: true,
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.issues.join(" ")).toMatch(/anchors.a/);
      expect(bad.issues.join(" ")).toMatch(/used twice/);
      expect(bad.issues.join(" ")).toMatch(/extra: unknown field/);
    }
  });

  it("orders the fallback chain story first, most specific first, then base", () => {
    const layers = {
      story: [binding({ id: "s-global", scope: {} }), binding({ id: "s-north" })],
      base: [
        binding({ id: "b-space", scope: { space: "N-1" } }),
        binding({ id: "b-global", scope: {} }),
      ],
    };
    const chain = fallbackChain(layers, "space.arrive", { kingdom: "north", space: "N-1" });
    expect(chain.map((c) => `${c.layer}:${c.binding.id}`)).toEqual([
      "story:s-north",
      "story:s-global",
      "base:b-space",
      "base:b-global",
    ]);
    // A context the story binding does not match falls back to base.
    const south = fallbackChain(layers, "space.arrive", { kingdom: "south" });
    expect(south.map((c) => `${c.layer}:${c.binding.id}`)).toEqual([
      "story:s-global",
      "base:b-global",
    ]);
  });

  it("counts a beat's bindings in its row", () => {
    const rows = buildRows({
      mode: "story",
      base,
      story,
      bindings: {
        story: [binding()],
        base: [binding({ id: "b" }), binding({ id: "c", beat: "day.dawn", scope: {} })],
      },
    });
    const arrive = rowOf(rows, "beats:space.arrive");
    expect(arrive).toMatchObject({ variants: 2, origin: "story", status: "final", readOnly: true });
    expect(rowOf(rows, "beats:day.dawn")).toMatchObject({ variants: 1, origin: "base" });
    expect(rowOf(rows, "beats:battle.hit")).toMatchObject({ variants: 0, status: "missing" });
  });
});

describe("mood matrix", () => {
  const sage = base.characters.sage as SourceCharacter;

  it("marks own cells and cells that fall back to default", () => {
    const matrix = moodMatrix(sage);
    expect(matrix.map((row) => row[0]?.mood)).toEqual([null, "angry"]);
    const angry = matrix[1] ?? [];
    expect(angry.find((c) => c.column === "portrait")).toMatchObject({
      own: true,
      refs: ["sage-portrait"],
    });
    expect(angry.find((c) => c.column === "mouths")).toMatchObject({
      own: false,
      refs: ["sage-mouth"],
    });
    expect(angry.find((c) => c.column === "delivery")).toMatchObject({
      own: true,
      delivery: { pace: 1.2 },
    });
  });

  it("shows which cells a story changed and which it inherits", () => {
    const edited = setMoodSlot(sage, "angry", "mouths", ["sage-mouth", "sage-portrait"]);
    const matrix = moodMatrix(edited, sage);
    const angry = matrix[1] ?? [];
    expect(angry.find((c) => c.column === "mouths")?.layer).toBe("story");
    expect(angry.find((c) => c.column === "portrait")?.layer).toBe("inherited");
    const withSad = moodMatrix(addMood(edited, "sad"), sage);
    expect(withSad.find((row) => row[0]?.mood === "sad")?.[0]?.layer).toBe("story");
  });

  it("sets, clears and removes mood cells, delivery and profile fields", () => {
    let next = setMoodSlot(sage, "angry", "portrait", null);
    expect(next.presentation.moods.angry?.portrait).toBeUndefined();
    next = setMoodDelivery(next, "calm", { style: "soft", pace: 0.9 });
    expect(next.voice.moods.calm).toEqual({ style: "soft", pace: 0.9 });
    expect(moodsOf(next)).toContain("calm");
    next = setMoodDelivery(next, null, { style: "gravelly" });
    expect(next.voice.style).toBe("gravelly");
    next = removeMood(next, "calm");
    expect(moodsOf(next)).not.toContain("calm");
    next = setProfile(next, "age", "71");
    expect(next.profile.age).toBe(71);
    next = setProfile(next, "accent", "");
    expect(next.profile.accent).toBeUndefined();
    // The edited character still passes the schema.
    expect(
      sourceBasePackSchema.safeParse({ ...basePackJson(), characters: { sage: next } }).success,
    ).toBe(true);
    expect(sage.voice.moods.calm).toBeUndefined();
  });
});

describe("edit targets", () => {
  it("stores a base row's entry directly", () => {
    const row = rowOf(baseRows, "assets:hall-voice");
    expect(storageOf(row)).toEqual({ kind: "direct" });
    expect(storedValueFor(row, { a: 1 })).toEqual({ a: 1 });
  });

  it("keeps a replace override and an extend override's shape", () => {
    const replaced = rowOf(storyRows, "assets:hall-line");
    expect(storageOf(replaced).kind).toBe("replace");
    expect(editableEntry(replaced)).toMatchObject({ text: "Begone." });
    expect(storedValueFor(replaced, { x: 1 })).toEqual({ op: "replace", value: { x: 1 } });

    const extended = rowOf(storyRows, "characters:sage");
    expect(storageOf(extended)).toEqual({ kind: "extend", fields: { name: "Old Sage" } });
    const edited = { ...(extended.value as SourceCharacter), name: "Wise Sage" };
    // Untouched fields keep inheriting; touched ones are written.
    expect(storedValueFor(extended, edited)).toEqual({
      op: "extend",
      value: { name: "Wise Sage" },
    });
    const withVoice = storedValueFor(extended, edited, ["voice"]) as {
      value: Record<string, unknown>;
    };
    expect(Object.keys(withVoice.value).sort()).toEqual(["name", "voice"]);
  });

  it("edits only a story pool's own refs and refuses read-only and suppressed rows", () => {
    const pool = rowOf(storyRows, "assets:greetings");
    expect((pool.value as { refs: string[] }).refs).toEqual(["hall-scene", "hall-line", "keep-bg"]);
    expect((editableEntry(pool) as { refs: string[] }).refs).toEqual(["keep-bg"]);
    expect(() => storedValueFor(rowOf(storyRows, "assets:hall-voice"), {})).toThrow();
    expect(storageOf(rowOf(storyRows, "assets:gate-sfx")).kind).toBe("suppressed");
  });
});

describe("timeline", () => {
  const assets = Object.fromEntries(
    baseRows.filter((r) => r.section === "assets").map((r) => [r.id, r.value as SourceAsset]),
  );
  type Chain = Extract<SourceAsset, { type: "chain" }>;
  const chain: Chain = {
    type: "chain",
    steps: [
      { ref: "hall-scene", transition: "fade", durationMs: 1000 },
      { ref: "ghost", transition: "cut" },
    ],
    ambient: "hall-voice",
  };

  it("lays steps out on lanes with transitions and beds", () => {
    const { clips, totalMs } = timelineOf(chain, assets);
    expect(totalMs).toBe(3000);
    const lane = (name: string) => clips.filter((c) => c.lane === name).map((c) => c.label);
    expect(lane("transitions")).toEqual(["fade", "cut"]);
    expect(lane("voice")).toEqual(["hall-voice"]);
    expect(lane("visuals")).toEqual(["sage (angry)", "ghost (missing)"]);
    expect(lane("beds")).toEqual(["hall-voice · bed"]);
    expect(clips.find((c) => c.label === "ghost (missing)")).toMatchObject({
      missing: true,
      estimated: true,
      startMs: 1000,
    });
  });

  it("adds, moves, edits and removes steps", () => {
    let next = addStep(chain, "hall-line");
    expect(next.steps.map((s) => s.ref)).toEqual(["hall-scene", "ghost", "hall-line"]);
    next = moveStep(next, 2, -1);
    expect(next.steps.map((s) => s.ref)).toEqual(["hall-scene", "hall-line", "ghost"]);
    next = setStep(next, 0, { durationMs: undefined });
    expect(next.steps[0]).not.toHaveProperty("durationMs");
    next = removeStep(next, 2);
    expect(next.steps).toHaveLength(2);
    expect(() => removeStep({ ...chain, steps: [{ ref: "a", transition: "cut" }] }, 0)).toThrow();
  });
});

describe("audio", () => {
  const sine = (seconds: number, rate: number, amp: number) =>
    Float32Array.from(
      { length: Math.round(seconds * rate) },
      (_, i) => amp * Math.sin((2 * Math.PI * 997 * i) / rate),
    );

  it("measures a full-scale 997 Hz mono sine at about -3.01 LUFS", () => {
    const lufs = integratedLufs([sine(2, 48000, 1)], 48000);
    expect(lufs).toBeDefined();
    expect(lufs ?? 0).toBeCloseTo(-3.01, 1);
    expect(integratedLufs([sine(2, 44100, 0.5)], 44100) ?? 0).toBeCloseTo(-9.03, 1);
  });

  it("is unavailable for silence and audio shorter than one block, never 0", () => {
    expect(integratedLufs([new Float32Array(48000)], 48000)).toBeUndefined();
    expect(integratedLufs([sine(0.2, 48000, 1)], 48000)).toBeUndefined();
    expect(formatLufs(undefined)).toBe("unavailable");
    expect(formatLufs(-14.04)).toBe("-14.0 LUFS");
  });

  it("finds peaks per bucket", () => {
    expect(peaks([Float32Array.from([0, 0.5, -1, 0.25])], 2)).toEqual([0.5, 1]);
    expect(peaks([], 10)).toEqual([]);
  });
});

describe("stage library", () => {
  it("serves media from the pack that owns it and lays a draft over the pack", () => {
    const lib = stageLibraryOf(storyRows, "ruined-keep", {
      assets: { "keep-bg": { type: "atomic", kind: "image", file: "img/new.png" } },
    });
    expect(lib.resolveUrl?.("img/sage.png")).toBe("/api/media?pack=base&file=img%2Fsage.png");
    expect(lib.resolveUrl?.("img/keep.png")).toBe(
      "/api/media?pack=ruined-keep&file=img%2Fkeep.png",
    );
    expect(lib.resolveUrl?.("img/new.png")).toBe("/api/media?pack=ruined-keep&file=img%2Fnew.png");
    expect(lib.assets["keep-bg"]).toMatchObject({ file: "img/new.png" });
    // A suppressed asset plays nothing.
    expect(lib.assets["gate-sfx"]).toBeUndefined();
    expect(lib.characters?.sage).toBeDefined();
  });

  it("starts with no prompt history", () => {
    expect(emptyAuthoring().history).toEqual({});
  });
});
