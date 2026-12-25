// What a beat lit goes back to what was there before the beat, also around a sequence that stays lit.
import type { TowerCommand } from "@dark-tower/pack-core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createBeatLights,
  createClipLane,
  createMockTower,
  createStateStore,
  createTowerRecords,
  createTowerSession,
} from "./runtime.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const light = (position: string): TowerCommand => ({
  capabilityId: "lighting.set",
  params: { ledge: [{ position, style: "on" }] },
});
const TURN: TowerCommand = {
  capabilityId: "lighting.sequence",
  params: { sequence: "rotationAllDrums" },
};

it("puts out a light that a beat lit before a turning sequence", async () => {
  const mock = createMockTower();
  const session = createTowerSession({ createAdapter: () => mock.adapter });
  void session.connect();
  await vi.advanceTimersByTimeAsync(3000);
  void session.calibrate();
  await vi.advanceTimersByTimeAsync(20_000);
  const log = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const tower = createClipLane({
    session,
    records: createTowerRecords(createStateStore()),
    clientId: "test",
  });
  const beats = createBeatLights({ tower, log });
  const lit = () =>
    [...(tower.lights() ?? [])].flatMap(([name, now]) => (now === "off" ? [] : [name]));
  // One light from before the beat, which stays.
  void tower.playClip("lighting.set", { ...light("southwest").params }, () => undefined, log);
  await vi.advanceTimersByTimeAsync(1000);
  expect(lit()).toEqual(["ledge/southwest"]);
  for (const command of [light("northeast"), TURN, light("northwest"), TURN, light("southeast")]) {
    void beats.inTurn(async () => {
      await beats.sendClip(command, () => undefined);
    });
    await vi.advanceTimersByTimeAsync(1000);
  }
  void beats.inTurn(() => beats.putBack(() => true));
  await vi.advanceTimersByTimeAsync(3000);
  expect(lit()).toEqual(["ledge/southwest"]);
  expect(beats.lit()).toBe(false);
  expect(log.error).not.toHaveBeenCalled();
  void session.close();
  await vi.advanceTimersByTimeAsync(3000);
});
