import type { Presentation, RuntimeAsset } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { mouthFrame, OLD_MOUTH_FRAMES, resolveSpeaker } from "./portrait.ts";

const pool = (...refs: string[]) => ({
  type: "pool" as const,
  refs,
  mode: "shuffle-bag" as const,
  replace: false,
});

const mara: Presentation = {
  default: {
    portrait: pool("mara-calm"),
    mouths: pool("mara-mouths"),
    anchor: pool("mara-anchor"),
  },
  moods: { angry: { portrait: pool("mara-angry", "mara-angry-2") } },
};

const assets: Record<string, RuntimeAsset> = {
  "mara-calm": { type: "atomic", kind: "portrait", file: "p/calm.png" },
  "mara-angry": { type: "atomic", kind: "portrait", file: "p/angry.png" },
  "mara-angry-2": { type: "atomic", kind: "portrait", file: "p/angry2.png" },
  "mara-mouths": { type: "atomic", kind: "mouth_set", file: "p/mouths.png" },
  "mara-anchor": { type: "atomic", kind: "image", file: "p/anchor.png" },
};

const lib = { assets, characters: { mara: { presentation: mara } } };

describe("resolveSpeaker", () => {
  it("uses the mood's own portrait and the default mouths and anchor", () => {
    const s = resolveSpeaker(lib, { character: "mara", mood: "angry" });
    expect(s.issues).toEqual([]);
    expect(s.speaker).toMatchObject({
      character: "mara",
      mood: "angry",
      moodFellBack: false,
      mouths: { id: "mara-mouths", file: "p/mouths.png" },
      anchor: { id: "mara-anchor", file: "p/anchor.png" },
    });
    expect(["mara-angry", "mara-angry-2"]).toContain(s.speaker?.portrait?.id);
  });

  it("falls back to the default portrait for a mood the character lacks", () => {
    const s = resolveSpeaker(lib, { character: "mara", mood: "sad" });
    expect(s.speaker?.portrait?.id).toBe("mara-calm");
    expect(s.speaker?.moodFellBack).toBe(true);
  });

  it("shows the default with no mood and does not call it a fallback", () => {
    const s = resolveSpeaker(lib, { character: "mara" });
    expect(s.speaker?.portrait?.id).toBe("mara-calm");
    expect(s.speaker?.moodFellBack).toBe(false);
  });

  it("varies the pool draw with the variant", () => {
    const ids = [0, 1].map(
      (variant) =>
        resolveSpeaker(lib, { character: "mara", mood: "angry" }, { variant }).speaker?.portrait
          ?.id,
    );
    expect(new Set(ids)).toEqual(new Set(["mara-angry", "mara-angry-2"]));
  });

  it("reports an unknown character", () => {
    const s = resolveSpeaker(lib, { character: "nobody" });
    expect(s.speaker).toBeUndefined();
    expect(s.issues).toEqual(["stage-player: character `nobody` is not in the pack."]);
  });
});

describe("mouthFrame", () => {
  it("rests closed when not speaking", () => {
    expect(mouthFrame(0, false)).toBe(0);
    expect(mouthFrame(1234, false)).toBe(0);
  });

  it("follows the voice level when one is given", () => {
    expect(mouthFrame(0, true, 0)).toBe(0);
    expect(mouthFrame(0, true, 1)).toBe(OLD_MOUTH_FRAMES - 1);
    expect(mouthFrame(0, true, 0.5)).toBeGreaterThan(0);
  });

  it("cycles through open frames over time while speaking with no level", () => {
    const frames = new Set(Array.from({ length: 12 }, (_, i) => mouthFrame(i * 90, true)));
    expect(frames.size).toBeGreaterThan(1);
    for (const f of frames) expect(f).toBeLessThan(OLD_MOUTH_FRAMES);
  });
});
