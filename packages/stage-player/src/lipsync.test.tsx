// @vitest-environment jsdom
// Timed lip-sync (#1031): with a voice line's `line.json` cues the mouth follows the audio clock,
// and a calibrated mouth point anchors it when the character has no anchor mask.
import { MOUTH_MAP_SHAPES, type Presentation, type RuntimeAsset } from "@dark-tower/pack-core";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LineTiming, type MouthShape, mouthFrameOfShape, shapeAt } from "./lipsync.ts";
import type { StageLibrary } from "./plan.ts";
import { MOUTH_FRAME_MS } from "./portrait.ts";
import { StagePlayer } from "./StagePlayer.tsx";

const pool = (...refs: string[]) => ({
  type: "pool" as const,
  refs,
  mode: "shuffle-bag" as const,
  replace: false,
});

const mara: Presentation = {
  default: { portrait: pool("mara-calm"), mouths: pool("mara-mouths"), anchor: pool() },
  moods: {},
};

const assets: Record<string, RuntimeAsset> = {
  "mara-calm": { type: "atomic", kind: "portrait", file: "p/calm.png" },
  "mara-mouths": { type: "atomic", kind: "mouth_set", file: "p/mouths.png" },
  "mara-hello": { type: "atomic", kind: "voice", file: "vo/hello.ogg" },
  greets: {
    type: "composite",
    layers: { speaker: { character: "mara" }, voice: "mara-hello" },
  },
};

const timing: LineTiming = {
  cues: [
    { time: 0, shape: "REST" },
    { time: 0.5, shape: "AH" },
    { time: 1, shape: "OO/W" },
  ],
};

const library = (extra: Partial<StageLibrary> = {}): StageLibrary => ({
  assets,
  characters: { mara: { presentation: mara } },
  ...extra,
});

const mouth = () => document.querySelector<HTMLElement>(".stage-mouth");
const voice = () => document.querySelector<HTMLAudioElement>('audio[data-channel="voice"]');

/** Move the voice's clock, then let the player sample it. */
async function at(seconds: number) {
  Object.defineProperty(voice(), "currentTime", { configurable: true, value: seconds });
  await act(() => vi.advanceTimersByTimeAsync(MOUTH_FRAME_MS));
}

const play = async (lib: StageLibrary, onError = vi.fn()) => {
  render(<StagePlayer library={lib} beat={{ id: "test", ref: "greets" }} onError={onError} />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  return onError;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a set of eight mouths", () => {
  it("shows Rhubarb's shapes in order, and the older ones by name", () => {
    const all = (shapes: readonly MouthShape[], frames: number) =>
      shapes.map((shape) => mouthFrameOfShape(shape, frames));
    expect(all(MOUTH_MAP_SHAPES, 8)).toEqual([0, 0, 1, 2, 3, 4, 5, 6, 7]);
    expect(
      all(["REST", "MBP", "CONS/EE", "EH/AE", "AH", "OH/ER", "OO/W", "FV", "L", "TH"], 8),
    ).toEqual([0, 0, 1, 2, 3, 4, 5, 6, 7, 7]);
    // An old set still plays a new map, with the nearest of its four.
    for (const frame of all(MOUTH_MAP_SHAPES, 4)) expect(frame).toBeLessThan(4);
  });
});

describe("shapeAt", () => {
  it("is the last cue at or before the time, and rest before the first", () => {
    const cues = [
      { time: 0.2, shape: "AH" as const },
      { time: 0.4, shape: "MBP" as const },
    ];
    expect([0, 0.2, 0.39, 0.4, 9].map((t) => shapeAt(cues, t))).toEqual([
      "REST",
      "AH",
      "AH",
      "MBP",
      "MBP",
    ]);
  });

  it("closes the mouth for rest and M, B, P, and opens it widest for AH", () => {
    expect(mouthFrameOfShape("REST", 4)).toBe(0);
    expect(mouthFrameOfShape("MBP", 4)).toBe(0);
    expect(mouthFrameOfShape("AH", 4)).toBe(3);
  });
});

describe("<StagePlayer /> lip-sync", () => {
  it("follows the voice's clock through the line's cues", async () => {
    const loadLineTiming = vi.fn(async () => timing);
    await play(library({ loadLineTiming }));
    expect(loadLineTiming).toHaveBeenCalledWith("vo/hello.ogg");
    expect(mouth()?.dataset.lipsync).toBe("timed");
    await at(0.6);
    expect(mouth()?.dataset.mouthShape).toBe("AH");
    expect(mouth()?.dataset.mouthFrame).toBe("3");
    await at(1.1);
    expect(mouth()?.dataset.mouthShape).toBe("OO/W");
    expect(mouth()?.dataset.mouthFrame).toBe("1");
    act(() => {
      voice()?.dispatchEvent(new Event("ended"));
    });
    expect(mouth()?.dataset.mouthFrame).toBe("0");
  });

  it.each([
    ["no timing loader (the board)", {}],
    ["a take with no timing", { loadLineTiming: async () => undefined }],
    ["timing with no cues", { loadLineTiming: async () => ({ cues: [] }) }],
  ])("runs the talking cycle with %s", async (_, extra) => {
    const onError = await play(library(extra));
    expect(mouth()?.dataset.lipsync).toBe("cycle");
    expect(mouth()?.dataset.mouthShape).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(MOUTH_FRAME_MS));
    expect(mouth()?.dataset.mouthFrame).toBe("3");
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports timing that will not load, with its code, and keeps talking", async () => {
    const onError = await play(
      library({
        loadLineTiming: async () => {
          throw new Error("PS-LINE-1: bad");
        },
      }),
    );
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("PS-LINE-1: bad"),
      "STAGE_VOICE_TIMING",
    );
    expect(mouth()?.dataset.lipsync).toBe("cycle");
  });

  it("logs timing that fails after the player is gone", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let fail = (_: Error) => {};
    const onError = await play(
      library({
        loadLineTiming: () =>
          new Promise<LineTiming>((_, reject) => {
            fail = reject;
          }),
      }),
    );
    cleanup();
    fail(new Error("GF_NETWORK: offline"));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("GF_NETWORK: offline"));
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("STAGE_VOICE_TIMING"));
    expect(onError).not.toHaveBeenCalled();
  });

  it("anchors the mouth on the portrait's calibrated point", async () => {
    const mouthAnchor = vi.fn(() => ({ x: 0.5, y: 0.65 }));
    await play(library({ mouthAnchor }));
    expect(mouthAnchor).toHaveBeenCalledWith("mara-calm");
    expect(mouth()?.dataset.anchorPoint).toBe("0.5,0.65");
    expect(mouth()?.style.maskImage).toContain("50% 65%");
  });
});
