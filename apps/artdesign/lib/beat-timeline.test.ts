import { readFileSync } from "node:fs";
import type { SourceAsset } from "@dark-tower/pack-core";
import {
  castTimeline,
  frameAt,
  planAsset,
  resolveSpeaker,
  stepDwellMs,
  towerClipsBetween,
} from "@dark-tower/stage-player";
import { describe, expect, it } from "vitest";
import {
  type Assets,
  type BeatReading,
  type BeatTimeline,
  readBeat,
  rowsOfBeat,
  spanOf,
  stateOfClip,
} from "./beat-timeline.ts";

const image = (file?: string): SourceAsset => ({
  type: "atomic",
  kind: "image",
  ...(file ? { file } : {}),
});
const sound = (kind: "voice" | "sfx" | "ambient" | "music", file = `${kind}.m4a`): SourceAsset => ({
  type: "atomic",
  kind,
  file,
});
const caption = (text: string): SourceAsset => ({ type: "atomic", kind: "caption", text });

const assets: Assets = {
  road: image("road.webp"),
  keep: image("keep.webp"),
  blank: image(),
  wind: sound("ambient"),
  cello: sound("music"),
  hush: sound("ambient"),
  crow: sound("sfx"),
  "vo-1": sound("voice"),
  "vo-1.caption": caption("Hear the herald."),
  "vo-2": { type: "atomic", kind: "voice" },
  "vo-2.caption": caption("x".repeat(100)),
  words: caption("Wait."),
  cue: { type: "atomic", kind: "tower_cue", cue: "flash" },
  face: { type: "atomic", kind: "portrait", file: "face.png" },
  say: {
    type: "composite",
    layers: { speaker: { character: "tomas", mood: "sad" }, voice: "vo-1" },
  },
  shout: {
    type: "composite",
    layers: { backdrop: "keep", voice: "vo-1", sfx: "crow", tower_cue: "cue" },
  },
  mute: { type: "composite", layers: { backdrop: "keep", speaker: { character: "tomas" } } },
  opening: {
    type: "chain",
    ambient: "wind",
    steps: [
      { ref: "road", transition: "fade" },
      { ref: "say", transition: "wait" },
      { ref: "keep", transition: "crossfade", durationMs: 3000 },
    ],
  },
  two: { type: "pool", refs: ["road", "keep"], mode: "random", replace: false },
  one: { type: "pool", refs: ["road"], mode: "random", replace: false },
  none: { type: "pool", refs: [], mode: "random", replace: false },
  drawn: { type: "chain", steps: [{ ref: "two", transition: "cut" }] },
  loop: { type: "chain", steps: [{ ref: "loop", transition: "cut" }] },
};
const MS: Record<string, number> = { "vo-1": 6700, crow: 9000 };
const read = (
  ref: string | undefined,
  over: Partial<Parameters<typeof readBeat>[2]> = {},
): BeatReading =>
  readBeat(ref, assets, { lengths: (id) => MS[id], portrayed: (who) => who === "tomas", ...over });

describe("an older beat as a timeline", () => {
  it("lays a chain out by its real recordings", () => {
    const { timeline, stored, stuck } = read("opening");
    expect(stored).toBe("older");
    expect(stuck).toEqual([]);
    expect(timeline).toEqual({
      type: "timeline",
      durationMs: 12_200,
      clips: [
        {
          id: "picture-1",
          track: "picture",
          ref: "road",
          startMs: 0,
          durationMs: 9200,
          in: { kind: "through-black", durationMs: 400 },
        },
        {
          id: "ambience-1",
          track: "ambience",
          ref: "wind",
          startMs: 0,
          durationMs: 12_200,
          fadeInMs: 600,
        },
        { id: "line-1", track: "dialogue", voice: "vo-1", startMs: 2500, durationMs: 6700 },
        { id: "mouth-1", track: "mouth", follows: "line-1", character: "tomas", mood: "sad" },
        {
          id: "picture-2",
          track: "picture",
          ref: "keep",
          startMs: 9200,
          durationMs: 3000,
          in: { kind: "crossfade", durationMs: 400 },
        },
      ],
    });
  });

  it("plays a composite's layers together and lets its sound finish", () => {
    const { timeline } = read("shout");
    expect(timeline.durationMs).toBe(9000);
    expect(rowsOfBeat(timeline, assets).map((row) => row.label)).toEqual([
      "Picture",
      "Dialogue",
      "Sound effects",
      "Tower",
    ]);
  });

  it("shows one row for one sound, and none for nothing", () => {
    expect(rowsOfBeat(read("crow").timeline, assets)).toHaveLength(1);
    expect(read("none").stored).toBe("empty");
    expect(rowsOfBeat(read(undefined).timeline, assets)).toEqual([]);
    const bed = read("wind").timeline;
    expect(bed.durationMs).toBeGreaterThan(0);
    expect(bed.clips).toHaveLength(1);
  });

  it("keeps a line with no recording, at its reading time, and says the length is a guess", () => {
    const { timeline, guessed } = read("vo-2");
    expect(timeline.clips).toMatchObject([{ id: "line-1", voice: "vo-2", durationMs: 4500 }]);
    expect(guessed).toEqual(new Set(["line-1"]));
  });

  it("asks for a length it does not have, and stops at a recording it cannot read", () => {
    expect(read("say", { lengths: () => undefined }).unmeasured).toEqual(["vo-1"]);
    expect(read("say", { lengths: () => null }).stuck).toHaveLength(1);
  });

  it("says why a beat cannot be a timeline, and still lays it out", () => {
    for (const ref of ["mute", "face", "drawn", "loop", "gone"])
      expect(read(ref).stuck, ref).toHaveLength(1);
    expect(read("mute").timeline.clips).toHaveLength(1);
    expect(read("drawn").timeline.clips).toHaveLength(1);
    expect(read("one").stuck).toEqual([]);
  });

  it("lists every asset it read", () => {
    expect(read("opening").reads.sort()).toEqual([
      "keep",
      "opening",
      "road",
      "say",
      "vo-1",
      "wind",
    ]);
  });

  it("changes nothing it reads", () => {
    const before = structuredClone(assets);
    for (const ref of Object.keys(assets)) read(ref);
    expect(assets).toEqual(before);
  });
});

describe("a stored timeline", () => {
  const timeline: BeatTimeline = {
    type: "timeline" as const,
    durationMs: 5000,
    clips: [
      { id: "p", track: "picture", ref: "blank", startMs: 1000, durationMs: 4000 },
      {
        id: "m",
        track: "camera",
        picture: "p",
        fit: true,
        move: "rise",
        strength: 1,
      },
      { id: "l", track: "dialogue", voice: "vo-2", startMs: 1500, durationMs: 2000 },
      { id: "t", track: "mouth", follows: "l", character: "tomas" },
    ],
  };

  it("is read as it is, with its guesses", () => {
    const found = readBeat(
      "t",
      { ...assets, t: timeline as unknown as SourceAsset },
      {
        lengths: () => undefined,
        portrayed: () => true,
      },
    );
    expect(found.timeline).toEqual(timeline);
    expect(found.guessed).toEqual(new Set(["l"]));
    expect(found.reads).toEqual(["t", "blank", "vo-2"]);
  });

  it("gives a movement its picture's time and a mouth its line's", () => {
    const [, move, , mouth] = timeline.clips;
    if (!move || !mouth) throw new Error("clips");
    expect(spanOf(move, timeline)).toEqual({ start: 1000, end: 5000 });
    expect(spanOf(mouth, timeline)).toEqual({ start: 1500, end: 3500 });
  });

  it("takes a clip's state from what it plays", () => {
    const state = (id: string) => (id === "blank" ? ("missing" as const) : ("draft" as const));
    expect(timeline.clips.map((clip) => stateOfClip(clip, timeline, state))).toEqual([
      "missing",
      null,
      "draft",
      "draft",
    ]);
  });
});

describe("the fixture packs' beats", () => {
  const pack = (name: string) =>
    JSON.parse(
      readFileSync(new URL(`../../../packs/fixture/${name}/pack.json`, import.meta.url), "utf8"),
    );
  const [base, story] = [pack("base"), pack("story")];
  const all = { ...base.assets, ...story.assets } as Assets;
  const refs: string[] = [...story.beats, ...base.beats].flatMap((beat) => beat.pool.refs);

  it("play on the timeline what they play today, step by step", () => {
    expect(refs.length).toBeGreaterThan(20);
    const library = {
      assets: all as never,
      characters: { ...base.characters, ...story.characters },
    };
    for (const ref of refs) {
      if (all[ref]?.type === "pool") continue;
      const { timeline, stuck } = readBeat(ref, all, {
        lengths: () => 5000,
        portrayed: (who, mood) =>
          resolveSpeaker(library, { character: who, mood }).speaker !== undefined,
      });
      expect(stuck, ref).toEqual([]);
      const { steps, issues } = planAsset(library, ref);
      expect(issues, ref).toEqual([]);
      const cast = castTimeline(timeline, library);
      expect(cast.issues, ref).toEqual([]);
      let at = 0;
      for (const step of steps) {
        const dwell = stepDwellMs(step);
        const ms = dwell === "voice" ? 5000 : dwell;
        const where = `${ref} at ${at}`;
        // Once its transition is over.
        const frame = frameAt(timeline, at + Math.min(ms - 1, 450));
        const picture = frame.pictures.at(-1);
        if (step.backdrop)
          expect(cast.pictures.get(picture?.clip.id ?? "")?.id, where).toBe(step.backdrop.id);
        const sounds = frame.sounds.map(({ clip }) => cast.sounds.get(clip.id)?.id);
        for (const media of [step.ambient, step.music, step.sfx])
          if (media) expect(sounds, where).toContain(media.id);
        const line = cast.lines.get(frame.line?.id ?? "");
        expect(line?.voice?.id, where).toBe(step.voice?.id);
        if (step.caption) expect(line?.caption, where).toBe(step.caption);
        if (step.speaker) expect(frame.mouth?.clip.character, where).toBe(step.speaker.character);
        if (step.towerCue) {
          const cues = towerClipsBetween(timeline, at - 1, at).map(({ id }) => cast.cues.get(id));
          expect(cues, where).toContain(step.towerCue.cue);
        }
        at += ms;
      }
      expect(timeline.durationMs, ref).toBeGreaterThanOrEqual(at);
    }
  });
});
