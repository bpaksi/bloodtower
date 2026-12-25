// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { beat, picture } from "../timeline.fixture.ts";
import { fakeCard } from "./gl.fixture.ts";
import { LivePicture } from "./live.ts";
import { pagePace } from "./quality.ts";

describe("how long a frame took (#1321)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1920;
        naturalHeight = 1080;
        onload?: () => void;
        set src(_url: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    fakeCard();
    pagePace.reset();
  });
  afterEach(() => {
    pagePace.reset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Draws the same mist 20 times, 400 ms apart, and says what was reported. */
  const drawn = async (reducedMotion: boolean): Promise<string[]> => {
    const codes: string[] = [];
    const live = new LivePicture({ report: (_message, code) => codes.push(code) });
    live.attach(document.createElement("div"));
    const timeline = beat(9000, picture("a", 0, 9000), {
      id: "m",
      track: "visual",
      kind: "mist",
      picture: "a",
    });
    const [clip, mist] = timeline.clips;
    if (clip?.track !== "picture" || mist?.track !== "visual") throw new Error("no clips");
    const shown = { url: "a", visuals: [{ clip: mist }] };
    for (let ms = 0; ms < 8000; ms += 400) {
      const input = { timeline, clip, picture: shown, ms, effectMs: ms, reducedMotion };
      live.draw(input, { measure: true });
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(live.drawn).toBe(true);
    live.detach();
    return codes;
  };

  it("is asked of a moving picture", async () => {
    expect(await drawn(false)).toContain("STAGE_SLOW");
    expect(pagePace.quality().effects).toBe(false);
  });

  it("is not asked of a still one, which is drawn again only when its page changes", async () => {
    expect(await drawn(true)).toEqual([]);
    expect(pagePace.quality().effects).toBe(true);
  });
});
