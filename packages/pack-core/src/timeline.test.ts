import { describe, expect, it } from "vitest";
import {
  clipWindow,
  nestedTimelineIssues,
  refsOf,
  type SourceAsset,
  sourceAssetSchema,
  speakersOf,
  spokenLines,
  type Timeline,
  timelineIssues,
  timelineSchema,
} from "./index.ts";

const layers = [
  { name: "Sky", file: "s.png", travel: 0.02 },
  { name: "Hills", file: "h.png", travel: 0.1, drift: 0.02 },
  { name: "Trees", file: "t.png", travel: 0.35 },
];
const assets: Record<string, SourceAsset> = Object.fromEntries(
  Object.entries({
    hall: { type: "atomic", kind: "image", file: "hall.png", stack: layers },
    keep: { type: "atomic", kind: "image", file: "keep.png" },
    sage: { type: "atomic", kind: "portrait", file: "sage.png" },
    line: { type: "atomic", kind: "caption", text: "Sit." },
    voice: { type: "atomic", kind: "voice", file: "v.ogg" },
    wind: { type: "atomic", kind: "ambient", file: "w.ogg" },
    song: { type: "atomic", kind: "music", file: "m.ogg" },
    door: { type: "atomic", kind: "sfx", file: "d.ogg" },
    drum: { type: "atomic", kind: "tower_cue", cue: "drum" },
    pictures: { type: "pool", refs: ["hall", "keep"] },
    mixed: { type: "pool", refs: ["hall", "voice"] },
    scene: { type: "composite", layers: { backdrop: "hall" } },
    beat: { type: "timeline", durationMs: 1000, clips: [] },
    beats: { type: "pool", refs: ["beat"] },
  }).map(([id, asset]) => [id, sourceAssetSchema.parse(asset)]),
);
const lookup = (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined);

const picture = (id: string, startMs: number, durationMs: number, more: object = {}) => ({
  id,
  track: "picture",
  ref: "hall",
  startMs,
  durationMs,
  ...more,
});
const fade = (durationMs: number) => ({ in: { kind: "crossfade", durationMs } });
const line = { id: "l1", track: "dialogue", startMs: 1000, durationMs: 2000, voice: "voice" };
const sound = (id: string, track: string, ref: string, startMs = 0, more: object = {}) => ({
  id,
  track,
  ref,
  startMs,
  durationMs: 2000,
  ...more,
});
const move = (more: object = {}) => ({
  id: "m1",
  track: "camera",
  picture: "p1",
  move: "push-in",
  ...more,
});
const timeline = (clips: object[], durationMs = 10_000): Timeline =>
  timelineSchema.parse({ type: "timeline", durationMs, clips });
/** The problems, as `rule code clip`. */
const problems = (clips: object[], durationMs?: number) =>
  timelineIssues(timeline(clips, durationMs), lookup).map(
    (issue) => `${issue.rule} ${issue.code} ${issue.clip ?? "-"}`,
  );
const p1 = picture("p1", 0, 5000);

describe("the timeline schema", () => {
  it("takes a full beat and fills only the strength", () => {
    const parsed = timeline([p1, move(), line]);
    expect(parsed.clips[0]).toEqual(p1);
    expect(parsed.clips[1]).toEqual({ ...move(), strength: 1 });
  });

  it.each([
    ["a cut with a length", picture("p1", 0, 10, { in: { kind: "cut", durationMs: 5 } })],
    ["a crossfade with no length", picture("p1", 0, 10, { in: { kind: "crossfade" } })],
    ["an unknown track", { ...p1, track: "video" }],
    ["a part of a millisecond", picture("p1", 0.5, 10)],
    ["a clip of no length", picture("p1", 0, 0)],
    ["a negative start", picture("p1", -1, 10)],
    ["a strength past the full move", move({ strength: 1.1 })],
    ["an unknown field", { ...p1, loop: true }],
  ])("refuses %s", (_name, clip) => {
    expect(
      timelineSchema.safeParse({ type: "timeline", durationMs: 10, clips: [clip] }).success,
    ).toBe(false);
  });
});

describe("timelineIssues", () => {
  it("passes a full beat with every track", () => {
    expect(
      problems([
        p1,
        picture("p2", 4600, 5400, { ref: "pictures", ...fade(400) }),
        move({ fit: true, travel: [0.02, 0.25, 0.35] }),
        { ...line, caption: "line" },
        { id: "mouth", track: "mouth", follows: "l1", character: "sage", mood: "sad" },
        sound("a1", "ambience", "wind"),
        sound("a2", "ambience", "wind", 1000, { row: 1, fadeInMs: 500, fadeOutMs: 1500 }),
        sound("s1", "music", "song"),
        sound("s2", "music", "song", 2000),
        sound("e1", "effects", "door"),
        sound("t1", "tower", "drum"),
      ]),
    ).toEqual([]);
  });

  it("lets six tracks stand alone, but not a movement or a mouth", () => {
    for (const clip of [
      p1,
      line,
      sound("x", "ambience", "wind"),
      sound("x", "music", "song"),
      sound("x", "effects", "door"),
      sound("x", "tower", "drum"),
    ]) {
      expect(problems([clip])).toEqual([]);
    }
    expect(problems([move()])).toEqual(["TL-7 timeline-movement m1"]);
    expect(problems([{ id: "x", track: "mouth", follows: "l1", character: "sage" }])).toEqual([
      "TL-6 timeline-mouth x",
    ]);
  });

  it.each<[string, object[], string[]]>([
    ["TL-1 an empty timeline", [], ["TL-1 timeline-clips -"]],
    ["TL-1 an id used twice", [p1, { ...line, id: "p1" }], ["TL-1 timeline-clips p1"]],
    ["TL-2 a sound on the picture track", [{ ...p1, ref: "voice" }], ["TL-2 timeline-track p1"]],
    ["TL-2 a pool with a wrong kind", [{ ...p1, ref: "mixed" }], ["TL-2 timeline-track p1"]],
    ["TL-2 a composite as a picture", [{ ...p1, ref: "scene" }], ["TL-2 timeline-track p1"]],
    ["TL-2 a voice as a caption", [{ ...line, caption: "voice" }], ["TL-2 timeline-track l1"]],
    [
      "TL-2 music on the ambience track",
      [sound("x", "ambience", "song")],
      ["TL-2 timeline-track x"],
    ],
    [
      "TL-3 pictures that overlap past the transition",
      [p1, picture("p2", 4000, 5000, fade(400))],
      ["TL-3 timeline-overlap p2"],
    ],
    [
      "TL-3 pictures that overlap at a cut",
      [p1, picture("p2", 4999, 5000)],
      ["TL-3 timeline-overlap p2"],
    ],
    [
      "TL-3 pictures that start together",
      [p1, picture("p2", 0, 6000, fade(6000))],
      ["TL-3 timeline-overlap p2"],
    ],
    [
      "TL-3 two effects at once on one row",
      [sound("x", "effects", "door"), sound("y", "effects", "door", 1999)],
      ["TL-3 timeline-overlap y"],
    ],
    [
      "TL-3 a short clip inside a long one, and the clip after it",
      [
        sound("x", "music", "song", 0, { durationMs: 9000 }),
        sound("y", "music", "song", 100, { durationMs: 100 }),
        sound("z", "music", "song", 500),
      ],
      ["TL-3 timeline-overlap y", "TL-3 timeline-overlap z"],
    ],
    [
      "TL-3 two movements of one picture at once",
      [
        p1,
        move({ startMs: 0, durationMs: 3000 }),
        move({ id: "m2", startMs: 2000, durationMs: 3000 }),
      ],
      ["TL-3 timeline-overlap m2"],
    ],
    [
      "TL-4 a second music row",
      [sound("x", "music", "song", 0, { row: 1 })],
      ["TL-4 timeline-row x"],
    ],
    [
      "TL-5 a first picture that crossfades",
      [{ ...p1, ...fade(400) }],
      ["TL-5 timeline-transition p1"],
    ],
    [
      "TL-6 a mouth that follows a picture",
      [p1, { id: "x", track: "mouth", follows: "p1", character: "sage" }],
      ["TL-6 timeline-mouth x"],
    ],
    [
      "TL-7 a movement outside its picture",
      [p1, move({ startMs: 4000, durationMs: 1001 })],
      ["TL-7 timeline-movement m1"],
    ],
    [
      "TL-7 a movement with half its times",
      [p1, move({ startMs: 0 })],
      ["TL-7 timeline-movement m1"],
    ],
    [
      "TL-7 a movement that fits and has times",
      [p1, move({ fit: true, startMs: 0, durationMs: 10 })],
      ["TL-7 timeline-movement m1"],
    ],
    [
      "TL-7 a movement that neither fits nor has times",
      [p1, move({ fit: false })],
      ["TL-7 timeline-movement m1"],
    ],
    [
      "TL-7 a travel past the spare of a drifting image",
      [p1, move({ travel: [0, 0.26, 0.35] })],
      ["TL-7 timeline-movement m1"],
    ],
    [
      "TL-7 a travel for the wrong number of images",
      [p1, move({ travel: [0, 0, 0, 0] })],
      ["TL-7 timeline-movement m1"],
    ],
    [
      "TL-7 a travel for a picture that is no stack",
      [{ ...p1, ref: "keep" }, move({ travel: [0, 0, 0] })],
      ["TL-7 timeline-movement m1"],
    ],
    ["TL-8 a clip past the end", [picture("p1", 9000, 1001)], ["TL-8 timeline-length p1"]],
    [
      "TL-8 fades longer than the clip",
      [sound("x", "music", "song", 0, { fadeInMs: 1500, fadeOutMs: 501 })],
      ["TL-8 timeline-length x"],
    ],
    [
      "TL-8 a picture shorter than its transition",
      [picture("p1", 0, 300, { in: { kind: "through-black", durationMs: 400 } })],
      ["TL-8 timeline-length p1"],
    ],
    [
      "TL-8 a picture still coming in when the next begins",
      [p1, picture("p2", 5000, 1000, fade(900)), picture("p3", 5500, 1000, fade(500))],
      ["TL-8 timeline-length p2"],
    ],
    ["TL-9 a timeline inside a timeline", [{ ...p1, ref: "beats" }], ["TL-9 timeline-nested p1"]],
    [
      "TL-10 a line with nothing to say",
      [{ ...line, voice: undefined }],
      ["TL-10 timeline-line l1"],
    ],
  ])("refuses %s", (_name, clips, expected) => {
    expect(problems(clips)).toEqual(expected);
  });

  it("lets two pictures overlap for exactly their transition, and a first one come through black", () => {
    const black = { in: { kind: "through-black", durationMs: 400 } };
    expect(problems([{ ...p1, ...black }, picture("p2", 4600, 5000, fade(400))])).toEqual([]);
  });

  it("lets the movements of two pictures overlap while one covers the other", () => {
    const second = picture("p2", 4600, 5000, fade(400));
    expect(problems([p1, second, move(), move({ id: "m2", picture: "p2" })])).toEqual([]);
  });

  it("names the clip's place in the list, so an editor can point at it", () => {
    const [found] = timelineIssues(timeline([p1, { ...line, voice: undefined }]), lookup);
    expect(found?.path).toBe("clips.1");
    expect(found?.message).toMatch(/^TL-10: clip l1 /);
  });

  it("leaves a missing asset to the reference check", () => {
    expect(problems([{ ...p1, ref: "nobody" }])).toEqual([]);
  });
});

describe("what a timeline tells the rest of the pack", () => {
  const beat = timeline([
    p1,
    move(),
    { ...line, caption: "line" },
    { id: "x", track: "mouth", follows: "l1", character: "sage", mood: "sad" },
    sound("s1", "music", "song"),
  ]);

  it("lists every asset it plays and every character who speaks", () => {
    expect(refsOf(beat)).toEqual(["hall", "line", "voice", "song"]);
    expect(speakersOf(beat)).toEqual([{ character: "sage", mood: "sad" }]);
    expect(spokenLines(beat)).toEqual([{ voice: "voice", character: "sage", mood: "sad" }]);
  });

  it("gives a movement its picture's time and a mouth its line's", () => {
    const [, camera, , mouth] = beat.clips;
    expect(camera && clipWindow(beat, camera)).toEqual({ startMs: 0, endMs: 5000 });
    expect(mouth && clipWindow(beat, mouth)).toEqual({ startMs: 1000, endMs: 3000 });
  });
});

describe("nestedTimelineIssues", () => {
  it("lets a pool draw a timeline, but no chain or composite play one", () => {
    const parse = (asset: object) => sourceAssetSchema.parse(asset);
    const all = {
      ...assets,
      chained: parse({ type: "chain", steps: [{ ref: "beats", transition: "cut" }] }),
      bedded: parse({
        type: "chain",
        steps: [{ ref: "hall", transition: "cut" }],
        ambient: "beat",
      }),
      scored: parse({
        type: "chain",
        steps: [{ ref: "hall", transition: "cut" }],
        music: "beats",
      }),
      layered: parse({ type: "composite", layers: { backdrop: "beat" } }),
    };
    expect(nestedTimelineIssues(assets)).toEqual([]);
    expect(nestedTimelineIssues(all).map(({ id, issue }) => `${id} ${issue.rule}`)).toEqual([
      "chained TL-9",
      "bedded TL-9",
      "scored TL-9",
      "layered TL-9",
    ]);
  });
});
