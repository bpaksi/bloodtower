import type { LogPayload } from "bloodtower-protocols";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPageLogSocket } from "../pageLog.ts";
import { BoardAudio } from "./boardAudio.ts";
import { DEFAULT_LEVELS } from "./levels.ts";
import { moodFile, SIGNATURE } from "./tracks.ts";

let clearSocket: (() => void) | undefined;

afterEach(() => {
  clearSocket?.();
  clearSocket = undefined;
  vi.unstubAllGlobals();
});

const stubAudioContext = () => {
  const param = () => ({
    value: 1,
    setValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  });
  const gain = () => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() });
  class FakeAudioContext {
    state: AudioContextState = "running";
    currentTime = 0;
    destination = {};
    createGain = vi.fn(gain);
    createBufferSource = vi.fn();
    decodeAudioData = vi.fn();
    resume = vi.fn(async () => {});
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
  }
  vi.stubGlobal("window", {
    AudioContext: FakeAudioContext,
    location: { pathname: "/board", origin: "http://localhost:3000" },
    setTimeout: globalThis.setTimeout,
  });
};

describe("signature audio routes (#1363)", () => {
  it("loads signature bed, soft motif, and sting from the base pack", () => {
    expect(SIGNATURE.bed).toEqual({
      url: "/packs/base/audio/signature-bed.m4a",
      frames: 5_472_000,
    });
    expect(SIGNATURE.soft).toEqual({ url: "/packs/base/audio/motif-soft.m4a" });
    expect(SIGNATURE.sting).toEqual({ url: "/packs/base/audio/motif-sting.m4a" });
  });

  it("keeps story pack moods under /packs/<id>/audio/", () => {
    expect(moodFile("test", "startup")?.url).toBe("/packs/test/audio/startup-ambient.m4a");
    expect(moodFile(null, "startup")).toBeUndefined();
  });

  it("logs audio-unavailable and stays silent when base-pack signature audio returns 404", async () => {
    stubAudioContext();
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        fetched.push(url);
        return new Response("", { status: 404 });
      }),
    );
    const logged: LogPayload[] = [];
    clearSocket = setPageLogSocket((entry) => {
      logged.push(entry);
      return true;
    });

    const audio = new BoardAudio(DEFAULT_LEVELS, "http://host");
    audio.unlock();
    audio.play(SIGNATURE.sting, "voice", 2);
    await new Promise((done) => setTimeout(done, 0));
    await new Promise((done) => setTimeout(done, 0));

    expect(fetched).toContain("http://host/packs/base/audio/signature-bed.m4a");
    expect(fetched).toContain("http://host/packs/base/audio/motif-sting.m4a");
    expect(logged.some((entry) => entry.code === "audio-unavailable")).toBe(true);
    expect(audio.ambientPlaying).toBe(false);
  });
});
