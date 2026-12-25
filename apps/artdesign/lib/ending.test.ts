// What happens when a beat is over (#1327): what may be chosen, what is refused, and how it is shown.
import { timelineIssues } from "@dark-tower/pack-core";
import { expect, it } from "vitest";
import type { Assets, BeatTimeline } from "./beat-timeline.ts";
import type { BeatCard } from "./beats.ts";
import { endingProblems, goOn, nextBeats } from "./ending.ts";

const image = { type: "atomic", kind: "image", file: "img/a.webp" } as const;
const beat = (durationMs: number, ending?: BeatTimeline["ending"]): BeatTimeline => ({
  type: "timeline",
  durationMs,
  clips: [
    { id: "road", track: "picture", ref: "road", startMs: 0, durationMs },
    { id: "pan", track: "camera", picture: "road", move: "drift-right", strength: 1, fit: true },
    { id: "mist", track: "visual", kind: "mist", picture: "road", strength: 1, speed: 1 },
  ],
  ...(ending ? { ending } : {}),
});
const card = (id: string, title: string, refs: string[]): BeatCard => ({
  id,
  title,
  when: "",
  parts: [],
  variants: refs.map((ref) => ({ ref })),
});

it("lists every beat by its title, and says why one cannot be next", () => {
  const assets: Assets = { one: beat(5000), two: beat(5000), old: { type: "chain", steps: [] } };
  const list = nextBeats(
    [
      { title: "A", beats: [card("a", "Dawn", ["one", "two"])] },
      // The same timeline in a second place of the list is one beat to go to.
      { title: "B", beats: [card("b", "Dusk", ["old"]), card("c", "Dawn again", ["one"])] },
    ],
    assets,
    "two",
  );
  expect(list.map(({ ref, title, why }) => [ref, title, why !== undefined])).toEqual([
    ["one", "Dawn, 1 of 2", false],
    ["two", "Dawn, 2 of 2 (this beat)", false],
    ["old", "Dusk", true],
  ]);
});

it("refuses a next beat that is gone, and beats that go round in under a second", () => {
  const assets: Assets = { road: image, other: beat(400, { kind: "go-to", beat: "own" }) };
  const to = (id: string, ms = 5000) =>
    endingProblems(beat(ms, { kind: "go-to", beat: id }), assets, "own");
  expect(to("nowhere")[0]).toContain("is gone");
  expect(to("other")).toEqual([]);
  expect(to("other", 500)[0]).toContain("under a second");
  expect(endingProblems(beat(900, { kind: "loop" }), assets, "own")[0]).toContain("under a second");
  expect(endingProblems(beat(5000, { kind: "loop" }), assets, undefined)).toEqual([]);
  expect(endingProblems(beat(5000), assets, "own")).toEqual([]);
});

it("does not blame this beat for a ring it only leads to", () => {
  const assets: Assets = {
    road: image,
    a: beat(300, { kind: "go-to", beat: "b" }),
    b: beat(300, { kind: "go-to", beat: "a" }),
  };
  expect(endingProblems(beat(300, { kind: "go-to", beat: "a" }), assets, "own")).toEqual([]);
});

it("shows the next beat after this one, as a timeline that breaks no rule", () => {
  const all = goOn(beat(5000), beat(8000), { kind: "crossfade", durationMs: 1000 });
  expect(all.durationMs).toBe(8000);
  const by = (id: string) => all.clips.find((clip) => clip.id === id);
  // The last picture stays under the new one, and its movement ends when it did.
  expect(by("road")).toMatchObject({ startMs: 0, durationMs: 6000 });
  expect(by("pan")).toMatchObject({ startMs: 0, durationMs: 5000 });
  expect(by("next road")).toMatchObject({
    startMs: 5000,
    in: { kind: "crossfade", durationMs: 1000 },
  });
  expect(by("next pan")).toMatchObject({ picture: "next road", fit: true });
  expect(by("next mist")).toMatchObject({ picture: "next road" });
  const rules = timelineIssues(all, (id) => (id === "road" ? image : undefined));
  // Only the preview's own length differs: the next beat goes on after it.
  expect(rules.filter(({ rule }) => !rule.startsWith("TL-")).map(({ rule }) => rule)).toEqual([]);
});

it("cuts to the next beat, and leaves the picture when the next has none", () => {
  const cut = goOn(beat(5000), beat(8000), undefined);
  expect(cut.clips.find(({ id }) => id === "road")).toMatchObject({ durationMs: 5000 });
  expect(cut.clips.find(({ id }) => id === "next road")).not.toHaveProperty("in");
  const none = goOn(beat(5000), { type: "timeline", durationMs: 4000, clips: [] }, undefined);
  expect(none.clips.find(({ id }) => id === "road")).toMatchObject({ durationMs: 8000 });
});
