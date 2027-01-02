import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SoundDialog } from "../../components/board/SoundDialog.tsx";
import { BoardAudio } from "./boardAudio.ts";
import { DEFAULT_LEVELS } from "./levels.ts";
import { previewRefused } from "./preview.ts";

/** #1517: a Test press plays a sample at its level, or says with a code why it did not. */

type Source = {
  onended: (() => void) | null;
  started: boolean;
  stopped: number;
  out: unknown;
};

const browser = (options: { fetchOk?: boolean; resumeOk?: boolean } = {}) => {
  const sources: Source[] = [];
  const gains: { gain: { value: number; target: number | null } }[] = [];
  class Context {
    state = "running";
    currentTime = 0;
    destination = {};
    createGain() {
      const node = {
        gain: {
          value: 1,
          target: null as number | null,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {},
          setTargetAtTime(value: number) {
            node.gain.target = value;
          },
        },
        connect() {},
        disconnect() {},
      };
      gains.push(node);
      return node;
    }
    createBufferSource() {
      const source = {
        onended: null as (() => void) | null,
        started: false,
        stopped: 0,
        out: null as unknown,
        buffer: null,
        loop: false,
        connect(node: unknown) {
          source.out = node;
        },
        start() {
          source.started = true;
        },
        stop() {
          source.stopped += 1;
        },
      };
      sources.push(source);
      return source;
    }
    resume() {
      return options.resumeOk === false
        ? Promise.reject(new Error("not allowed"))
        : Promise.resolve();
    }
    decodeAudioData() {
      return Promise.resolve({ length: 48_000, sampleRate: 48_000 });
    }
  }
  vi.stubGlobal("window", {
    AudioContext: Context,
    location: { protocol: "http:", host: "127.0.0.1:9", pathname: "/" },
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).endsWith("/log")
      ? { ok: true }
      : {
          ok: options.fetchOk !== false,
          status: 404,
          arrayBuffer: async () => new ArrayBuffer(8),
        },
  );
  return { sources, gains };
};

const started = async (levels = DEFAULT_LEVELS) => {
  const audio = new BoardAudio(levels, "http://host");
  audio.unlock();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return audio;
};

afterEach(() => vi.unstubAllGlobals());

describe("a Test press in TV levels", () => {
  it("plays the sample with the beds turned down, and brings them back when it ends", async () => {
    const { sources, gains } = browser();
    const audio = await started();
    const result = await audio.test("ambient");
    expect(result.ok).toBe(true);
    const sample = sources.at(-1);
    expect(sample?.started).toBe(true);
    const turnedDown = () => gains.filter((node) => node.gain.target === 0);
    // The ambient and music loops, not the levels or the sample's own gain.
    expect(turnedDown()).toHaveLength(2);
    expect(turnedDown()).not.toContain(sample?.out);
    sample?.onended?.();
    if (result.ok) await result.ended;
    expect(turnedDown()).toHaveLength(0);
  });

  it("stops the sample before it when pressed again", async () => {
    const { sources } = browser();
    const audio = await started();
    await audio.test("music");
    const first = sources.at(-1);
    await audio.test("voice");
    expect(first?.stopped).toBe(2);
  });

  it("says why there is no sample: muted, at 0%, not loaded, or refused", async () => {
    browser();
    const muted = await started();
    muted.setMuted(true);
    expect(await muted.test("music")).toEqual({ ok: false, code: "BT-PREVIEW-MUTED" });

    browser();
    const zero = await started({ ...DEFAULT_LEVELS, voice: 0 });
    expect(await zero.test("voice")).toEqual({ ok: false, code: "BT-PREVIEW-ZERO" });

    browser({ fetchOk: false });
    const missing = await started();
    expect(await missing.test("music")).toEqual({ ok: false, code: "BT-PREVIEW-LOAD" });

    browser({ resumeOk: false });
    const refused = await started();
    expect(await refused.test("music")).toEqual({ ok: false, code: "BT-PREVIEW-BLOCKED" });
  });

  it("brings the beds back when the sample that replaces a playing one fails", async () => {
    for (const [fault, code] of [
      [{ fetchOk: false }, "BT-PREVIEW-LOAD"],
      [{ resumeOk: false }, "BT-PREVIEW-BLOCKED"],
    ] as const) {
      const options: { fetchOk?: boolean; resumeOk?: boolean } = {};
      const { gains } = browser(options);
      const audio = await started();
      const turnedDown = () => gains.filter((node) => node.gain.target === 0);
      await audio.test("ambient");
      expect(turnedDown()).toHaveLength(2);
      // Another channel's file, so the host is asked again.
      Object.assign(options, fault);
      expect(await audio.test("music")).toEqual({ ok: false, code });
      expect(turnedDown()).toHaveLength(0);
    }
  });

  it("plays nothing when the sound is muted or the level set to 0% while the sample loads", async () => {
    // The third column counts the gains sent to 0: the mute itself sends the master there.
    for (const [change, code, silenced] of [
      [(audio: BoardAudio) => audio.setMuted(true), "BT-PREVIEW-MUTED", 1],
      [
        (audio: BoardAudio) => audio.setLevels({ ...DEFAULT_LEVELS, music: 0 }),
        "BT-PREVIEW-ZERO",
        0,
      ],
    ] as const) {
      const { sources, gains } = browser();
      const audio = await started();
      const before = sources.length;
      const pending = audio.test("music");
      change(audio);
      expect(await pending).toEqual({ ok: false, code });
      expect(sources).toHaveLength(before);
      expect(gains.filter((node) => node.gain.target === 0)).toHaveLength(silenced);
    }
  });

  it("has no sample before a browser can make sound", async () => {
    browser();
    const audio = new BoardAudio(DEFAULT_LEVELS, "http://host");
    expect(await audio.test("music")).toEqual({ ok: false, code: "BT-PREVIEW-NO-AUDIO" });
  });
});

describe("the TV levels dialog", () => {
  const draw = (preview: ReturnType<typeof previewRefused> | null) =>
    renderToStaticMarkup(
      createElement(SoundDialog, {
        levels: DEFAULT_LEVELS,
        preview,
        onLevelChange() {},
        onTest() {},
        onRestoreDefaults() {},
        onContinue() {},
      }),
    );

  it("offers Restore defaults, and shows a refused Test with its code", () => {
    expect(draw(null)).toContain("Restore defaults");
    expect(draw(null)).not.toContain("data-preview-status");
    const html = draw(previewRefused("music", "BT-PREVIEW-HOST"));
    expect(html).toContain('role="alert"');
    expect(html).toContain("BT-PREVIEW-HOST");
  });
});
