import type { RuntimePack } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { holdsChapterCard, playsVoice } from "./chapterVoice.ts";

const assets = {
  "vo.a": { type: "atomic", kind: "voice", file: "a.m4a" },
  "bd.a": { type: "atomic", kind: "image", file: "a.png" },
  say: { type: "composite", layers: { voice: "vo.a" } },
  voiced: { type: "chain", steps: [{ ref: "bd.a" }, { ref: "say" }] },
  silent: { type: "chain", steps: [{ ref: "bd.a" }] },
  loop: { type: "chain", steps: [{ ref: "loop" }] },
  either: { type: "pool", refs: ["silent", "voiced"] },
  "cap.a": { type: "atomic", kind: "caption", text: "The roads are closed." },
  speaker: { type: "composite", layers: { speaker: "bd.a", caption: "cap.a" } },
  captioned: {
    type: "timeline",
    durationMs: 4_000,
    clips: [{ id: "l1", track: "dialogue", startMs: 0, durationMs: 2_000, caption: "cap.a" }],
  },
  spoken: {
    type: "timeline",
    durationMs: 4_000,
    clips: [{ id: "l1", track: "dialogue", startMs: 0, durationMs: 2_000, voice: "vo.a" }],
  },
} as unknown as RuntimePack["assets"];

describe("the chapter card's voice (#1516)", () => {
  it("finds a voice in a chain or a pool, and none in a silent beat or a missing one", () => {
    expect(playsVoice(assets, "voiced")).toBe(true);
    expect(playsVoice(assets, "either")).toBe(true);
    expect(playsVoice(assets, "silent")).toBe(false);
    expect(playsVoice(assets, "loop")).toBe(false);
    expect(playsVoice(assets, "gone")).toBe(false);
    expect(playsVoice(assets, null)).toBe(false);
  });

  it("is silent for a caption or a speaker alone, and heard in a timeline's line", () => {
    expect(playsVoice(assets, "captioned")).toBe(false);
    expect(playsVoice(assets, "speaker")).toBe(false);
    expect(playsVoice(assets, "spoken")).toBe(true);
  });

  it("speaks for a pool only by the variant the host drew", () => {
    expect(playsVoice(assets, "either", { either: "voiced" })).toBe(true);
    expect(playsVoice(assets, "either", { either: "silent" })).toBe(false);
    expect(playsVoice(assets, "either", {})).toBe(false);
  });

  it("holds only the card, on a voiced chapter beat the TV began and has not ended", () => {
    const stage = { beat: "chapter.start", onTv: true, ended: false };
    expect(holdsChapterCard("chapter-card-1", true, stage)).toBe(true);
    expect(holdsChapterCard("chapter-card-1", false, stage)).toBe(false);
    expect(holdsChapterCard("chapter-stamp-1", true, stage)).toBe(false);
    expect(holdsChapterCard("chapter-card-1", true, { ...stage, beat: "day.dawn" })).toBe(false);
    expect(holdsChapterCard("chapter-card-1", true, { ...stage, onTv: false })).toBe(false);
    expect(holdsChapterCard("chapter-card-1", true, { ...stage, ended: true })).toBe(false);
    expect(holdsChapterCard("chapter-card-1", true, null)).toBe(false);
  });
});
