// Whatever an author does on the desk, the beat stays one that the pack's own rules accept.
import { readFileSync } from "node:fs";
import { type SourceAsset, timelineIssues, timelineSchema } from "@dark-tower/pack-core";
import { expect, it } from "vitest";
import { type BeatTimeline, MOVES, readBeat, TRANSITIONS } from "./beat-timeline.ts";
import {
  addClip,
  type EditResult,
  moveClip,
  removeClip,
  setAsset,
  setFade,
  setMouth,
  setMovement,
  setTransition,
  setVoice,
  splitClip,
} from "./timeline-edit.ts";

const atomic = (kind: string) => ({ type: "atomic", kind, file: `${kind}.x` }) as SourceAsset;
const assets: Record<string, SourceAsset> = {
  road: atomic("image"),
  keep: atomic("image"),
  wind: atomic("ambient"),
  cello: atomic("music"),
  crow: atomic("sfx"),
  voice: atomic("voice"),
  "voice.caption": { type: "atomic", kind: "caption", text: "Hear the herald." },
  say: { type: "composite", layers: { speaker: { character: "tomas" }, voice: "voice" } },
  opening: {
    type: "chain",
    ambient: "wind",
    steps: [
      { ref: "road", transition: "crossfade" },
      { ref: "say", transition: "wait" },
      { ref: "keep", transition: "crossfade", durationMs: 3000 },
    ],
  },
};

/** The same numbers on every run. */
const dice = (seed: number) => {
  let state = seed;
  return (most: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * most);
  };
};

function step(now: BeatTimeline, roll: (most: number) => number): EditResult {
  const pick = <T>(list: readonly T[]): T => list[roll(list.length)] as T;
  const id = now.clips.length > 0 ? pick(now.clips).id : "none";
  const at = roll(now.durationMs + 1);
  switch (roll(14)) {
    case 0:
    case 1:
    case 2:
      return moveClip(now, id, pick(["move", "start", "end"]), roll(40_000) - 2000, {
        playhead: at,
        zoom: 1,
      });
    case 3:
      return splitClip(now, id, at);
    case 4:
      return removeClip(now, id, "It");
    case 5:
      return addClip(now, { track: "picture", ref: "road" }, at);
    case 6:
      return addClip(now, { track: "camera", move: pick(MOVES) }, at);
    case 7: {
      const track = pick(["ambience", "music", "effects"] as const);
      const ref = { ambience: "wind", music: "cello", effects: "crow" }[track];
      return addClip(now, { track, ref }, at, { newRow: track !== "music" && roll(3) === 0 });
    }
    case 8:
      return addClip(now, { track: "dialogue", voice: "voice", lengthMs: 500 + roll(6000) }, at);
    case 9:
      return setTransition(now, id, pick(TRANSITIONS), roll(6000));
    case 10:
      return setMovement(now, id, { fit: roll(2) === 0, strength: 0.5 });
    case 11:
      return setFade(now, id, pick(["fadeInMs", "fadeOutMs"]), roll(9000));
    case 12:
      return roll(2) === 0
        ? setMouth(now, id, { character: "tomas" })
        : setVoice(now, id, roll(2) === 0 ? "voice" : undefined, 4000);
    default: {
      const clip = now.clips.find((item) => item.id === id);
      return clip && "ref" in clip ? setAsset(now, id, clip.ref, 7000) : { refused: "" };
    }
  }
}

it("keeps every rule through 20,000 edits", () => {
  const start = readBeat("opening", assets, { lengths: () => 3210, portrayed: () => true });
  for (let seed = 1; seed <= 200; seed++) {
    const roll = dice(seed);
    let now = start.timeline;
    for (let i = 0; i < 100; i++) {
      const next = step(now, roll);
      if ("refused" in next) continue;
      const problems = next.timeline.clips.length
        ? [
            ...timelineIssues(next.timeline, (id) => assets[id]).map((issue) => issue.message),
            ...(timelineSchema.safeParse(next.timeline).error?.issues ?? []),
          ]
        : [];
      if (problems.length > 0)
        expect({
          seed,
          i,
          problems,
          clips: next.timeline.clips.map((c) => JSON.stringify(c)),
          before: now.clips.map((c) => JSON.stringify(c)),
        }).toBe("a beat with no problem");
      now = next.timeline;
    }
  }
});

it("opens every beat of the fixture packs as one the rules accept", () => {
  const read = (name: string) =>
    JSON.parse(
      readFileSync(new URL(`../../../packs/fixture/${name}/pack.json`, import.meta.url), "utf8"),
    );
  const [base, story] = [read("base"), read("story")];
  const all: Record<string, SourceAsset> = { ...base.assets, ...story.assets };
  const refs = [...base.beats, ...story.beats].flatMap((bound) => bound.pool.refs as string[]);
  const plays = refs.flatMap((ref) => {
    const asset = all[ref];
    return asset?.type === "pool" ? asset.refs : [ref];
  });
  expect(plays.length).toBeGreaterThan(20);
  for (const ref of plays) {
    const { timeline, stuck } = readBeat(ref, all, { lengths: () => 2345, portrayed: () => true });
    expect({
      ref,
      stuck,
      issues: timelineIssues(timeline, (id) => all[id]),
      shape: timelineSchema.safeParse(timeline).success,
    }).toEqual({ ref, stuck: [], issues: [], shape: true });
  }
});
