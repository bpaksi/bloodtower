// @vitest-environment jsdom
import type { Presentation, RuntimeAsset } from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DUCK_GAIN, VISUAL_STEP_MS } from "./controller.ts";
import type { StageLibrary } from "./plan.ts";
import { MOUTH_FRAME_MS } from "./portrait.ts";
import { BED_FADE_MS, StagePlayer, TRANSITION_MS } from "./StagePlayer.tsx";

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
  moods: { angry: { portrait: pool("mara-angry") } },
};

const assets: Record<string, RuntimeAsset> = {
  "hall-img": { type: "atomic", kind: "image", file: "img/hall.png" },
  "crypt-img": { type: "atomic", kind: "image", file: "img/crypt.png" },
  "hall-or-crypt": pool("hall-img", "crypt-img"),
  "hall-amb": { type: "atomic", kind: "ambient", file: "audio/hall.ogg" },
  theme: { type: "atomic", kind: "music", file: "audio/theme.ogg" },
  "mara-hello": { type: "atomic", kind: "voice", file: "vo/hello.ogg" },
  "hello-cap": { type: "atomic", kind: "caption", text: "Welcome, travellers." },
  "red-flash": { type: "atomic", kind: "tower_cue", cue: "flash-red" },
  "mara-calm": { type: "atomic", kind: "portrait", file: "p/calm.png" },
  "mara-angry": { type: "atomic", kind: "portrait", file: "p/angry.png" },
  "mara-mouths": { type: "atomic", kind: "mouth_set", file: "p/mouths.png" },
  "mara-anchor": { type: "atomic", kind: "image", file: "p/anchor.png" },
  "mara-greets": {
    type: "composite",
    layers: {
      speaker: { character: "mara", mood: "angry" },
      voice: "mara-hello",
      tower_cue: "red-flash",
    },
  },
  "mara-shrugs": { type: "composite", layers: { speaker: { character: "mara", mood: "sad" } } },
  arrival: {
    type: "chain",
    steps: [
      { ref: "hall-img", transition: "cut" },
      { ref: "mara-greets", transition: "crossfade" },
      { ref: "hello-cap", transition: "wait" },
    ],
    ambient: "hall-amb",
    music: "theme",
  },
  timed: {
    type: "chain",
    steps: [
      { ref: "hall-img", transition: "cut", durationMs: 500 },
      { ref: "crypt-img", transition: "crossfade", durationMs: 500 },
    ],
  },
  // Steps shorter than TRANSITION_MS, so a second crossfade starts inside the first one's window.
  quick: {
    type: "chain",
    steps: [
      { ref: "hall-img", transition: "cut", durationMs: 300 },
      { ref: "crypt-img", transition: "crossfade", durationMs: 300 },
      { ref: "hall-img", transition: "crossfade", durationMs: 300 },
    ],
  },
  "door-sfx": { type: "atomic", kind: "sfx", file: "sfx/door.ogg" },
};

const library = {
  assets,
  characters: { mara: { presentation: mara } },
  resolveUrl: (file: string) => `/packs/test/${file}`,
};

const audio = (channel: string) =>
  document.querySelector<HTMLAudioElement>(`audio[data-channel="${channel}"]`);
const backdrop = () =>
  document.querySelector<HTMLImageElement>('[data-channel="backdrop"] img[data-current]');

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

const flush = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe("StagePlayer", () => {
  it("shows the backdrop and starts the beds of a beat", () => {
    render(
      <StagePlayer
        library={library}
        beat={{ id: "building.enter", ref: "arrival" }}
        autoAdvance={false}
      />,
    );
    expect(backdrop()?.getAttribute("src")).toBe("/packs/test/img/hall.png");
    expect(audio("ambient")?.getAttribute("src")).toBe("/packs/test/audio/hall.ogg");
    expect(audio("music")?.getAttribute("src")).toBe("/packs/test/audio/theme.ogg");
  });

  it("keeps the backdrop and beds up when the next beat resolves to zero assets", () => {
    const { rerender } = render(
      <StagePlayer
        library={library}
        beat={{ id: "building.enter", ref: "arrival" }}
        autoAdvance={false}
      />,
    );
    rerender(
      <StagePlayer library={library} beat={{ id: "dungeon.listen.quiet" }} autoAdvance={false} />,
    );
    expect(backdrop()?.getAttribute("src")).toBe("/packs/test/img/hall.png");
    expect(audio("ambient")).not.toBeNull();
    expect(document.querySelector("[data-stage-player]")?.getAttribute("data-beat")).toBe(
      "dungeon.listen.quiet",
    );
  });

  it("fades out the beds an exit beat closes", () => {
    const { rerender } = render(
      <StagePlayer
        library={library}
        beat={{ id: "building.enter", ref: "arrival" }}
        autoAdvance={false}
      />,
    );
    rerender(<StagePlayer library={library} beat={{ id: "building.leave" }} autoAdvance={false} />);
    expect(audio("ambient")?.getAttribute("data-status")).toBe("fading-out");
    flush(BED_FADE_MS + 100);
    expect(audio("ambient")).toBeNull();
    expect(audio("music")).toBeNull();
    expect(backdrop()).not.toBeNull();
  });

  it("steps a chain with the preview control: crossfade, speaker, then a held caption", () => {
    const onTowerCue = vi.fn();
    render(
      <StagePlayer
        library={library}
        beat={{ id: "building.enter", ref: "arrival" }}
        autoAdvance={false}
        controls
        onTowerCue={onTowerCue}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    const speaker = document.querySelector('[data-channel="stage"] [data-character="mara"]');
    expect(speaker?.getAttribute("data-mood")).toBe("angry");
    expect(document.querySelector('[data-channel="stage"]')?.getAttribute("data-transition")).toBe(
      "crossfade",
    );
    expect(onTowerCue).toHaveBeenCalledWith("flash-red");

    fireEvent.click(screen.getByRole("button", { name: "Step" }));
    expect(screen.getByText("Welcome, travellers.")).toBeTruthy();
    expect(document.querySelector('[data-character="mara"]')).not.toBeNull();
    expect(document.querySelector('[data-channel="stage"]')?.getAttribute("data-transition")).toBe(
      "hold",
    );
  });

  it("auto-advances a timed chain and crossfades the backdrop", () => {
    const onBeatEnd = vi.fn();
    render(
      <StagePlayer library={library} beat={{ id: "x", ref: "timed" }} onBeatEnd={onBeatEnd} />,
    );
    expect(backdrop()?.getAttribute("src")).toBe("/packs/test/img/hall.png");
    flush(500);
    expect(backdrop()?.getAttribute("src")).toBe("/packs/test/img/crypt.png");
    expect(
      document.querySelector('[data-channel="backdrop"] img[data-leaving]')?.getAttribute("src"),
    ).toBe("/packs/test/img/hall.png");
    flush(TRANSITION_MS);
    expect(document.querySelector('[data-channel="backdrop"] img[data-leaving]')).toBeNull();
    flush(500);
    expect(onBeatEnd).toHaveBeenCalledWith("x");
  });

  it("ducks the beds while the voice plays and lets the voice end advance the chain", () => {
    render(<StagePlayer library={library} beat={{ id: "building.enter", ref: "arrival" }} />);
    flush(VISUAL_STEP_MS);
    expect(audio("voice")?.getAttribute("src")).toBe("/packs/test/vo/hello.ogg");
    flush(BED_FADE_MS);
    expect(audio("ambient")?.volume).toBeCloseTo(DUCK_GAIN, 2);
    expect(audio("music")?.volume).toBeCloseTo(DUCK_GAIN, 2);
    const voice = audio("voice");
    if (voice === null) throw new Error("no voice element");
    fireEvent.ended(voice);
    flush(BED_FADE_MS);
    expect(audio("ambient")?.volume).toBeCloseTo(1, 2);
    expect(screen.getByText("Welcome, travellers.")).toBeTruthy();
  });

  it("moves the mouth frame on the anchor while the voice plays", () => {
    render(
      <StagePlayer library={library} beat={{ id: "b", ref: "mara-greets" }} autoAdvance={false} />,
    );
    const mouth = () => document.querySelector('[data-channel="stage"] [data-mouth-frame]');
    expect(mouth()?.getAttribute("data-anchor")).toBe("mara-anchor");
    const frames = new Set<string | null | undefined>();
    for (let i = 0; i < 8; i++) {
      flush(MOUTH_FRAME_MS);
      frames.add(mouth()?.getAttribute("data-mouth-frame"));
    }
    expect(frames.size).toBeGreaterThan(1);
    const voice = audio("voice");
    if (voice === null) throw new Error("no voice element");
    fireEvent.ended(voice);
    expect(mouth()?.getAttribute("data-mouth-frame")).toBe("0");
  });

  it("renders the mood portrait and falls back to the default for a missing mood", () => {
    const { rerender } = render(
      <StagePlayer library={library} beat={{ id: "b", ref: "mara-greets" }} autoAdvance={false} />,
    );
    const portrait = () =>
      document.querySelector<HTMLImageElement>("[data-character] img[data-portrait]");
    expect(portrait()?.getAttribute("src")).toBe("/packs/test/p/angry.png");
    rerender(
      <StagePlayer library={library} beat={{ id: "b", ref: "mara-shrugs" }} autoAdvance={false} />,
    );
    expect(portrait()?.getAttribute("src")).toBe("/packs/test/p/calm.png");
    expect(document.querySelector("[data-character]")?.getAttribute("data-mood-fallback")).toBe(
      "true",
    );
  });

  it("lets the preview simulate a mood and mute the beds", () => {
    render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "mara-greets" }}
        autoAdvance={false}
        controls
      />,
    );
    fireEvent.change(screen.getByLabelText("Mood"), { target: { value: "" } });
    expect(document.querySelector("[data-character] img[data-portrait]")?.getAttribute("src")).toBe(
      "/packs/test/p/calm.png",
    );
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(screen.getByRole("button", { name: "Unmute" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(audio("voice")?.muted).toBe(true);
  });

  it("replays a beat when its key changes and auditions the next pool variant", () => {
    const onBeatEnd = vi.fn();
    const { rerender } = render(
      <StagePlayer library={library} beat={{ id: "quiet", key: 1 }} onBeatEnd={onBeatEnd} />,
    );
    rerender(
      <StagePlayer library={library} beat={{ id: "quiet", key: 2 }} onBeatEnd={onBeatEnd} />,
    );
    expect(onBeatEnd).toHaveBeenCalledTimes(2);

    rerender(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "hall-or-crypt" }}
        autoAdvance={false}
        controls
      />,
    );
    const first = backdrop()?.getAttribute("src");
    fireEvent.click(screen.getByRole("button", { name: "Next variant" }));
    expect(backdrop()?.getAttribute("src")).not.toBe(first);
  });

  it("reports a missing asset through onError", () => {
    const onError = vi.fn();
    render(<StagePlayer library={library} beat={{ id: "b", ref: "nope" }} onError={onError} />);
    expect(onError).toHaveBeenCalledWith(
      "stage-player: asset `nope` is not in the pack.",
      "STAGE_ASSET",
    );
  });

  it("reports a voice that fails mid-play and ends its line: beds restore, mouth closes, chain advances", () => {
    const onError = vi.fn();
    render(
      <StagePlayer
        library={library}
        beat={{ id: "building.enter", ref: "arrival" }}
        onError={onError}
      />,
    );
    flush(VISUAL_STEP_MS);
    flush(BED_FADE_MS);
    expect(audio("ambient")?.volume).toBeCloseTo(DUCK_GAIN, 2);
    const voice = audio("voice");
    if (voice === null) throw new Error("no voice element");
    Object.defineProperty(voice, "error", { value: { code: 3, message: "bad frame" } });
    fireEvent.error(voice);
    expect(onError).toHaveBeenCalledWith(
      "stage-player: voice `mara-hello` failed (STAGE_MEDIA_DECODE): bad frame",
      "STAGE_MEDIA_DECODE",
    );
    flush(BED_FADE_MS);
    expect(audio("ambient")?.volume).toBeCloseTo(1, 2);
    expect(screen.getByText("Welcome, travellers.")).toBeTruthy();
    expect(document.querySelector("[data-mouth-frame]")?.getAttribute("data-mouth-frame")).toBe(
      "0",
    );
  });

  it("reports a bed that fails, and stops listening once unmounted", () => {
    const onError = vi.fn();
    const { unmount } = render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "arrival" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    const ambient = audio("ambient");
    if (ambient === null) throw new Error("no ambient element");
    fireEvent.error(ambient);
    expect(onError).toHaveBeenCalledWith(
      "stage-player: ambient `hall-amb` failed (STAGE_MEDIA_UNKNOWN)",
      "STAGE_MEDIA_UNKNOWN",
    );
    unmount();
    fireEvent.error(ambient);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("reports an sfx that fails", () => {
    const onError = vi.fn();
    render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "door-sfx" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    const sfx = audio("sfx");
    if (sfx === null) throw new Error("no sfx element");
    Object.defineProperty(sfx, "error", { value: { code: 2 } });
    fireEvent.error(sfx);
    expect(onError).toHaveBeenCalledWith(
      "stage-player: sfx `door-sfx` failed (STAGE_MEDIA_NETWORK)",
      "STAGE_MEDIA_NETWORK",
    );
  });

  it("gives a crossfade that starts inside another's window its full window", () => {
    render(<StagePlayer library={library} beat={{ id: "x", ref: "quick" }} />);
    const leaving = () =>
      document.querySelector('[data-channel="backdrop"] img[data-leaving]')?.getAttribute("src");
    flush(300);
    expect(leaving()).toBe("/packs/test/img/hall.png");
    flush(300);
    // The second crossfade began at 600ms; the first one's timer (due at 700ms) must not end it.
    flush(150);
    expect(leaving()).toBe("/packs/test/img/crypt.png");
    flush(TRANSITION_MS);
    expect(leaving()).toBeUndefined();
  });

  /**
   * A `play()` that stays pending until the element is paused, then rejects the way a browser
   * does. jsdom plays nothing, so it stands in for the media element.
   */
  const interruptiblePlay = () => {
    const pending = new Map<HTMLMediaElement, (reason: unknown) => void>();
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      return new Promise<void>((_resolve, reject) => pending.set(this, reject));
    });
    vi.mocked(HTMLMediaElement.prototype.pause).mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      pending.get(this)?.(
        new DOMException("The play() request was interrupted by a call to pause().", "AbortError"),
      );
      pending.delete(this);
    });
  };
  const settlePlays = () =>
    act(async () => {
      await Promise.resolve();
    });

  it("treats a play() that unmounting interrupts as recovery, not an error", async () => {
    interruptiblePlay();
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const onError = vi.fn();
    const { unmount } = render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "arrival" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    unmount();
    await settlePlays();
    expect(onError).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledWith(expect.stringContaining("hall-amb"));
  });

  it("treats a play() that a preview switch interrupts as recovery", async () => {
    interruptiblePlay();
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const onError = vi.fn();
    const player = (key: number) => (
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "door-sfx", key }}
        onError={onError}
        autoAdvance={false}
      />
    );
    const { rerender } = render(player(1));
    const first = audio("sfx");
    rerender(player(2));
    await settlePlays();
    expect(audio("sfx")).not.toBe(first);
    expect(onError).not.toHaveBeenCalled();
  });

  it("keeps the line playing through StrictMode's double-run of its effects", async () => {
    interruptiblePlay();
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const onError = vi.fn();
    render(
      <StrictMode>
        <StagePlayer
          library={library}
          beat={{ id: "b", ref: "mara-greets" }}
          onError={onError}
          autoAdvance={false}
        />
      </StrictMode>,
    );
    await settlePlays();
    expect(onError).not.toHaveBeenCalled();
    const mouth = () => document.querySelector("[data-mouth-frame]");
    const frames = new Set<string | null | undefined>();
    for (let i = 0; i < 8; i++) {
      flush(MOUTH_FRAME_MS);
      frames.add(mouth()?.getAttribute("data-mouth-frame"));
    }
    expect(frames.size).toBeGreaterThan(1);
  });

  it("treats a play() cut off because its element left the document as recovery", async () => {
    let interrupt: (reason: unknown) => void = () => undefined;
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          interrupt = reject;
        }),
    );
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    const onError = vi.fn();
    render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "door-sfx" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    // The browser can reject before the player's own teardown has run.
    audio("sfx")?.remove();
    interrupt(new DOMException("The media was removed from the document.", "AbortError"));
    await settlePlays();
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports an interrupted play() on a sound that is still on the stage", async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(() =>
      Promise.reject(new DOMException("interrupted by a new load request", "AbortError")),
    );
    const onError = vi.fn();
    render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "door-sfx" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    await settlePlays();
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("interrupted by a new load request"),
      "STAGE_MEDIA_PLAY",
    );
  });

  it("reports a real playback failure that arrives after unmounting", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    const onError = vi.fn();
    const { unmount } = render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "door-sfx" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    unmount();
    fail(new DOMException("no supported source", "NotSupportedError"));
    await settlePlays();
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("no supported source"),
      "STAGE_MEDIA_PLAY",
    );
  });

  it("reports a media element that will not play", async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(() =>
      Promise.reject(new Error("NotAllowedError")),
    );
    const onError = vi.fn();
    render(
      <StagePlayer
        library={library}
        beat={{ id: "b", ref: "arrival" }}
        onError={onError}
        autoAdvance={false}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(onError).toHaveBeenCalledWith(
      expect.stringContaining("NotAllowedError"),
      "STAGE_MEDIA_PLAY",
    );
  });

  it("pauses and resumes a timeline beat when paused toggles (#1365)", async () => {
    const raf = vi.spyOn(globalThis, "requestAnimationFrame").mockReturnValue(42);
    const caf = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => undefined);
    const tlLibrary: StageLibrary = {
      assets: {
        pic: { type: "atomic", kind: "image", file: "pic.webp" },
        loop: {
          type: "timeline",
          durationMs: 4000,
          clips: [{ id: "p1", track: "picture", ref: "pic", startMs: 0, durationMs: 4000 }],
          ending: { kind: "loop" },
        },
      },
      characters: {},
    };
    const { container, rerender } = render(
      <StagePlayer library={tlLibrary} beat={{ id: "shell.play", ref: "loop" }} paused />,
    );
    expect(container.querySelector("[data-stage-player]")?.getAttribute("data-paused")).toBe(
      "true",
    );
    expect(raf).not.toHaveBeenCalled();

    rerender(
      <StagePlayer library={tlLibrary} beat={{ id: "shell.play", ref: "loop" }} paused={false} />,
    );
    expect(container.querySelector("[data-stage-player]")?.getAttribute("data-paused")).toBeNull();
    // Advance past PRELOAD_MS so the timeline starts in jsdom where Image.onload doesn't fire.
    await act(async () => {
      vi.advanceTimersByTime(4500);
    });
    expect(raf).toHaveBeenCalled();

    rerender(<StagePlayer library={tlLibrary} beat={{ id: "shell.play", ref: "loop" }} paused />);
    expect(container.querySelector("[data-stage-player]")?.getAttribute("data-paused")).toBe(
      "true",
    );
    expect(caf).toHaveBeenCalledWith(42);
    raf.mockRestore();
    caf.mockRestore();
  });
});
