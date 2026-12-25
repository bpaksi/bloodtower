import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";
import { compilePack } from "@dark-tower/pack-core/compiler";
import { namedLights } from "@dark-tower/tower/runtime";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { createStageTower, type StageTower } from "../core/stageTower.ts";
import { createHostLogger, type LogEntry } from "../log/hostLog.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { readCompiledPack } from "../pack/runtime.ts";
import { type BloodtowerTower, createBloodtowerTower } from "./host.ts";

// A beat's Tower clips on the real command lane, over the mock Tower and the library.

const WORKSHOP = resolve(import.meta.dirname, "../../../../../packs/workshop");
let dir: string;
let campfire: RuntimePack;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bt-beat-clips-"));
  cpSync(FIXTURE_PACKS_DIR, join(dir, "packs"), { recursive: true });
  await compilePack({ sourceDir: WORKSHOP, outDir: join(dir, "packs") });
  const { pack } = readCompiledPack(join(dir, "packs", "workshop"), "workshop");
  if (!pack) throw new Error("The workshop pack did not compile.");
  campfire = pack.manifest;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let tower: BloodtowerTower;
let stage: StageTower;
let state: ShellState;
let sent: { at: number; id: string; params: Record<string, unknown> }[];
let lines: LogEntry[];
let log: ReturnType<typeof createHostLogger>;
let from: number;

beforeEach(async () => {
  vi.useFakeTimers();
  log = createHostLogger({ dataDir: dir, mirror: false });
  lines = [];
  log.subscribe((entry) => lines.push(entry));
  const real = createBloodtowerTower({ mock: true });
  sent = [];
  tower = {
    ...real,
    playClip: async (id, params, gate, towerLog) =>
      real.playClip(
        id,
        params,
        (lights) => {
          const why = gate(lights);
          if (why === undefined) sent.push({ at: Date.now() - from, id, params });
          return why;
        },
        towerLog,
      ),
  };
  for (const id of ["tower.connect", "tower.calibrate"]) {
    const call = tower.runCapability(id, {}, log);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await call).toBe("ok");
  }
  state = {
    towerLinked: true,
    towerWithout: false,
    towerChoice: "with",
    enter: null,
    reconnect: null,
    pause: null,
    facing: { kingdom: "N", confirmed: true },
    tower: tower.snapshot(),
    keptVolume: 1,
    screen: "play",
    sessionEnded: false,
  } as unknown as ShellState;
  stage = createStageTower({
    tower,
    state: () => state,
    gameId: () => "game-1",
    delayMs: () => 0,
    now: () => Date.now(),
    log,
  });
  from = Date.now();
});
afterEach(async () => {
  const closed = tower.close();
  await vi.advanceTimersByTimeAsync(60_000);
  await closed;
  vi.useRealTimers();
});

let seq = 0;
const play = (manifest: RuntimePack, timeline: string) => {
  seq += 1;
  stage.begin({ seq, beat: "space.arrive", timeline, manifest, picks: {} }, ["space.arrive"]);
  stage.started(seq);
  from = Date.now();
};
const pack = (assets: Record<string, object>): RuntimePack =>
  ({ id: "test", assets: assets as Record<string, RuntimeAsset> }) as unknown as RuntimePack;
const clip = (id: string, ref: string, startMs: number, durationMs: number) => ({
  id,
  track: "tower",
  ref,
  startMs,
  durationMs,
});
const north = (style: string) => ({
  type: "atomic",
  kind: "tower_cue",
  tower: {
    kind: "lights",
    lights: { doorway: [{ position: "north", level: "top", style }] },
  },
});
const errors = () => lines.filter((line) => line.level === "error" || line.level === "warn");

describe("a beat on the command lane (#1325)", () => {
  it("the campfire plays its wolves and its doorways at 3 s, and the lights go back", async () => {
    play(campfire, "beat.campfire");
    await vi.advanceTimersByTimeAsync(2_990);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.map(({ id }) => id)).toEqual(["sound.play-stateful", "lighting.set"]);
    expect(sent[0]).toMatchObject({ at: 3_000, params: { soundIndex: 74, volume: 1 } });
    // Behind the sound: its answer, and the 250 ms the Tower gets between two commands.
    expect(sent[1]?.at).toBeLessThan(3_500);
    expect(tower.lights()?.get("doorway/top/north")).toBe("flicker");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toHaveLength(3);
    expect([...(tower.lights()?.values() ?? [])].every((style) => style === "off")).toBe(true);
    expect(errors()).toEqual([]);
  });

  it("a still picture, a sound and a light at 2 s and a camera move at 5 s: those two, once", async () => {
    const still = pack({
      still: {
        type: "timeline",
        durationMs: 8_000,
        clips: [
          { id: "p", track: "picture", ref: "any", startMs: 0, durationMs: 8_000 },
          clip("s", "wolves", 2_000, 1_000),
          clip("l", "lit", 2_000, 6_000),
          {
            id: "c",
            track: "camera",
            picture: "p",
            startMs: 5_000,
            durationMs: 3_000,
            move: "drift-right",
          },
        ],
        ending: { kind: "loop" },
      },
      wolves: { type: "atomic", kind: "tower_cue", tower: { kind: "sound", sound: 74 } },
      lit: north("on"),
    });
    play(still, "still");
    // Another TV, or the same one after a refresh, says it again.
    stage.started(seq);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sent.map(({ id }) => id)).toEqual([
      "sound.play-stateful",
      "lighting.set",
      "lighting.set",
    ]);
    expect(sent[0]?.at).toBe(2_000);
    expect(errors()).toEqual([]);
  });

  it("lights that change nothing do not hold a cue behind them for 30 s", async () => {
    const same = pack({
      same: {
        type: "timeline",
        durationMs: 4_000,
        clips: [clip("a", "off", 500, 400), clip("b", "lit", 1_000, 1_000)],
      },
      off: north("off"),
      lit: north("on"),
    });
    play(same, "same");
    await vi.advanceTimersByTimeAsync(500);
    const cue = tower.runCapability("sound.play-stateful", { soundIndex: 37, volume: 1 }, log);
    let answered = -1;
    void cue.then(() => {
      answered = Date.now() - from;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answered).toBeGreaterThan(0);
    expect(answered).toBeLessThan(900);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent.map(({ params }) => [...namedLights(params).values()])).toEqual([["on"], ["off"]]);
    expect(errors()).toEqual([]);
  });

  it("a calibration waits until the command before it has ended", async () => {
    play(campfire, "beat.campfire");
    await vi.advanceTimersByTimeAsync(3_600);
    const before = state;
    state = { ...state, reconnect: { step: "calibrating" } as never };
    stage.afterStep(before, state, true);
    await vi.advanceTimersByTimeAsync(0);
    const calibrated = stage.settled().then(() => tower.runCapability("tower.calibrate", {}, log));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await calibrated).toBe("ok");
    expect(sent.map(({ id }) => id)).toEqual([
      "sound.play-stateful",
      "lighting.set",
      "lighting.set",
    ]);
    expect(errors()).toEqual([]);
  });

  it("a sequence that stays lit is put out, and its silence is no warning", async () => {
    const turning = pack({
      turning: { type: "timeline", durationMs: 4_000, clips: [clip("a", "turn", 500, 1_000)] },
      turn: {
        type: "atomic",
        kind: "tower_cue",
        tower: { kind: "lights", sequence: "rotationAllDrums" },
      },
    });
    play(turning, "turning");
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sent.map(({ id }) => id)).toEqual(["lighting.sequence", "lighting.all-off"]);
    expect(errors()).toEqual([]);
  });

  it("a Tower that goes is no failure of the clip", async () => {
    play(campfire, "beat.campfire");
    await vi.advanceTimersByTimeAsync(2_000);
    await tower.close();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toEqual([]);
    expect(errors().map((line) => line.code)).not.toContain("tower-command-failed");
  });
});
