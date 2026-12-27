// Looking at any foe in any room (#1435) never changes the beat.
import { describe, expect, it } from "vitest";
import type { Assets, BeatTimeline } from "./beat-timeline.ts";
import {
  foeChoices,
  previewTimeline,
  roomChoices,
  STAND_IN_FOE,
  withStandIns,
} from "./foe-preview.ts";

const image = { type: "atomic", kind: "image", file: "a.webp" } as const;
const assets: Assets = {
  "foe.wight": image,
  "bd.tomb-hall": image,
  "bd.towering-oak": image,
  shade: { ...image, foeEffects: [{ kind: "aura", strength: 1, speed: 1 }] },
};
const pictures = Object.keys(assets).map((id) => ({ id, name: id }));
const names = (groups: ReturnType<typeof roomChoices>) =>
  Object.fromEntries(groups.map(({ label, choices }) => [label, choices.map(({ name }) => name)]));

describe("what can be looked at", () => {
  it("lists rooms by place, with a named stand-in where the pack has none", () => {
    expect(names(roomChoices(pictures, assets))).toEqual({
      Tomb: ["bd.tomb-hall"],
      Cave: ["Plain Cave (stand-in)"],
      Tower: ["Plain Tower (stand-in)"],
      "Other pictures": ["bd.towering-oak"],
    });
  });
  it("lists the pack's foes before other pictures", () => {
    expect(names(foeChoices(pictures, assets))).toEqual({
      "Stand-in": ["Plain shape"],
      Foes: ["foe.wight", "shade"],
      "Other pictures": ["bd.tomb-hall", "bd.towering-oak"],
    });
  });
  it("serves the stand-ins without a file, and the pack's own as before", () => {
    const library = withStandIns({
      assets: {},
      characters: {},
      resolveUrl: (file) => `/media/${file}`,
    });
    const ids = roomChoices([], {}).flatMap(({ choices }) => choices.map(({ id }) => id));
    expect(ids).toHaveLength(3);
    for (const id of [STAND_IN_FOE, ...ids]) {
      const asset = library.assets[id];
      if (asset?.type !== "atomic" || !asset.file) throw new Error(`no ${id}`);
      expect(library.resolveUrl?.(asset.file)).toMatch(/^data:image\/svg/);
    }
    expect(library.resolveUrl?.("a.webp")).toBe("/media/a.webp");
  });
});

it("plays another room, without what belongs to the painting, and leaves the beat alone", () => {
  const slot = { anchor: { x: 0.4, y: 0.9 }, scale: 0.6 };
  const beat: BeatTimeline = {
    type: "timeline",
    durationMs: 9000,
    clips: [
      { id: "p", track: "picture", ref: "own", startMs: 0, durationMs: 5000, foeSlot: slot },
      { id: "q", track: "picture", ref: "next", startMs: 5000, durationMs: 4000 },
      {
        id: "m",
        track: "camera",
        picture: "p",
        move: "rise",
        strength: 1,
        fit: true,
        travel: [0, 0.1, 0.2],
      },
      { id: "fog", track: "visual", picture: "p", kind: "mist", strength: 1, speed: 1 },
      { id: "far", track: "visual", picture: "q", kind: "mist", strength: 1, speed: 1 },
    ],
  };
  const before = structuredClone(beat);
  const seen = previewTimeline(beat, { clip: "p", room: "cave" });
  expect(seen.clips.map(({ id }) => id)).toEqual(["p", "q", "m", "far"]);
  expect(seen.clips[0]).toEqual({ ...beat.clips[0], ref: "cave" });
  expect(seen.clips[2]).not.toHaveProperty("travel");
  // Held still for the handles: only its movement goes.
  const still = previewTimeline(beat, { clip: "p", still: true });
  expect(still.clips.map(({ id }) => id)).toEqual(["p", "q", "fog", "far"]);
  expect(previewTimeline(beat, { clip: "p" })).toBe(beat);
  expect(beat).toEqual(before);
});
