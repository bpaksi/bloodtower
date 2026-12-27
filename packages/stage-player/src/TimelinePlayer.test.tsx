// @vitest-environment jsdom
import type { Presentation, RuntimeAsset } from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BED_FADE_MS, DUCK_GAIN } from "./controller.ts";
import { CLOSE_MS } from "./living/canvas.ts";
import { fakeCard } from "./living/gl.fixture.ts";
import { forgetGpuTold } from "./living/live.ts";
import { pagePace } from "./living/quality.ts";
import { StagePlayer } from "./StagePlayer.tsx";
import { PRELOAD_MS, TimelinePlayer, type TimelinePlayerProps } from "./TimelinePlayer.tsx";
import { beat, bed, line, picture } from "./timeline.fixture.ts";

const atom = (kind: string, file?: string, more = {}) =>
  ({ type: "atomic", kind, ...(file && { file }), ...more }) as RuntimeAsset;
const pool = (...refs: string[]) => ({
  type: "pool" as const,
  refs,
  mode: "shuffle-bag" as const,
  replace: false,
});
const layer = (name: string, travel: number) => ({ name, file: `${name}.webp`, travel });

const mara: Presentation = {
  default: { portrait: pool("mara-calm"), mouths: pool("mara-mouths"), anchor: pool() },
  moods: { angry: { portrait: pool("mara-angry") } },
};

const assets: Record<string, RuntimeAsset> = {
  "img-a": atom("image", "a.webp"),
  "img-b": atom("image", "b.webp"),
  "img-c": atom("image", "c.webp"),
  mask: atom("image", "mask.webp", { mask_of: "img-a" }),
  "img-pool": pool("img-c"),
  "img-stack": atom("image", "whole.webp", {
    stack: [layer("back", 0.02), layer("mid", 0.1), layer("front", 0.24)],
  }),
  "img-field": atom("image", "whole.webp", {
    stack: [
      layer("back", 0.02),
      { ...layer("grass", 0.24), ground: { top: 0.5, far: 0.05, near: 0.24 } },
    ],
  }),
  "snd-wind": atom("ambient", "wind.ogg"),
  "snd-rain": atom("ambient", "rain.ogg"),
  "snd-tune": atom("music", "tune.ogg"),
  "snd-crow": atom("sfx", "crow.ogg"),
  "vo-one": atom("voice", "one.ogg"),
  "cap-one": atom("caption", undefined, { text: "The road is closed." }),
  "cap-two": atom("caption", undefined, { text: "Turn back." }),
  "vo-two": atom("voice", "two.ogg"),
  cue: atom("tower_cue", undefined, { cue: "flash-red" }),
  "mara-calm": atom("portrait", "calm.png"),
  "mara-angry": atom("portrait", "angry.png"),
  "mara-mouths": atom("mouth_set", "mouths.png"),
};
const library = {
  assets,
  characters: { mara: { presentation: mara } },
  resolveUrl: (file: string) => `/p/${file}`,
};

/** How the fake images load: at once, never, or with an error, by the end of their address. */
let loads: Record<string, "never" | "error"> = {};
class FakeImage {
  naturalWidth = 1920;
  naturalHeight = 1080;
  onload?: () => void;
  onerror?: () => void;
  set src(url: string) {
    const how = loads[url.replace("/p/", "")];
    if (how === "never") return;
    queueMicrotask(() => (how === "error" ? this.onerror?.() : this.onload?.()));
  }
}

const playing = new Set<HTMLMediaElement>();
let refuse: string | undefined;
const plays: string[] = [];

beforeEach(() => {
  loads = {};
  refuse = undefined;
  plays.length = 0;
  playing.clear();
  vi.useFakeTimers();
  vi.stubGlobal("Image", FakeImage);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    const src = this.getAttribute("src") ?? "";
    plays.push(src);
    if (refuse !== undefined && src.endsWith(refuse)) {
      return Promise.reject(new DOMException("no gesture yet", "NotAllowedError"));
    }
    playing.add(this);
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    playing.delete(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    return !playing.has(this);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Time in slices, since React draws only when a slice is over. What plays moves with it. */
const pass = async (ms: number) => {
  for (let left = ms; left >= 0; left -= 20) {
    for (const el of playing) el.currentTime += Math.min(left, 20) / 1000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(left, 20));
    });
    if (left === 0) return;
  }
};
const picturesOn = () =>
  [...document.querySelectorAll<HTMLElement>(".stage-picture[data-clip]")]
    .filter((el) => el.style.opacity !== "0")
    .map((el) => [el.dataset.clip, Number(el.style.opacity)]);
const audio = (file: string) =>
  [...document.querySelectorAll("audio")].filter((el) => el.getAttribute("src") === `/p/${file}`);
const caption = () => document.querySelector(".stage-caption")?.textContent;

const player = (props: Partial<TimelinePlayerProps> & Pick<TimelinePlayerProps, "timeline">) => (
  <TimelinePlayer library={library} playing {...props} />
);

describe("the clock", () => {
  const road = beat(
    6000,
    picture("a", 0, 3000),
    picture("b", 2000, 4000, "crossfade"),
    line("one", 1000, 1000),
    bed("ambience", "wind", 0, 6000),
  );

  it("plays, pauses, and jumps to what playing there shows", async () => {
    const view = render(player({ timeline: road }));
    await pass(2500);
    const [a, b] = picturesOn();
    expect(a).toEqual(["a", 1]);
    expect(b?.[0]).toBe("b");
    expect(b?.[1]).toBeCloseTo(0.5, 1);

    view.rerender(player({ timeline: road, playing: false }));
    const held = picturesOn();
    await pass(1000);
    expect(picturesOn()).toEqual(held);
    expect(playing.size).toBe(0);

    view.rerender(player({ timeline: road, playing: false, atMs: 1500 }));
    expect(picturesOn()).toEqual([["a", 1]]);
    expect(caption()).toBe("The road is closed.");
    expect(playing.size).toBe(0);
  });

  it("lands a jump with the sound within 100 ms of the picture", async () => {
    const view = render(player({ timeline: road }));
    await pass(500);
    view.rerender(player({ timeline: road, atMs: 1700 }));
    await pass(40);
    const [voice] = audio("one.ogg");
    expect(voice?.currentTime).toBeGreaterThan(0.69);
    expect(voice?.currentTime).toBeLessThan(0.8);
  });

  it("puts right a sound that strays, and leaves one that keeps time alone", async () => {
    render(player({ timeline: road }));
    await pass(1200);
    const [wind] = audio("wind.ogg");
    if (wind === undefined) throw new Error("no wind");
    expect(Math.abs(wind.currentTime - 1.2)).toBeLessThan(0.1);
    const set = vi.spyOn(wind, "currentTime", "set");
    await pass(1000);
    // Only the test moved it.
    expect(set).toHaveBeenCalledTimes(51);
    set.mockRestore();
    wind.currentTime = 0.4;
    await pass(100);
    expect(Math.abs(wind.currentTime - 2.3)).toBeLessThan(0.1);
    expect(plays.filter((src) => src.endsWith("wind.ogg"))).toHaveLength(1);
  });

  it("does not take the time it reported for a jump", async () => {
    const jumps = vi.fn();
    function Desk() {
      const [ms, setMs] = useState(0);
      return player({
        timeline: road,
        atMs: ms,
        onTime: (to) => {
          jumps();
          setMs(to);
        },
      });
    }
    render(<Desk />);
    await pass(900);
    expect(jumps.mock.calls.length).toBeGreaterThan(8);
    expect(plays.filter((src) => src.endsWith("wind.ogg"))).toHaveLength(1);
  });

  it("goes back to the start twice with a new key, and jumps only on the key", async () => {
    const onEnd = vi.fn();
    const at = (atKey: number, atMs = 0) => player({ timeline: road, atMs, atKey, onEnd });
    const view = render(at(1));
    await pass(6200);
    expect(onEnd).toHaveBeenCalledTimes(1);
    view.rerender(at(1, 3000));
    expect(picturesOn()).toEqual([["b", 1]]);
    view.rerender(at(2));
    expect(picturesOn()).toEqual([["a", 1]]);
    await pass(6200);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  it("reports the time up to the end, and the end once", async () => {
    const onTime = vi.fn();
    const onEnd = vi.fn();
    render(<StrictMode>{player({ timeline: road, onTime, onEnd })}</StrictMode>);
    await pass(9000);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onTime).toHaveBeenLastCalledWith(6000);
    expect(onTime.mock.calls.length).toBeGreaterThan(80);
    // The last picture and the ambience stay.
    expect(picturesOn()).toEqual([["b", 1]]);
    expect(audio("wind.ogg")[0]?.paused).toBe(false);
  });
});

describe("an edit while it plays", () => {
  const before = beat(
    8000,
    picture("a", 0, 8000),
    bed("ambience", "wind", 0, 8000),
    bed("music", "tune", 0, 8000),
  );

  it("restarts nothing that did not change, for a new timeline and a new library", async () => {
    const view = render(player({ timeline: before }));
    await pass(1000);
    const image = document.querySelector(".stage-picture img");
    const [wind] = audio("wind.ogg");
    const after = beat(
      8000,
      picture("a", 0, 8000),
      bed("ambience", "wind", 0, 7000, { fadeOutMs: 500 }),
      bed("music", "rain", 0, 8000),
    );
    const own = { ...library, assets: { ...assets, "snd-rain": atom("music", "rain.ogg") } };
    view.rerender(player({ timeline: after, library: own }));
    await pass(100);
    expect(document.querySelector(".stage-picture img")).toBe(image);
    expect(audio("wind.ogg")[0]).toBe(wind);
    expect(plays.filter((src) => src.endsWith("wind.ogg"))).toHaveLength(1);
    expect(audio("tune.ogg")).toEqual([]);
    expect(audio("rain.ogg")[0]?.paused).toBe(false);
  });

  it("ends at the new end when the beat is made shorter than the time", async () => {
    const onEnd = vi.fn();
    const onTime = vi.fn();
    const view = render(player({ timeline: before, onEnd, onTime }));
    await pass(5000);
    view.rerender(player({ timeline: beat(3000, picture("a", 0, 3000)), onEnd, onTime }));
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onTime).toHaveBeenLastCalledWith(3000);
  });
});

describe("pictures", () => {
  it("waits for them before the first play, and at most four seconds", async () => {
    loads["front.webp"] = "never";
    const onError = vi.fn();
    const timeline = beat(5000, { ...picture("a", 0, 5000), ref: "img-stack" });
    render(player({ timeline, onError }));
    await pass(PRELOAD_MS - 100);
    expect(document.querySelector("[data-timeline]")?.getAttribute("data-playing")).toBe("false");
    await pass(200);
    expect(document.querySelector("[data-timeline]")?.getAttribute("data-playing")).toBe("true");
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("/p/front.webp"),
      "STAGE_PICTURE",
      "a",
    );
    // Part of a stack is missing, so the whole painting shows in its place.
    const shown = document.querySelectorAll(".stage-picture img");
    expect([...shown].map((el) => el.getAttribute("src"))).toEqual(["/p/whole.webp"]);
  });

  it("shows nothing of the beat while it waits, and what was there stays", async () => {
    loads["b.webp"] = "never";
    const onLine = vi.fn();
    const timeline = beat(
      5000,
      picture("a", 0, 3000, "through-black"),
      picture("b", 3000, 2000),
      line("one", 0, 1000),
    );
    const view = render(player({ timeline, onLine }));
    const veil = () => document.querySelector<HTMLElement>(".stage-veil")?.style.opacity;
    await pass(2000);
    expect(picturesOn()).toEqual([]);
    expect(veil()).toBe("0");
    expect(caption()).toBeUndefined();
    expect(onLine.mock.calls.flat().filter(Boolean)).toEqual([]);
    await pass(PRELOAD_MS - 2000 + 100);
    expect(Number(veil())).toBeGreaterThan(0.5);
    expect(caption()).toBe("The road is closed.");

    // Paused from the start, as in an editor, it shows its moment without a wait.
    view.unmount();
    render(player({ timeline, playing: false, atMs: 1000 }));
    expect(picturesOn()).toEqual([["a", 1]]);
  });

  it("shows a flat picture that comes after the wait", async () => {
    loads["b.webp"] = "never";
    const onError = vi.fn();
    render(
      player({ timeline: beat(9000, picture("a", 0, 6000), picture("b", 6000, 3000)), onError }),
    );
    await pass(PRELOAD_MS + 6500);
    const late = document.querySelector<HTMLImageElement>('[data-clip="b"] img');
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(String), "STAGE_PICTURE", "b");
    expect(late?.hidden).toBe(false);
    if (late) fireEvent.error(late);
    expect(late?.hidden).toBe(true);
  });

  it("shows a stack's images back to front, the front one moving the most", async () => {
    const timeline = beat(
      4000,
      { ...picture("a", 0, 4000), ref: "img-stack" },
      { id: "m", track: "camera", picture: "a", move: "drift-right" },
    );
    render(player({ timeline, reducedMotion: false }));
    const xs = () =>
      [...document.querySelectorAll<HTMLElement>(".stage-picture img")].map((el) =>
        Number(/translate3d\((-?[\d.]+)%/.exec(el.style.transform)?.[1]),
      );
    await pass(0);
    const from = xs();
    await pass(4100);
    const crossed = xs().map((x, i) => Math.round((from[i] ?? 0) - x));
    expect(crossed).toEqual([2, 10, 24]);
  });

  it("goes on without one that fails, and names its clip", async () => {
    loads["a.webp"] = "error";
    const onError = vi.fn();
    render(player({ timeline: beat(2000, picture("a", 0, 2000), line("one", 0, 1500)), onError }));
    await pass(500);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(String), "STAGE_PICTURE", "a");
    expect(caption()).toBe("The road is closed.");
  });
});

describe("sounds and lines", () => {
  it("reports a refused sound once with its clip, and the rest goes on", async () => {
    refuse = "one.ogg";
    const onError = vi.fn();
    const timeline = beat(4000, line("one", 0, 3000), bed("ambience", "wind", 0, 4000));
    render(player({ timeline, onError }));
    await pass(2000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("no gesture yet"),
      "STAGE_MEDIA_PLAY",
      "one",
    );
    expect(caption()).toBe("The road is closed.");
    // Nobody speaks, so the wind is not lowered.
    expect(audio("wind.ogg")[0]?.volume).toBe(1);
  });

  it("lowers the wind under a voice and turns everything by the volume", async () => {
    const timeline = beat(4000, line("one", 0, 3000), bed("ambience", "wind", 0, 4000));
    render(player({ timeline, volume: 0.5 }));
    await pass(1500);
    expect(audio("wind.ogg")[0]?.volume).toBeCloseTo(DUCK_GAIN / 2);
    expect(audio("one.ogg")[0]?.volume).toBe(0.5);
    await pass(2500 + BED_FADE_MS);
    expect(audio("wind.ogg")[0]?.volume).toBe(0.5);
  });

  it("follows mute and volume after the end, when nothing is drawn any more", async () => {
    const timeline = beat(1000, bed("ambience", "wind", 0, 1000));
    const view = render(player({ timeline }));
    await pass(3000);
    const [wind] = audio("wind.ogg");
    expect(wind?.paused).toBe(false);
    view.rerender(player({ timeline, muted: true, volume: 0.25 }));
    expect(wind?.muted).toBe(true);
    expect(wind?.volume).toBe(0.25);
  });

  it("fetches a sound before its time, and starts and tells of it on time", async () => {
    const onBed = vi.fn();
    const timeline = beat(6000, line("one", 3000, 1000), bed("ambience", "wind", 3000, 3000));
    const view = render(player({ timeline, onBed }));
    await pass(2000);
    expect(audio("one.ogg")).toHaveLength(1);
    expect(plays).toEqual([]);
    expect(onBed).not.toHaveBeenCalled();
    await pass(1200);
    expect(plays).toHaveLength(2);
    expect(onBed).toHaveBeenCalledExactlyOnceWith("ambient");
    // Moved later while it plays, it stops until then.
    view.rerender(
      player({
        timeline: beat(6000, line("one", 4000, 1000), bed("ambience", "wind", 3000, 3000)),
        onBed,
      }),
    );
    expect(audio("one.ogg")[0]?.paused).toBe(true);
  });

  it("tells a host each line and draws no caption when the host does", async () => {
    const onLine = vi.fn();
    const timeline = beat(4000, line("one", 500, 1000), line("two", 2000, 1000, false));
    render(player({ timeline, captions: false, onLine }));
    await pass(4100);
    expect(onLine.mock.calls.map(([one]) => one?.captionId)).toEqual([
      undefined,
      "cap-one",
      undefined,
      "cap-two",
      undefined,
    ]);
    expect(caption()).toBeUndefined();
  });

  it("draws the speaker over the picture in the clip's mood, moving only on their words", async () => {
    const timeline = beat(
      6000,
      picture("a", 0, 6000),
      line("one", 1000, 1000),
      line("two", 3000, 1000),
      { id: "m", track: "mouth", follows: "one", character: "mara", mood: "angry" },
    );
    render(player({ timeline }));
    await pass(500);
    expect(document.querySelector("[data-portrait]")).toBeNull();
    const frames = new Set<string | undefined>();
    const watch = async (ms: number) => {
      frames.clear();
      for (let at = 0; at < ms; at += 60) {
        await pass(60);
        frames.add(document.querySelector<HTMLElement>(".stage-mouth")?.dataset.mouthFrame);
      }
      return frames.size;
    };
    await pass(600);
    expect(document.querySelector("[data-portrait]")?.getAttribute("src")).toBe("/p/angry.png");
    expect(await watch(600)).toBeGreaterThan(1);
    await pass(600);
    await pass(700);
    expect(await watch(600)).toBe(1);
  });

  it("only reports a Tower clip, once, and not one it jumps over", async () => {
    const onTowerCue = vi.fn();
    const timeline = beat(
      5000,
      { id: "t1", track: "tower", ref: "cue", startMs: 0, durationMs: 100 },
      { id: "t2", track: "tower", ref: "cue", startMs: 2000, durationMs: 100 },
      { id: "t3", track: "tower", ref: "cue", startMs: 4000, durationMs: 100 },
    );
    const view = render(player({ timeline, onTowerCue }));
    await pass(500);
    expect(onTowerCue).toHaveBeenCalledExactlyOnceWith("flash-red");
    view.rerender(player({ timeline, onTowerCue, atMs: 3000 }));
    await pass(3000);
    expect(onTowerCue).toHaveBeenCalledTimes(2);
  });
});

describe("inside <StagePlayer />", () => {
  const stage = {
    ...library,
    assets: {
      ...assets,
      opening: beat(
        3000,
        picture("b", 0, 3000),
        bed("ambience", "wind", 0, 3000),
        bed("ambience", "rain", 0, 3000, { row: 1 }),
        line("one", 500, 1000),
      ),
      fading: beat(
        3000,
        picture("b", 0, 3000),
        bed("ambience", "wind", 0, 3000, { fadeOutMs: 2000 }),
      ),
      changing: beat(3000, picture("b", 0, 2000), picture("a", 1000, 2000, "crossfade")),
      moving: beat(
        3000,
        { ...picture("a", 0, 3000), ref: "img-stack" },
        { id: "m", track: "camera", picture: "a", move: "drift-right" },
      ),
      spoken: beat(2500, line("one", 500, 1000)),
      soundOnly: beat(2000, bed("effects", "crow", 0, 1000)),
      drawn: pool("opening"),
      hall: {
        type: "chain" as const,
        steps: [{ ref: "img-a", transition: "cut" as const }],
        ambient: "snd-wind",
      },
      crypt: {
        type: "chain" as const,
        steps: [{ ref: "img-c", transition: "crossfade" as const }],
        ambient: "snd-rain",
      },
      quiet: { type: "chain" as const, steps: [{ ref: "cap-two", transition: "cut" as const }] },
    } as Record<string, RuntimeAsset>,
  };
  const on = (id: string, ref?: string, more = {}) => (
    <StagePlayer library={stage} beat={{ id, ref }} {...more} />
  );
  const base = () =>
    document
      .querySelector('[data-channel="backdrop"] [data-current]')
      ?.getAttribute("data-asset-id");
  const leaving = () =>
    document
      .querySelector('[data-channel="backdrop"] img[data-leaving], [data-leaving] img')
      ?.getAttribute("src");

  it("ends its beat once, at its end", async () => {
    const onBeatEnd = vi.fn();
    render(on("x", "drawn", { onBeatEnd }));
    await pass(2900);
    expect(onBeatEnd).not.toHaveBeenCalled();
    await pass(2000);
    expect(onBeatEnd).toHaveBeenCalledExactlyOnceWith("x");
  });

  it("leaves its picture up under a beat with no picture, not the chain's before it", async () => {
    const view = render(on("one", "hall"));
    await pass(1000);
    view.rerender(on("two", "opening"));
    // Until its first picture, what was there still shows.
    expect(base()).toBe("img-a");
    await pass(3500);
    view.rerender(on("three"));
    expect(document.querySelector("[data-timeline]")).toBeNull();
    expect(base()).toBe("img-b");
    view.rerender(on("four", "crypt"));
    expect(base()).toBe("img-c");
    expect(leaving()).toBe("/p/b.webp");
  });

  it("stops at once when a beat comes halfway", async () => {
    const onLine = vi.fn();
    const view = render(on("one", "opening", { onLine }));
    await pass(700);
    expect(audio("one.ogg")[0]?.paused).toBe(false);
    view.rerender(on("two", "quiet", { onLine }));
    expect(audio("one.ogg")).toEqual([]);
    expect(base()).toBe("img-b");
    const said = onLine.mock.calls.length;
    await pass(5000);
    expect(onLine.mock.calls.length).toBe(said);
  });

  it("hands over every bed, from where it was, and a channel's next bed ends them", async () => {
    const view = render(on("one", "opening"));
    await pass(3700);
    const [wind] = audio("wind.ogg");
    if (wind === undefined) throw new Error("no wind");
    wind.currentTime = 1.5;
    view.rerender(on("two", "quiet"));
    expect(audio("wind.ogg")).toHaveLength(1);
    expect(audio("wind.ogg")[0]?.currentTime).toBe(1.5);
    expect(audio("wind.ogg")[0]?.volume).toBe(1);
    expect(audio("rain.ogg")).toHaveLength(1);
    await pass(3000);
    expect(playing.size).toBe(2);

    // The same rain carries on in the chain's own bed; the wind goes.
    const [rain] = audio("rain.ogg");
    if (rain === undefined) throw new Error("no rain");
    rain.currentTime = 2.5;
    view.rerender(on("three", "crypt"));
    expect(audio("rain.ogg").map((el) => el.currentTime)).toEqual([2.5, 2.5]);
    await pass(BED_FADE_MS + 100);
    expect(audio("wind.ogg")).toEqual([]);
    expect(audio("rain.ogg")).toHaveLength(1);
    expect(audio("rain.ogg")[0]?.volume).toBe(1);
  });

  it("hands over the picture coming in, halfway through a transition", async () => {
    const view = render(on("one", "changing"));
    await pass(1500);
    expect(picturesOn().map(([id]) => id)).toEqual(["b", "a"]);
    view.rerender(on("two"));
    expect(base()).toBe("img-a");
  });

  it("holds a stack where its movement was", async () => {
    const view = render(on("one", "moving", { cameraMoves: true }));
    await pass(1000);
    const places = (within: string) =>
      [...document.querySelectorAll<HTMLElement>(`${within} img`)].map((el) =>
        Number(/translate3d\((-?[\d.]+)%/.exec(el.style.transform)?.[1]),
      );
    const before = places(".stage-picture[data-clip]");
    expect(before).toHaveLength(3);
    expect(before[2]).toBeGreaterThan(4);
    view.rerender(on("two", undefined, { cameraMoves: true }));
    const held = places("[data-held]");
    // Within a frame of where it was last drawn.
    held.forEach((x, i) => {
      expect(Math.abs(x - (before[i] ?? 99))).toBeLessThan(0.3);
    });
    await pass(1000);
    expect(places("[data-held]")).toEqual(held);
  });

  it("lets a fade-out that has begun finish in its own time", async () => {
    const view = render(on("one", "fading"));
    await pass(2000);
    view.rerender(on("two", "quiet"));
    await pass(500);
    const [wind] = audio("wind.ogg");
    expect(wind?.volume).toBeLessThan(0.4);
    expect(wind?.volume).toBeGreaterThan(0);
    await pass(700);
    expect(audio("wind.ogg")).toEqual([]);
  });

  it("fades out a chain's bed for its own, and carries the same file on", async () => {
    const view = render(on("one", "hall"));
    await pass(1000);
    const [wind] = audio("wind.ogg");
    if (wind === undefined) throw new Error("no wind");
    wind.currentTime = 7;
    view.rerender(on("two", "opening"));
    await pass(100);
    expect(audio("wind.ogg").map((el) => Math.round(el.currentTime))).toEqual([7, 7]);
    // One comes in as the other goes out, so it does not swell.
    const own = document.querySelector<HTMLAudioElement>(
      "[data-timeline] audio[src='/p/wind.ogg']",
    );
    expect(own?.volume).toBeLessThan(0.3);
    await pass(BED_FADE_MS + 100);
    expect(audio("wind.ogg")).toHaveLength(1);
  });

  it("leaves a chain's bed on when it has none, and fades what a beat's exit closes", async () => {
    const view = render(on("a.enter", "hall"));
    await pass(1000);
    view.rerender(on("b", "soundOnly"));
    await pass(2500);
    expect(base()).toBe("img-a");
    expect(audio("wind.ogg")[0]?.paused).toBe(false);
    view.rerender(on("a.leave", "soundOnly"));
    await pass(BED_FADE_MS + 100);
    expect(audio("wind.ogg")).toEqual([]);

    view.rerender(on("c.enter", "opening"));
    await pass(3500);
    view.rerender(on("c.leave"));
    await pass(BED_FADE_MS + 100);
    expect(playing.size).toBe(0);
  });

  it("lowers what an earlier beat left sounding while its own voice speaks", async () => {
    const view = render(on("one", "hall"));
    await pass(1000);
    view.rerender(on("two", "spoken"));
    await pass(1300);
    expect(audio("wind.ogg")[0]?.volume).toBeCloseTo(DUCK_GAIN);
    await pass(2000);
    expect(audio("wind.ogg")[0]?.volume).toBe(1);

    // The same for a bed that a timeline left.
    view.rerender(on("three", "opening"));
    await pass(4000);
    view.rerender(on("four", "spoken"));
    await pass(1300);
    expect(audio("rain.ogg")[0]?.volume).toBeCloseTo(DUCK_GAIN);
  });

  it("reports a held image that fails after its beat", async () => {
    const onError = vi.fn();
    const view = render(on("one", "moving", { onError, cameraMoves: true }));
    await pass(1000);
    view.rerender(on("two", "quiet", { onError, cameraMoves: true }));
    const image = document.querySelector("[data-held] img");
    if (image === null) throw new Error("nothing held");
    fireEvent.error(image);
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(String), "STAGE_PICTURE");
  });

  it("survives StrictMode and an unmount halfway", async () => {
    const view = render(<StrictMode>{on("one", "opening")}</StrictMode>);
    await pass(1000);
    expect(picturesOn()).toEqual([["b", 1]]);
    fireEvent(window, new Event("blur"));
    view.unmount();
    expect(playing.size).toBe(0);
    await pass(5000);
  });
});

describe("a living picture (#1321)", () => {
  const mist = (id: string, on = "a", more = {}) => ({
    id,
    track: "visual",
    kind: "mist",
    picture: on,
    ...more,
  });
  const road = beat(3000, picture("a", 0, 3000), mist("m"));
  const host = (clip = "a") =>
    document.querySelector<HTMLElement>(`.stage-picture[data-clip="${clip}"] .stage-living`);

  beforeEach(() => forgetGpuTold());

  it("leaves every other picture to the images", async () => {
    const card = fakeCard();
    render(player({ timeline: beat(3000, picture("a", 0, 3000), picture("stack", 1000, 2000)) }));
    await pass(2000);
    expect(document.querySelector("canvas")).toBeNull();
    expect(card.calls).toEqual([]);
  });

  it("goes on after the end, and stops when the beat is taken away", async () => {
    const card = fakeCard();
    const view = render(player({ timeline: road }));
    await pass(500);
    expect(host()?.dataset.drawn).toBe("");
    await pass(6000);
    const before = card.count("drawArrays");
    await pass(200);
    expect(card.count("drawArrays")).toBeGreaterThan(before);
    view.unmount();
    await pass(CLOSE_MS);
    const after = card.count("drawArrays");
    await pass(1000);
    expect(card.count("drawArrays")).toBe(after);
    expect(card.live.get("Texture")).toBe(0);
  });

  it("is drawn once before it shows, and rests with nothing moving", async () => {
    const card = fakeCard();
    render(
      player({
        timeline: beat(4000, picture("a", 0, 2000), picture("b", 2000, 2000), mist("m", "b")),
        reducedMotion: true,
      }),
    );
    await pass(1000);
    expect(host("b")?.dataset.drawn).toBe("");
    const drawn = card.count("drawArrays");
    await pass(6000);
    expect(card.count("drawArrays")).toBe(drawn);
  });

  describe("on a slow computer", () => {
    const codes: string[] = [];
    const onError = (_message: string, code: string) => void codes.push(code);
    beforeEach(() => {
      codes.length = 0;
      pagePace.reset();
      fakeCard();
      vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    });
    afterEach(() => pagePace.reset());
    /** The browser comes with a frame only this often. */
    const every = (ms: number) => {
      vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) =>
        window.setTimeout(() => draw(performance.now()), ms),
      );
      vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
    };

    it("is drawn less sharp, with an effect or with a ground that only the camera moves", async () => {
      every(60);
      const drift = { id: "go", track: "camera", picture: "field", move: "drift-right" };
      for (const timeline of [
        beat(9000, picture("a", 0, 9000), mist("m")),
        beat(9000, picture("field", 0, 9000), drift),
      ]) {
        pagePace.reset();
        codes.length = 0;
        const view = render(player({ timeline, onError, cameraMoves: true }));
        await pass(3000);
        expect(codes).toEqual(["STAGE_SLOW"]);
        expect(pagePace.quality()).toEqual({ width: 1600, effects: true });
        view.unmount();
      }
    });

    it("keeps its effects when it stands still and its page changes now and then", async () => {
      const timeline = beat(1000, picture("a", 0, 1000), mist("m"));
      const still = () => player({ timeline, onError, reducedMotion: true });
      const view = render(still());
      await pass(4000);
      for (let times = 0; times < 20; times += 1) {
        view.rerender(still());
        await pass(400);
      }
      expect(codes).toEqual([]);
      expect(pagePace.quality()).toEqual({ width: 1920, effects: true });
    });

    it("keeps the effects of a background that loops and stands still", async () => {
      every(60);
      const timeline = {
        ...beat(1000, picture("a", 0, 1000), mist("m")),
        ending: { kind: "loop" as const },
      };
      render(player({ timeline, loop: true, onError, reducedMotion: true }));
      await pass(12_000);
      expect(codes).toEqual([]);
      expect(pagePace.quality()).toEqual({ width: 1920, effects: true });
    });
  });

  it("goes on where it was when the page gets another size", async () => {
    const card = fakeCard();
    const onStart = vi.fn();
    const onTime = vi.fn();
    const timeline = beat(9000, picture("a", 0, 9000), mist("m"));
    const at = (width: number) =>
      player({ timeline, onStart, onTime, page: () => ({ width, height: 800 }) });
    const view = render(at(1200));
    await pass(3000);
    const made = card.count("createProgram");
    view.rerender(at(700));
    await pass(1000);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(card.count("createProgram")).toBe(made);
    const times = onTime.mock.calls.map(([ms]) => ms as number);
    expect(times).toEqual([...times].sort((one, two) => one - two));
    expect(times.at(-1)).toBeGreaterThan(3500);
  });

  it("shows the plain painting and one problem when there is no graphics card", async () => {
    fakeCard().absent = true;
    const onError = vi.fn();
    render(
      player({
        timeline: beat(
          4000,
          picture("a", 0, 2000),
          picture("b", 2000, 2000),
          mist("m"),
          mist("n", "b"),
        ),
        onError,
      }),
    );
    await pass(3000);
    expect(host("b")?.dataset.drawn).toBeUndefined();
    expect(document.querySelector('[data-clip="b"] img')?.getAttribute("src")).toBe("/p/b.webp");
    expect(onError.mock.calls.map((call) => call[1])).toEqual(["STAGE_GPU"]);
  });

  it("plays without an effect whose mask does not load", async () => {
    fakeCard();
    loads = { "mask.webp": "error" };
    const onError = vi.fn();
    render(
      player({
        timeline: beat(3000, picture("a", 0, 3000), {
          ...mist("w"),
          kind: "water",
          mask: "mask",
        }),
        onError,
      }),
    );
    await pass(500);
    expect(host()?.dataset.drawn).toBe("");
    expect(onError.mock.calls.map((call) => call[1])).toEqual(["STAGE_PICTURE"]);
  });

  it("is left to the next beat with its canvas, still moving, until a picture covers it", async () => {
    const card = fakeCard();
    const own = {
      ...library,
      assets: {
        ...assets,
        "t.one": road,
        "t.two": beat(2000, line("one", 0, 1000)),
        "t.three": beat(2000, picture("b", 0, 2000)),
      } as Record<string, RuntimeAsset>,
    };
    const show = (ref: string) => <StagePlayer library={own} beat={{ id: ref, ref }} cameraMoves />;
    const view = render(show("t.one"));
    await pass(1000);
    const canvas = document.querySelector("canvas");
    const made = card.count("createTexture");
    view.rerender(show("t.two"));
    await pass(1000);
    expect(document.querySelector("[data-held] canvas")).toBe(canvas);
    expect(card.count("createTexture")).toBe(made);
    const before = card.count("drawArrays");
    await pass(200);
    expect(card.count("drawArrays")).toBeGreaterThan(before);
    view.unmount();
    await pass(CLOSE_MS);
    expect(card.live.get("Texture")).toBe(0);
  });

  it("leaves no canvas behind, however often one beat goes on into the next", async () => {
    const card = fakeCard();
    const own = {
      ...library,
      assets: { ...assets, "t.one": road, "t.two": road } as Record<string, RuntimeAsset>,
    };
    const show = (ref: string) => <StagePlayer library={own} beat={{ id: ref, ref }} cameraMoves />;
    const view = render(show("t.one"));
    await pass(1000);
    for (const ref of ["t.two", "t.one", "t.two"]) {
      view.rerender(show(ref));
      await pass(1000);
      expect(document.querySelectorAll("canvas")).toHaveLength(1);
      expect(document.querySelector("[data-held] canvas")).toBeNull();
      expect(document.querySelector("[data-held] img")).not.toBeNull();
    }
    await pass(CLOSE_MS);
    expect(card.contextsLost).toBe(3);
  });

  it("survives StrictMode with one canvas", async () => {
    const card = fakeCard();
    const view = render(<StrictMode>{player({ timeline: road })}</StrictMode>);
    await pass(1000);
    expect(document.querySelectorAll("canvas")).toHaveLength(1);
    expect(host()?.dataset.drawn).toBe("");
    view.unmount();
    await pass(CLOSE_MS);
    expect(card.live.get("Texture")).toBe(0);
  });
});

describe("endings (#1324)", () => {
  const ending = (timeline: ReturnType<typeof beat>, how: object) =>
    ({ ...timeline, ending: how }) as ReturnType<typeof beat>;
  const loop = ending(
    beat(
      2000,
      picture("a", 0, 1000, "through-black", 200),
      picture("b", 1000, 1000),
      bed("ambience", "wind", 0, 2000),
      bed("effects", "crow", 500, 300),
      { id: "t", track: "tower", ref: "cue", startMs: 1500, durationMs: 100 },
    ),
    { kind: "loop" },
  );
  const own = {
    ...library,
    assets: {
      ...assets,
      "t.loop": loop,
      "t.intro": ending(beat(1000, picture("c", 0, 1000), bed("ambience", "wind", 0, 1000)), {
        kind: "go-to",
        beat: "t.loop",
        in: { kind: "crossfade", durationMs: 400 },
      }),
      "t.last": ending(beat(1000, picture("c", 0, 1000)), { kind: "go-to", beat: "t.end" }),
      "t.end": beat(1000, picture("b", 0, 1000), line("one", 200, 500)),
      "t.still": beat(1000, picture("c", 0, 1000)),
    } as Record<string, RuntimeAsset>,
  };
  type StageProps = Parameters<typeof StagePlayer>[0];
  const show = (ref: string, more: Partial<StageProps> = {}, elapsedMs?: number) => (
    <StagePlayer
      library={own}
      beat={{ id: ref, ref, ...(elapsedMs === undefined ? {} : { elapsedMs }) }}
      cameraMoves
      {...more}
    />
  );
  const veil = () => Number(document.querySelector<HTMLElement>(".stage-veil")?.style.opacity);

  it("loops with no black and no gap in the ambience, and passes a Tower clip once", async () => {
    const onTowerCue = vi.fn();
    const onBeatEnd = vi.fn();
    render(show("t.loop", { onTowerCue, onBeatEnd }));
    await pass(1900);
    const wind = audio("wind.ogg")[0];
    for (let i = 0; i < 20; i += 1) {
      await pass(100);
      expect(picturesOn().some(([, opacity]) => opacity === 1)).toBe(true);
      expect(veil()).toBe(0);
    }
    expect(audio("wind.ogg")).toEqual([wind]);
    expect(plays.filter((src) => src.endsWith("wind.ogg"))).toHaveLength(1);
    expect(plays.filter((src) => src.endsWith("crow.ogg"))).toHaveLength(2);
    expect(onTowerCue).toHaveBeenCalledOnce();
    expect(onBeatEnd).not.toHaveBeenCalled();
  });

  it("stops at the end for a host that does not follow endings", async () => {
    const onEnd = vi.fn();
    render(player({ timeline: loop, onEnd }));
    await pass(5000);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(picturesOn()).toEqual([["b", 1]]);
  });

  it("goes to the named beat over the last picture, with the ambience going on", async () => {
    const onTimeline = vi.fn();
    render(show("t.intro", { onTimeline }));
    await pass(1200);
    expect(onTimeline.mock.calls.map(([now]) => now?.id)).toEqual(["t.intro", "t.loop"]);
    expect(document.querySelector("[data-held]")?.getAttribute("data-asset-id")).toBe("img-c");
    const [[clip, opacity] = []] = picturesOn();
    expect(clip).toBe("a");
    expect(opacity).toBeGreaterThan(0.2);
    expect(opacity).toBeLessThan(0.8);
    await pass(700);
    expect(audio("wind.ogg")).toHaveLength(1);
    expect(playing.size).toBe(1);
  });

  it("follows the ending of the beat it goes to, and ends once", async () => {
    const onBeatEnd = vi.fn();
    const onBeatStart = vi.fn();
    render(show("t.last", { onBeatEnd, onBeatStart }));
    await pass(1500);
    expect(onBeatEnd).not.toHaveBeenCalled();
    expect(caption()).toBe("The road is closed.");
    await pass(3000);
    expect(onBeatEnd).toHaveBeenCalledExactlyOnceWith("t.last");
    expect(onBeatStart).toHaveBeenCalledExactlyOnceWith("t.last");
  });

  it("gives way to a new beat at once", async () => {
    const view = render(show("t.loop"));
    await pass(2500);
    view.rerender(show("t.still"));
    await pass(100);
    expect(picturesOn()).toEqual([["c", 1]]);
    await pass(5000);
    expect(picturesOn()).toEqual([["c", 1]]);
  });

  it("joins where the beat is by now, and passes no Tower clip again", async () => {
    const onTowerCue = vi.fn();
    const onBeatStart = vi.fn();
    // One second of the intro, one whole loop, and 1.6 s into the next.
    render(show("t.intro", { onTowerCue, onBeatStart }, 1000 + 2000 + 1600));
    await pass(200);
    expect(picturesOn()).toEqual([["b", 1]]);
    expect(onTowerCue).not.toHaveBeenCalled();
    expect(onBeatStart).not.toHaveBeenCalled();
  });

  it("adds the time a late page took to load", async () => {
    loads = { "b.webp": "never" };
    render(show("t.end", {}, 0));
    await pass(PRELOAD_MS + 100);
    expect(caption()).toBeUndefined();
  });

  it("says that a beat of steps starts at once", async () => {
    const onBeatStart = vi.fn();
    render(show("img-a", { onBeatStart }));
    await pass(20);
    expect(onBeatStart).toHaveBeenCalledExactlyOnceWith("img-a");
  });
});

describe("dynamic foe compositing (#1410)", () => {
  const foeAssets: Record<string, RuntimeAsset> = {
    ...assets,
    "foe-wight": atom("image", "wight.png", {
      foeEffects: [
        {
          kind: "glow",
          place: { x: 0.4, y: 0.15, width: 0.2, height: 0.1 },
          color: "#66ffcc",
          strength: 1,
          speed: 1,
        },
      ],
    }),
    "foe-skeleton": atom("image", "skeleton.png", {
      foeEffects: [{ kind: "aura", color: "#9988ff", strength: 0.9, speed: 1 }],
    }),
    "t.tomb": beat(
      4000,
      {
        ...picture("a", 0, 4000),
        ref: "img-stack",
        foeSlot: {
          anchor: { x: 0.5, y: 0.88 },
          scale: 0.75,
          over: 1,
          tint: { color: "#1c2838", strength: 0.45, brightness: 0.85, contrast: 1.1 },
        },
      },
      bed("ambience", "wind", 0, 4000),
    ),
    "t.cave": beat(4000, {
      ...picture("b", 0, 4000),
      ref: "img-b",
      foeSlot: {
        anchor: { x: 0.42, y: 0.9 },
        scale: 0.65,
        tint: { color: "#3d2614", strength: 0.35, brightness: 0.95, contrast: 1 },
      },
    }),
    "t.living-foe": beat(
      4000,
      {
        ...picture("a", 0, 4000),
        ref: "img-stack",
        foeSlot: { anchor: { x: 0.5, y: 0.88 }, scale: 0.75, over: 2 },
      },
      { id: "v1", track: "visual", picture: "a", kind: "mist" },
    ),
  };
  const foeLib = { ...library, assets: foeAssets };

  it("renders the same transparent foe across two environments with alpha-masked tint and foreground stack img after carrier", async () => {
    const view = render(
      <TimelinePlayer
        timeline={foeAssets["t.tomb"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "wight", ref: "foe-wight" }}
      />,
    );
    await pass(60);
    const pic = view.container.querySelector(".stage-picture");
    // Direct children: back <img>, mid <img>, .stage-foe-carrier (after index 1), front <img>!
    const children = [...(pic?.children ?? [])];
    expect(children.map((el) => el.tagName)).toEqual(["IMG", "IMG", "DIV", "IMG"]);
    expect(children[2]?.getAttribute("data-composite-layer")).toBe("foe-stack");

    const tint = view.container.querySelector<HTMLElement>("[data-foe-tint]");
    expect(tint?.getAttribute("data-foe-tint")).toBe("#1c2838");
    expect(tint?.style.maskImage).toContain("/p/wight.png");
    const foeImg = view.container.querySelector<HTMLImageElement>(".stage-foe-image");
    expect(foeImg?.getAttribute("src")).toBe("/p/wight.png");
    expect(foeImg?.style.filter).toBe("brightness(0.85) contrast(1.1)");
    expect(view.container.querySelector("[data-composite-layer='foe-shadow']")).not.toBeNull();
    expect(view.container.querySelector("[data-foe-effect='glow']")).not.toBeNull();

    // Switch to Cave environment with the same wight file -> different tint & anchor!
    view.rerender(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "wight", ref: "foe-wight" }}
      />,
    );
    await pass(60);
    expect(view.container.querySelector(".stage-foe-image")?.getAttribute("src")).toBe(
      "/p/wight.png",
    );
    expect(view.container.querySelector("[data-foe-tint]")?.getAttribute("data-foe-tint")).toBe(
      "#3d2614",
    );
  });

  it("hides shadow, foe, and foe-effects when foe is omitted, invalid, or fails to load", async () => {
    const onError = vi.fn();
    const view = render(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "wight", ref: "foe-wight" }}
        onError={onError}
      />,
    );
    await pass(60);
    expect(view.container.querySelector("[data-composite-layer='foe']")).not.toBeNull();

    // Omitting foe removes shadow, foe, and effects cleanly.
    view.rerender(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={undefined}
        onError={onError}
      />,
    );
    await pass(40);
    expect(view.container.querySelector("[data-composite-layer='foe']")).toBeNull();
    expect(view.container.querySelector("[data-composite-layer='foe-shadow']")).toBeNull();
    expect(view.container.querySelector("[data-composite-layer='foe-effects']")).toBeNull();

    // Invalid ref reports STAGE_ASSET and leaves zero shadow/effects.
    view.rerender(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "bad", ref: "snd-wind" }}
        onError={onError}
      />,
    );
    await pass(40);
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("not image"),
      "STAGE_ASSET",
      "bad",
    );
    expect(view.container.querySelector("[data-composite-layer='foe-shadow']")).toBeNull();

    // Broken foe image reports STAGE_PICTURE and hides shadow + effects.
    loads = { "skeleton.png": "error" };
    view.rerender(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "broken-foe", ref: "foe-skeleton" }}
        onError={onError}
      />,
    );
    await pass(60);
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("skeleton.png"),
      "STAGE_PICTURE",
      "broken-foe",
    );
    expect(view.container.querySelector("[data-composite-layer='foe']")).toBeNull();
    expect(view.container.querySelector("[data-composite-layer='foe-shadow']")).toBeNull();
    expect(view.container.querySelector("[data-composite-layer='foe-effects']")).toBeNull();
  });

  it("clamps foe carrier to index 0 on GPU-less living picture fallback and marks reducedMotion", async () => {
    const view = render(
      <TimelinePlayer
        timeline={foeAssets["t.living-foe"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        reducedMotion
        foe={{ id: "wight", ref: "foe-wight" }}
      />,
    );
    await pass(60);
    // Living picture renders 1 fallback <img> in jsdom; over=2 clamps to 0 so carrier still mounts!
    expect(view.container.querySelector("[data-composite-layer='foe-stack']")).not.toBeNull();
    expect(
      view.container.querySelector("[data-foe-effect='glow']")?.getAttribute("data-reduced-motion"),
    ).toBe("true");
  });

  it("swaps foe mid-beat without restarting audio beds or resetting the timeline clock", async () => {
    const times: number[] = [];
    const view = render(
      <TimelinePlayer
        timeline={foeAssets["t.tomb"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "wight", ref: "foe-wight" }}
        onTime={(ms) => times.push(ms)}
      />,
    );
    await pass(300);
    const windPlaysBefore = plays.filter((src) => src.endsWith("wind.ogg")).length;
    const clockBefore = times.at(-1) ?? 0;
    expect(clockBefore).toBeGreaterThan(100);

    view.rerender(
      <TimelinePlayer
        timeline={foeAssets["t.tomb"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "skeleton", ref: "foe-skeleton" }}
        onTime={(ms) => times.push(ms)}
      />,
    );
    await pass(200);
    expect(view.container.querySelector(".stage-foe-image")?.getAttribute("src")).toBe(
      "/p/skeleton.png",
    );
    // Audio bed did NOT restart and clock moved monotonically forward.
    expect(plays.filter((src) => src.endsWith("wind.ogg")).length).toBe(windPlaysBefore);
    expect(times.at(-1) ?? 0).toBeGreaterThan(clockBefore);
  });

  it("holds the outgoing beat's foe on handover even when beat and foe change together (and with cameraMoves off)", async () => {
    // Keep the next beat's picture loading so HeldPicture stays visible during handover.
    loads = { "b.webp": "never" };
    const view = render(
      <StagePlayer
        library={foeLib}
        beat={{ id: "tomb", ref: "t.tomb" }}
        foe={{ id: "wight", ref: "foe-wight" }}
        cameraMoves={false}
      />,
    );
    await pass(120);
    expect(view.container.querySelector(".stage-foe-image")?.getAttribute("src")).toBe(
      "/p/wight.png",
    );

    // Change BOTH beat and foe in the exact same rerender -> HeldPicture must keep wight, NOT skeleton or undefined!
    view.rerender(
      <StagePlayer
        library={foeLib}
        beat={{ id: "cave", ref: "t.cave" }}
        foe={{ id: "skeleton", ref: "foe-skeleton" }}
        cameraMoves={false}
      />,
    );
    await pass(40);
    const held = view.container.querySelector("[data-held]");
    expect(held).not.toBeNull();
    expect(held?.querySelector(".stage-foe-image")?.getAttribute("src")).toBe("/p/wight.png");
  });

  it("scales DOM foe-effect opacity by strength and kind base opacity (including strength: 0 and reducedMotion)", async () => {
    const scaledAssets: Record<string, RuntimeAsset> = {
      ...foeAssets,
      "foe-scaled": atom("image", "wight.png", {
        foeEffects: [
          { kind: "smoke", strength: 0, speed: 1 },
          { kind: "smoke", strength: 1, speed: 1 },
          { kind: "aura", strength: 1, speed: 1 },
        ],
      }),
    };
    const view = render(
      <TimelinePlayer
        timeline={scaledAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={{ ...foeLib, assets: scaledAssets }}
        playing
        reducedMotion
        foe={{ id: "scaled", ref: "foe-scaled" }}
      />,
    );
    await pass(60);
    const effects = [...view.container.querySelectorAll<HTMLElement>("[data-foe-effect]")];
    expect(effects).toHaveLength(3);
    // strength: 0 -> opacity 0; smoke at 1 -> 0.5; aura at 1 -> 0.45.
    expect(effects[0]?.style.opacity).toBe("0");
    expect(effects[0]?.style.getPropertyValue("--foe-effect-opacity")).toBe("0");
    expect(effects[1]?.style.opacity).toBe("0.5");
    expect(effects[1]?.style.getPropertyValue("--foe-effect-opacity")).toBe("0.5");
    expect(effects[2]?.style.opacity).toBe("0.45");
    expect(effects[2]?.style.getPropertyValue("--foe-effect-opacity")).toBe("0.45");
  });

  it("clamps foe carrier to index 0 on late-stack fallback and in HeldPicture handover, and wakes loop on late foe swap after beat end", async () => {
    // Late stack layer `front.webp` forces whole-painting fallback (1 rendered <img>) even with over=2.
    loads = { "front.webp": "never", "b.webp": "never" };
    const overTwoAssets: Record<string, RuntimeAsset> = {
      ...foeAssets,
      "t.over2": beat(1000, {
        ...picture("a", 0, 1000),
        ref: "img-stack",
        foeSlot: { anchor: { x: 0.5, y: 0.88 }, scale: 0.75, over: 2 },
      }),
    };
    const overTwoLib = { ...foeLib, assets: overTwoAssets };
    const view = render(
      <StagePlayer
        library={overTwoLib}
        beat={{ id: "tomb", ref: "t.over2" }}
        foe={{ id: "wight", ref: "foe-wight" }}
      />,
    );
    await pass(PRELOAD_MS + 100);
    // Whole-painting fallback renders 1 <img> + clamped foe carrier at index 0.
    const pic = view.container.querySelector(".stage-picture");
    expect(pic?.querySelectorAll(":scope > img")).toHaveLength(1);
    expect(pic?.querySelector("[data-composite-layer='foe-stack']")).not.toBeNull();

    // Hand over to next beat while whole-painting fallback is active -> HeldPicture clamps over=2 to 0 too!
    view.rerender(
      <StagePlayer library={overTwoLib} beat={{ id: "cave", ref: "t.cave" }} foe={undefined} />,
    );
    await pass(40);
    const held = view.container.querySelector("[data-held]");
    expect(held?.querySelectorAll(":scope > img")).toHaveLength(1);
    expect(held?.querySelector(".stage-foe-image")?.getAttribute("src")).toBe("/p/wight.png");

    // Verify a foe swapped after a beat has ended and rested still wakes the draw loop and repaints.
    loads = {};
    const rafSpy = vi.spyOn(globalThis, "requestAnimationFrame");
    const shortView = render(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={undefined}
      />,
    );
    // Let the 4s beat finish and its RAF loop rest past BED_FADE_MS.
    await pass(4000 + BED_FADE_MS + 200);
    const rafCallsBefore = rafSpy.mock.calls.length;
    shortView.rerender(
      <TimelinePlayer
        timeline={foeAssets["t.cave"] as Extract<RuntimeAsset, { type: "timeline" }>}
        library={foeLib}
        playing
        foe={{ id: "wight", ref: "foe-wight" }}
      />,
    );
    await pass(60);
    expect(rafSpy.mock.calls.length).toBeGreaterThan(rafCallsBefore);
    expect(shortView.container.querySelector(".stage-foe-image")?.getAttribute("src")).toBe(
      "/p/wight.png",
    );
    rafSpy.mockRestore();
  });
});
