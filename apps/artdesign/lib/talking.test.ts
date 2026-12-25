// Whose mouth moves on a line, and why it does or does not (#1279).
import { describe, expect, it } from "vitest";
import type { Assets, BeatClip, BeatTimeline, DialogueClip } from "./beat-timeline.ts";
import {
  fillMouths,
  likelySpeaker,
  linesOver,
  mouthOf,
  mouthReason,
  talkersOf,
} from "./talking.ts";

const place = { x: 0.5, y: 0.4, width: 0.04, mouths: "mouths" };
const assetsWith = (change: Record<string, object> = {}): Assets =>
  Object.fromEntries(
    Object.entries({
      road: { kind: "image", file: "road.webp" },
      close: { kind: "image", file: "close.webp", talks: { tomas: place } },
      mouths: { kind: "mouth_set", file: "mouths.png", frames: 8 },
      vo: { kind: "voice", file: "vo.wav", mouth_map: "vo.json" },
      "vo.caption": { kind: "caption", text: "“Winter grain,” Tomas says." },
      "vo2.caption": { kind: "caption", text: "The road is empty." },
      vo2: { kind: "voice", file: "vo2.wav" },
      ...change,
    }).map(([id, asset]) => [id, { type: "atomic", ...asset }]),
  ) as unknown as Assets;
const line: DialogueClip = {
  id: "line",
  track: "dialogue",
  voice: "vo",
  caption: "vo.caption",
  startMs: 6000,
  durationMs: 3000,
};
const timeline = (...clips: BeatClip[]): BeatTimeline => ({
  type: "timeline",
  durationMs: 12_000,
  clips: [
    { id: "a", track: "picture", ref: "road", startMs: 0, durationMs: 5000 },
    { id: "b", track: "picture", ref: "close", startMs: 5000, durationMs: 7000 },
    ...clips,
  ],
});
const mouth: BeatClip = { id: "m", track: "mouth", follows: "line", character: "tomas" };
const why = (
  assets = assetsWith(),
  clips: BeatClip[] = [line, mouth],
  is: { missing?: string[]; portrayed?: boolean } = {},
) =>
  mouthReason(timeline(...clips), assets, clips[0] as DialogueClip, {
    name: () => "Tomas",
    there: (id) => !is.missing?.includes(id),
    portrayed: () => is.portrayed ?? false,
  });

describe("why a mouth moves or stays still", () => {
  it("moves in the picture, and says when it is small", () => {
    expect(why()).toMatchObject({ moves: true, picture: "b", who: "tomas" });
    const small = { ...place, width: 0.02 };
    expect(
      why(assetsWith({ close: { kind: "image", file: "c", talks: { tomas: small } } })),
    ).toMatchObject({ moves: true, why: expect.stringContaining("2% of the picture's width") });
  });

  it("names the one thing in the way", () => {
    const { voice: _, ...caption } = line;
    const talks = (change: object) =>
      assetsWith({
        close: { kind: "image", file: "c", talks: { tomas: { ...place, ...change } } },
      });
    const parts = (...who: string[]) =>
      assetsWith({
        vo: { kind: "voice", file: "v", parts: who.map((one) => ({ who: one, words: "x" })) },
      });
    const cases: [ReturnType<typeof why>, string | undefined, RegExp][] = [
      [why(undefined, [caption as DialogueClip]), undefined, /caption/],
      [why(undefined, [{ ...line, still: true }]), undefined, /turned it off for this line/],
      [why(undefined, [line]), "mouth", /not on this line yet/],
      [why(undefined, undefined, { missing: ["vo"] }), "recording", /Not recorded/],
      [why(parts("narrator")), undefined, /says nothing/],
      [why(parts("tomas", "narrator")), "times", /where each part/],
      [why(talks({ off: true })), "place", /doesn't talk in this picture/],
      [why(assetsWith({ close: { kind: "image", file: "c" } })), "place", /doesn't talk/],
      [why(talks({ check: true })), "look", /picture changed/],
      [why(undefined, undefined, { missing: ["mouths"] }), "pictures", /no mouth pictures/],
      [why(assetsWith({ vo: { kind: "voice", file: "v" } })), "map", /mouth map/],
      [
        why(undefined, [{ ...line, voice: "vo2", caption: "vo2.caption" }]),
        undefined,
        /Loremaster/,
      ],
    ];
    for (const [reason, needs, words] of cases) {
      expect(reason).toMatchObject({ moves: false, why: expect.stringMatching(words) });
      expect(reason.needs).toBe(needs);
    }
  });

  it("shows somebody's own face when they are not in the picture", () => {
    const flat = assetsWith({ close: { kind: "image", file: "c" } });
    expect(why(flat, undefined, { portrayed: true })).toMatchObject({
      moves: true,
      why: expect.stringContaining("own face"),
    });
  });
});

describe("lines that get a mouth", () => {
  it("gives one to a line said by the person in the picture, and to no other", () => {
    const assets = assetsWith();
    const other: DialogueClip = {
      ...line,
      id: "other",
      voice: "vo2",
      caption: "vo2.caption",
      startMs: 9000,
    };
    const before = timeline(line, other);
    const filled = fillMouths(before, assets, ["line", "other"]);
    expect(mouthOf(filled, "line")).toMatchObject({ character: "tomas" });
    expect(mouthOf(filled, "other")).toBeUndefined();
    // Only what was asked about: opening a beat asks about nothing.
    expect(fillMouths(before, assets, [])).toBe(before);
    expect(fillMouths(filled, assets, ["line"])).toBe(filled);
  });

  it("leaves a line the author turned off, and one with nobody in its picture", () => {
    const off = timeline({ ...line, still: true });
    expect(fillMouths(off, assetsWith(), ["line"])).toBe(off);
    const early = timeline({ ...line, startMs: 0 });
    expect(fillMouths(early, assetsWith(), ["line"])).toBe(early);
  });

  it("believes the recording before the picture", () => {
    const parts = [
      { who: "narrator", words: "x" },
      { who: "egan", words: "y" },
    ];
    const assets = assetsWith({ vo: { kind: "voice", file: "v", parts } });
    expect(likelySpeaker(timeline(line), assets, line)).toBe("egan");
    expect(talkersOf(timeline(line), assets, "b")).toEqual(["tomas", "egan"]);
    expect(talkersOf(timeline(line), assets, "a")).toEqual([]);
    expect(linesOver(timeline(line), "b")).toEqual(["line"]);
  });
});
