// The drawing of the Tower and the Tower itself say the same (#1340): each light and each style, from the
// piece the desk writes, through the command it stands for, to the lights the Tower holds.
import { TOWER_SEQUENCES, towerPieceSchema } from "@dark-tower/pack-core";
import { validateCommand } from "@dark-tower/tower";
import {
  createClipLane,
  createMockTower,
  createStateStore,
  createTowerRecords,
  createTowerSession,
} from "@dark-tower/tower/runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Assets, BeatTimeline } from "./beat-timeline.ts";
import {
  commandOf,
  cueName,
  LIGHTS,
  lightName,
  lightsAt,
  lightsFrom,
  litBy,
  STYLES,
  sequenceName,
} from "./tower-pieces.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("lights on the Tower exactly what was clicked, for all 24 lights and every style", async () => {
  const mock = createMockTower();
  const session = createTowerSession({ createAdapter: () => mock.adapter });
  void session.connect();
  await vi.advanceTimersByTimeAsync(3000);
  void session.calibrate();
  await vi.advanceTimersByTimeAsync(20_000);
  const lane = createClipLane({
    session,
    records: createTowerRecords(createStateStore()),
    clientId: "test",
  });
  const log = { debug: () => {}, warn: () => {}, error: () => {} };
  expect(LIGHTS).toHaveLength(24);
  for (const [i, name] of LIGHTS.entries()) {
    // Every style meets every kind of light, and one round covers them all.
    const style = STYLES[i % STYLES.length] ?? "on";
    const rest = LIGHTS.filter((other) => other !== name).map((other) => [other, "off"] as const);
    const piece = towerPieceSchema.parse({
      kind: "lights",
      lights: lightsFrom(new Map([[name, style], ...rest])),
    });
    const command = commandOf(piece, 2);
    if (!command) throw new Error("no command");
    expect(validateCommand(command.capabilityId, command.params).ok).toBe(true);
    const sent = lane.playClip(command.capabilityId, { ...command.params }, () => undefined, log);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await sent).toBe("ok");
    const held = lane.lights();
    expect(held?.get(name as never), `${name} ${style}`).toBe(style);
    expect([...(held ?? [])].filter(([, now]) => now !== "off")).toHaveLength(
      style === "off" ? 0 : 1,
    );
  }
  void session.close();
  await vi.advanceTimersByTimeAsync(3000);
});

it("reads back the lights it wrote, and leaves out a group with none", () => {
  const lit = new Map([
    ["doorway/top/north", "on"],
    ["base/bottom/west", "flicker"],
  ] as const);
  const lights = lightsFrom(lit);
  expect(lights).toEqual({
    doorway: [{ level: "top", position: "north", style: "on" }],
    base: [{ position: { side: "west", level: "bottom" }, style: "flicker" }],
  });
  expect(new Map(litBy(lights))).toEqual(lit);
});

it("shows what the beat lights at a moment, and nothing after a clip's end", () => {
  const assets = {
    red: {
      type: "atomic",
      kind: "tower_cue",
      tower: { kind: "lights", lights: { ledge: [{ position: "northeast", style: "on" }] } },
    },
    idle: { type: "atomic", kind: "tower_cue", tower: { kind: "lights", sequence: "dungeonIdle" } },
    howl: { type: "atomic", kind: "tower_cue", tower: { kind: "sound", sound: 74 } },
  } as unknown as Assets;
  const clip = (id: string, startMs: number, durationMs: number) =>
    ({ id, track: "tower", ref: id, startMs, durationMs }) as const;
  const timeline: BeatTimeline = {
    type: "timeline",
    durationMs: 10_000,
    clips: [clip("red", 1000, 2000), clip("howl", 1500, 1000), clip("idle", 3000, 2000)],
  };
  const at = (ms: number) => lightsAt(timeline, assets, ms);
  expect(at(500)).toBeNull();
  expect(at(1600)).toEqual({ lights: new Map([["ledge/northeast", "on"]]) });
  expect(at(3000)).toEqual({ sequence: "dungeonIdle" });
  expect(at(5000)).toBeNull();
});

it("has plain words for every light, cue and sequence", () => {
  expect(new Set(LIGHTS.map(lightName)).size).toBe(24);
  expect(lightName("base/bottom/west")).toBe("Base bottom, west");
  expect(sequenceName("angryStrobe01")).toBe("Angry strobe 1");
  expect(new Set(TOWER_SEQUENCES.map(sequenceName)).size).toBe(TOWER_SEQUENCES.length);
  expect(
    cueName({ kind: "lights", lights: { ledge: [{ position: "northeast", style: "breathe" }] } }),
  ).toBe("1 ledge light. Breathe");
});
