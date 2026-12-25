import { describe, expect, it } from "vitest";
import {
  beganFrom,
  begin,
  type Draft,
  goesOnAs,
  isDirty,
  keptOf,
  nowOf,
  push,
  redo,
  saved,
  undo,
  usedPieces,
} from "./beat-copy.ts";
import type { BeatTimeline } from "./beat-timeline.ts";

const beat = (durationMs: number): BeatTimeline => ({
  type: "timeline",
  durationMs,
  clips: [{ id: "a", track: "picture", ref: "road", startMs: 0, durationMs }],
});
const draft = (ms: number): Draft => ({ timeline: beat(ms), pieces: {} });

describe("the undo steps of a beat", () => {
  it("undoes back to the older beat, and does every step again", () => {
    let now = begin(undefined);
    expect(nowOf(now)).toBeNull();
    now = push(push(now, draft(1), undefined, 0), draft(2), undefined, 0);
    expect(isDirty(now)).toBe(true);
    now = undo(undo(now));
    expect(nowOf(now)).toBeNull();
    expect(isDirty(now)).toBe(false);
    expect(undo(now)).toBe(now);
    now = redo(redo(now));
    expect(nowOf(now)).toEqual(draft(2));
    expect(redo(now)).toBe(now);
  });

  it("makes one step of a held key, and new steps after a pause, a save or an undo", () => {
    const at = begin(beat(1));
    const held = push(push(at, draft(2), "move a", 0), draft(3), "move a", 500);
    expect(held.entries).toHaveLength(2);
    expect(push(held, draft(4), "move a", 5000).entries).toHaveLength(3);
    expect(push(held, draft(4), "move b", 600).entries).toHaveLength(3);
    const stored = push(saved(held, nowOf(held)), draft(4), "move a", 600);
    expect(nowOf(undo(stored))).toEqual(draft(3));
    expect(isDirty(undo(stored))).toBe(false);
  });

  it("is still unsaved when the saved step was undone and written over", () => {
    const edited = push(begin(beat(1)), draft(2), undefined, 0);
    const at = saved(edited, nowOf(edited));
    const other = push(undo(at), draft(3), undefined, 0);
    expect(isDirty(other)).toBe(true);
    expect(isDirty(undo(other))).toBe(true);
  });

  it("marks the step that was sent, even when the author undid it while it was being saved", () => {
    const edited = push(begin(undefined), draft(2), undefined, 0);
    const now = saved(undo(edited), nowOf(edited));
    expect(nowOf(now)).toBeNull();
    expect(isDirty(now)).toBe(true);
    expect(isDirty(redo(now))).toBe(false);
  });

  it("goes on to its own copy in every step, once a shared beat was saved as one", () => {
    const to = (ms: number, beat: string): Draft => ({
      timeline: { ...draft(ms).timeline, ending: { kind: "go-to", beat } },
      pieces: {},
    });
    const edited = push(begin(to(1, "old").timeline), to(2, "old"), undefined, 0);
    const now = goesOnAs(saved(edited, nowOf(edited)), "old", "copy");
    expect(nowOf(now)).toEqual(to(2, "copy"));
    expect(isDirty(now)).toBe(false);
    expect(nowOf(undo(now))).toEqual(to(1, "copy"));
    const other = push(begin(undefined), to(2, "next"), undefined, 0);
    expect(goesOnAs(other, "old", "copy").entries).toEqual(other.entries);
  });

  it("adds no step for a change that changes nothing", () => {
    const at = begin(beat(1));
    expect(push(at, draft(1), undefined, 0)).toBe(at);
  });

  it("keeps the newest steps of a very long session", () => {
    let now = begin(undefined);
    for (let i = 1; i <= 250; i++) now = push(now, draft(i), undefined, 0);
    expect(now.entries).toHaveLength(200);
    expect(nowOf(now)).toEqual(draft(250));
    expect(isDirty(now)).toBe(true);
  });
});

describe("what a copy began from", () => {
  const entryOf = (id: string) => ({ id });

  it("is every piece an older beat was read from, and only the timeline of a new one", () => {
    const reads = ["opening", "say", "vo-1"];
    expect(
      Object.keys(
        beganFrom({ ref: "opening" }, ["opening"], { stored: "older", reads }, entryOf).values,
      ),
    ).toEqual(reads);
    expect(
      beganFrom({ ref: "beat.x", pool: "all" }, ["all"], { stored: "timeline", reads }, entryOf),
    ).toEqual({ refs: ["all"], values: { "beat.x": { id: "beat.x" }, all: { id: "all" } } });
  });

  it("notes a piece that is not there", () => {
    expect(
      beganFrom({ ref: "x" }, ["x"], { stored: "older", reads: ["x"] }, () => undefined).values,
    ).toEqual({ x: null });
  });
});

it("writes only the new pieces the beat still plays", () => {
  const image = { type: "atomic", kind: "image" } as const;
  expect(usedPieces({ timeline: beat(1), pieces: { road: image, gone: image } })).toEqual({
    road: image,
  });
});

it("reads back only a copy it could have written", () => {
  const kept = { draft: draft(1), began: { refs: ["x"], values: {} }, first: "x" };
  expect(keptOf(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
  expect(keptOf({ ...kept, draft: null })).toBeTruthy();
  for (const bad of [
    null,
    {},
    { ...kept, began: undefined },
    { ...kept, first: 1 },
    { ...kept, draft: { timeline: { type: "chain" }, pieces: {} } },
  ])
    expect(keptOf(bad)).toBeUndefined();
});
