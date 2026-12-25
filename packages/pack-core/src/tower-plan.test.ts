import { describe, expect, it } from "vitest";
import type { RuntimeAsset } from "./assets.ts";
import { timelineSchema } from "./timeline.ts";
import { towerPlan } from "./tower-plan.ts";

const cue = (more: object) => ({ type: "atomic", kind: "tower_cue", ...more }) as RuntimeAsset;
const door = { doorway: [{ position: "north", level: "top", style: "on" }] };
const assets: Record<string, RuntimeAsset> = {
  bell: cue({ tower: { kind: "sound", sound: 7 } }),
  door: cue({ tower: { kind: "lights", lights: door } }),
  storm: cue({ tower: { kind: "lights", sequence: "angryStrobe01" } }),
  turn: cue({ tower: { kind: "drums", top: "north" } }),
  old: cue({ cue: "battle-flash" }),
  gone: cue({ cue: "no-such-word" }),
};
const plan = (clips: [string, number, number][], options = {}) =>
  towerPlan(
    timelineSchema.parse({
      type: "timeline",
      durationMs: 10_000,
      clips: clips.map(([ref, startMs, durationMs], i) => ({
        id: `${ref}-${i}`,
        track: "tower",
        row: 0,
        ref,
        startMs,
        durationMs,
      })),
    }),
    (id) => assets[id],
    { volume: 1, ...options },
  );
const short = (made: ReturnType<typeof plan>) =>
  made.steps.map((step) => [
    step.atMs,
    step.do === "send" ? step.command.capabilityId : "restore",
    step.clip,
  ]);

describe("what a beat sends to the Tower (#1325)", () => {
  it("plays a sound at the kept volume, and lights a light until its clip ends", () => {
    const made = plan([
      ["bell", 2000, 1000],
      ["door", 2000, 3000],
    ]);
    expect(made.steps).toEqual([
      {
        atMs: 2000,
        clip: "bell-0",
        do: "send",
        command: { capabilityId: "sound.play-stateful", params: { soundIndex: 7, volume: 1 } },
      },
      {
        atMs: 2000,
        clip: "door-1",
        do: "send",
        command: { capabilityId: "lighting.set", params: door },
      },
      { atMs: 5000, clip: "door-1", do: "restore" },
    ]);
  });

  it("leaves the lights to the next clip when that one takes over", () => {
    expect(
      short(
        plan([
          ["door", 0, 2000],
          ["storm", 2000, 1000],
          ["door", 6000, 1000],
        ]),
      ),
    ).toEqual([
      [0, "lighting.set", "door-0"],
      [2000, "lighting.sequence", "storm-1"],
      [3000, "restore", "storm-1"],
      [6000, "lighting.set", "door-2"],
      [7000, "restore", "door-2"],
    ]);
  });

  it("holds every step back by the TV delay", () => {
    const [plain, late] = [{}, { delayMs: 300 }].map((options) =>
      plan(
        [
          ["door", 1000, 1000],
          ["bell", 1500, 100],
        ],
        options,
      ).steps.map((step) => step.atMs),
    );
    expect(late).toEqual(plain?.map((ms) => ms + 300));
  });

  it("skips drums and words that stand for nothing, and plays an old word that does", () => {
    const made = plan([
      ["turn", 0, 100],
      ["gone", 200, 100],
      ["old", 400, 100],
    ]);
    expect(made.skipped).toEqual([
      { clip: "turn-0", why: "drums", ref: "turn" },
      { clip: "gone-1", why: "unknown", ref: "gone" },
    ]);
    expect(short(made)[0]).toEqual([400, "lighting.sequence", "old-2"]);
  });
});
