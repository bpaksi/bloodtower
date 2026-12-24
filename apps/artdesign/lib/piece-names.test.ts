import { expect, it } from "vitest";
import type { BeatTimeline } from "./beat-timeline.ts";
import { firstWords, namerOf } from "./piece-names.ts";

const timeline: BeatTimeline = {
  type: "timeline",
  durationMs: 5000,
  clips: [
    { id: "p", track: "picture", ref: "bd.road", startMs: 0, durationMs: 5000 },
    {
      id: "m",
      track: "camera",
      picture: "p",
      move: "push-in",
      fit: true,
      startMs: 0,
      durationMs: 5000,
    },
    { id: "l", track: "dialogue", caption: "cap", startMs: 0, durationMs: 2000 },
    { id: "f", track: "mouth", follows: "l", character: "sage" },
    { id: "n", track: "ambience", ref: "beat.x.ambience-1", startMs: 0, durationMs: 5000 },
  ],
} as BeatTimeline;

it("calls every piece by its own words, never by an id", () => {
  const namer = namerOf({
    wall: [],
    rows: [],
    assets: { cap: { type: "atomic", kind: "caption", text: "“Hear me now, all of you.”" } },
    pieces: { "beat.x.ambience-1": { type: "atomic", kind: "ambient" } },
  });
  expect(timeline.clips.map((clip) => namer.clip(clip, timeline))).toEqual([
    "Road",
    "Push in",
    "Hear me now,…",
    "Sage",
    "New ambience",
  ]);
  expect(namer.character("narrator")).toBe("Loremaster");
});

it("keeps a short line whole", () => {
  expect(firstWords("“Wait here.”")).toBe("Wait here.");
});
