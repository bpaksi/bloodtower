import type { BattleScene } from "bloodtower-protocols";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blowOf } from "../../components/board/HitCue.tsx";

const logs = vi.hoisted(() => [] as { level: string; code: string }[]);
vi.mock("../pageLog.ts", () => ({
  reportPageLog: async (row: { level: string; code: string }) => void logs.push(row),
}));
const board = vi.hoisted(() => ({ cues: 0, works: true, context: {} as unknown }));
vi.mock("./storyAudio.tsx", () => ({
  storyBoardAudio: () => ({
    playCue: (schedule: (context: unknown, out: unknown) => void) => {
      if (!board.works) return false;
      board.cues += 1;
      schedule(board.context, {});
      return true;
    },
  }),
}));

import { HIT_SOUND_LOST, hitGain, playHitCue } from "./hitCue.ts";

/* The blow of a round (#1403): once, on the TV, at the board's level, and every failure is logged. */

const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
};
const started: { rate: number; gain: number }[] = [];
const context = () => {
  const source = { buffer: null, playbackRate: { value: 1 }, connect: () => {}, start: () => {} };
  const gain = { gain: { value: 1 }, connect: () => {} };
  source.start = () =>
    void started.push({ rate: source.playbackRate.value, gain: gain.gain.value });
  return {
    decodeAudioData: async () => ({}),
    createBufferSource: () => source,
    createGain: () => gain,
    createBiquadFilter: () => ({ type: "", frequency: { value: 0 }, connect: () => {} }),
  };
};

afterEach(() => {
  vi.unstubAllGlobals();
  logs.length = 0;
  started.length = 0;
  board.cues = 0;
  board.works = true;
});

const open = (ok = true) => {
  board.context = context();
  vi.stubGlobal("window", { localStorage: undefined });
  vi.stubGlobal("fetch", async () => ({
    ok,
    status: 404,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
};

describe("the hit sound", () => {
  it("follows the board's level, steps back under a voice, and is nothing when muted", async () => {
    expect(hitGain("won", 0.5, false)).toBeCloseTo(0.45);
    expect(hitGain("won", 1, true)).toBeLessThan(hitGain("won", 1, false) / 2);
    open();
    playHitCue("won", 0, false);
    expect(board.cues).toBe(0);
  });

  it("logs a file that is not there, and asks for it again at the next blow", async () => {
    open(false);
    playHitCue("won", 1, false);
    await settle();
    expect(logs).toMatchObject([{ level: "error", code: HIT_SOUND_LOST }]);
    open();
    playHitCue("lost", 1, false);
    await settle();
    expect(started).toHaveLength(1);
    playHitCue("won", 1, false);
    await settle();
    expect(started[1]?.rate).toBeGreaterThan(started[0]?.rate ?? 9);
  });

  it("logs a browser with no audio", () => {
    open();
    board.works = false;
    playHitCue("won", 1, false);
    expect(logs).toHaveLength(1);
  });
});

describe("the blow on show", () => {
  const scene = (beat: object | null) =>
    ({
      battleId: "b",
      beat: beat && { round: 2, heroId: null, ...beat },
    }) as unknown as BattleScene;

  it("is one key a round, by who struck", () => {
    expect(blowOf(scene({ kind: "round-won", cut: 2 }))).toEqual({
      key: "b-round-won-2",
      kind: "won",
    });
    expect(blowOf(scene({ kind: "round-lost", heroId: "hero-a" }))?.kind).toBe("lost");
    expect(blowOf(scene({ kind: "round-lost", swept: [{ heroId: "hero-a", hit: 1 }] }))?.kind).toBe(
      "lost",
    );
  });

  it("is none when nobody was hit: a Falter, a Howl, any other beat, or no beat", () => {
    expect(blowOf(scene({ kind: "round-lost" }))).toBeNull();
    expect(blowOf(scene({ kind: "round-lost", heroId: "hero-a", regrown: 2 }))).toBeNull();
    expect(blowOf(scene({ kind: "victory" }))).toBeNull();
    expect(blowOf(scene(null))).toBeNull();
  });
});
