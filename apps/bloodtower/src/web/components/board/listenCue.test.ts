import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LISTEN_PAN,
  LISTEN_START_MS,
  LISTEN_WAKE_MS,
  playListen,
  scheduleListen,
} from "./TombBoard.tsx";

const reported = vi.hoisted(() => vi.fn());
vi.mock("../../lib/pageLog.ts", () => ({ reportPageLog: reported }));
vi.mock("../../lib/audio/packedLine.ts", () => ({ packedFileUrl: () => "http://host/clue" }));

/** #1408: the clue comes from its door, and its caption waits for it. */

const node = () => ({ connect: vi.fn(), gain: { value: 1 }, pan: { value: 0 } });

const audioContext = (canPan = true) => {
  const source = { ...node(), buffer: null, start: vi.fn(), stop: vi.fn() } as {
    onended?: () => void;
    start: () => void;
    stop: () => void;
    connect: () => void;
  };
  const gain = node();
  const panner = node();
  const context = {
    createBufferSource: () => source,
    createGain: () => gain,
    decodeAudioData: async () => ({ duration: 1 }),
    ...(canPan ? { createStereoPanner: () => panner } : {}),
  } as unknown as BaseAudioContext;
  return { context, source, gain, panner };
};

const heard = { direction: "left", sound: "snd.listen-trap", serial: 1 } as const;

beforeEach(() => {
  vi.useFakeTimers();
  reported.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new ArrayBuffer(8))),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a listen's sound", () => {
  it.each([
    ["left", -0.6],
    ["ahead", 0],
    ["right", 0.6],
  ] as const)("pans %s to %d", (direction, pan) => {
    const { context, panner, gain } = audioContext();
    const out = node() as unknown as AudioNode;
    scheduleListen(context, out, {} as AudioBuffer, direction, 0.5);
    expect(LISTEN_PAN[direction]).toBe(pan);
    expect(panner.pan.value).toBe(pan);
    expect(gain.gain.value).toBe(0.5);
    expect(panner.connect).toHaveBeenCalledWith(out);
  });

  it("plays unpanned where the browser cannot pan", () => {
    const { context, gain, source } = audioContext(false);
    const out = node() as unknown as AudioNode;
    scheduleListen(context, out, {} as AudioBuffer, "right", 1);
    expect(gain.connect).toHaveBeenCalledWith(out);
    expect(source.start).toHaveBeenCalled();
  });
});

describe("a listen's caption", () => {
  it("shows at once on a muted TV, and nothing plays", () => {
    const done = vi.fn();
    const playCue = vi.fn();
    playListen(heard, 0, done, { playCue });
    expect(done).toHaveBeenCalledOnce();
    expect(playCue).not.toHaveBeenCalled();
    expect(reported).not.toHaveBeenCalled();
  });

  it("waits for the clue to end", async () => {
    const { context, source } = audioContext();
    const done = vi.fn();
    playListen(heard, 1, done, {
      playCue: (schedule) => {
        schedule(context as AudioContext, node() as unknown as AudioNode);
        return true;
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(source.start).toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    source.onended?.();
    expect(done).toHaveBeenCalledOnce();
  });

  it("shows at once when the browser rejects the start, and does not log it twice", () => {
    const done = vi.fn();
    playListen(heard, 1, done, {
      playCue: (_schedule, refused) => {
        refused?.();
        return true;
      },
    });
    expect(done).toHaveBeenCalledOnce();
    expect(reported).not.toHaveBeenCalled();
  });

  it("shows and logs when the audio never wakes", async () => {
    const done = vi.fn();
    playListen(heard, 1, done, { playCue: () => true });
    await vi.advanceTimersByTimeAsync(LISTEN_WAKE_MS);
    expect(done).toHaveBeenCalledOnce();
    expect(reported).toHaveBeenCalledWith(expect.objectContaining({ level: "error" }));
  });

  it("starts each replay's sound", async () => {
    const { context, source } = audioContext();
    const started = vi.fn();
    const audio = {
      playCue: (schedule: (context: AudioContext, out: AudioNode) => void) => {
        schedule(context as AudioContext, node() as unknown as AudioNode);
        return true;
      },
    };
    for (let listen = 0; listen < 2; listen += 1) {
      playListen(heard, 1, vi.fn(), audio, started);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(source.start).toHaveBeenCalledTimes(2);
    expect(started).toHaveBeenCalledTimes(2);
  });

  it("is dropped with its clue when the party moves on", async () => {
    const done = vi.fn();
    playListen(heard, 1, done, { playCue: () => true })();
    await vi.advanceTimersByTimeAsync(LISTEN_START_MS);
    expect(done).not.toHaveBeenCalled();
    expect(reported).not.toHaveBeenCalled();
  });
});
