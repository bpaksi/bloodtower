import type { RuntimeAsset } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { planAsset, toStageTransition } from "./plan.ts";

const assets: Record<string, RuntimeAsset> = {
  "hall-img": { type: "atomic", kind: "image", file: "img/hall.png" },
  "crypt-img": { type: "atomic", kind: "image", file: "img/crypt.png" },
  "hall-amb": { type: "atomic", kind: "ambient", file: "audio/hall.ogg" },
  "hall-music": { type: "atomic", kind: "music", file: "audio/theme.ogg" },
  "mara-hello": { type: "atomic", kind: "voice", file: "vo/mara-hello.ogg" },
  "door-sfx": { type: "atomic", kind: "sfx", file: "sfx/door.ogg" },
  "hello-cap": { type: "atomic", kind: "caption", text: "Welcome, travellers." },
  "red-flash": { type: "atomic", kind: "tower_cue", cue: "flash-red" },
  "mara-greets": {
    type: "composite",
    layers: {
      backdrop: "hall-img",
      speaker: { character: "mara", mood: "angry" },
      voice: "mara-hello",
    },
  },
  "hall-or-crypt": {
    type: "pool",
    refs: ["hall-img", "crypt-img"],
    mode: "shuffle-bag",
    replace: false,
  },
  "empty-pool": { type: "pool", refs: [], mode: "shuffle-bag", replace: false },
  arrival: {
    type: "chain",
    steps: [
      { ref: "crypt-img", transition: "cut" },
      { ref: "mara-greets", transition: "crossfade", durationMs: 1200 },
      { ref: "hello-cap", transition: "wait" },
    ],
    ambient: "hall-amb",
    music: "hall-music",
  },
  outer: {
    type: "chain",
    steps: [
      { ref: "arrival", transition: "fade" },
      { ref: "door-sfx", transition: "cut" },
    ],
  },
  loop: { type: "chain", steps: [{ ref: "loop", transition: "cut" }] },
};

const lib = { assets };

describe("toStageTransition", () => {
  it("maps the pack's `wait` to `hold` and keeps the rest", () => {
    expect(toStageTransition("wait")).toBe("hold");
    expect(toStageTransition("cut")).toBe("cut");
    expect(toStageTransition("crossfade")).toBe("crossfade");
    expect(toStageTransition("fade")).toBe("fade");
  });
});

describe("planAsset", () => {
  it("gives a timeline whole, also when a pool draws it (#1294)", () => {
    const timeline = { type: "timeline" as const, durationMs: 1000, clips: [] };
    const assets = {
      t: timeline,
      p: { type: "pool" as const, refs: ["t"], mode: "random" as const, replace: false },
      c: { type: "chain" as const, steps: [{ ref: "t", transition: "cut" as const }] },
    };
    for (const ref of ["t", "p"]) {
      expect(planAsset({ assets }, ref)).toEqual({
        steps: [],
        timeline: { id: "t", timeline },
        issues: [],
      });
    }
    expect(planAsset({ assets }, "c").issues).toEqual([
      "stage-player: `t` is a timeline inside another asset.",
    ]);
  });

  it("turns each atomic kind into one step on its channel", () => {
    expect(planAsset(lib, "hall-img").steps).toEqual([
      { ref: "hall-img", transition: "cut", backdrop: { id: "hall-img", file: "img/hall.png" } },
    ]);
    expect(planAsset(lib, "hall-amb").steps[0]?.ambient).toEqual({
      id: "hall-amb",
      file: "audio/hall.ogg",
    });
    expect(planAsset(lib, "hall-music").steps[0]?.music?.id).toBe("hall-music");
    expect(planAsset(lib, "mara-hello").steps[0]?.voice?.id).toBe("mara-hello");
    expect(planAsset(lib, "door-sfx").steps[0]?.sfx?.id).toBe("door-sfx");
    expect(planAsset(lib, "hello-cap").steps[0]?.caption).toBe("Welcome, travellers.");
    expect(planAsset(lib, "red-flash").steps[0]?.towerCue).toEqual({
      id: "red-flash",
      cue: "flash-red",
    });
  });

  it("merges a composite's layers into one step", () => {
    const [step] = planAsset(lib, "mara-greets").steps;
    expect(step?.backdrop?.id).toBe("hall-img");
    expect(step?.voice?.id).toBe("mara-hello");
    expect(step?.speaker).toEqual({ character: "mara", mood: "angry" });
  });

  it("sequences a chain's steps in order with their transitions, durations and beds", () => {
    const { steps, issues } = planAsset(lib, "arrival");
    expect(issues).toEqual([]);
    expect(steps.map((s) => [s.ref, s.transition, s.durationMs])).toEqual([
      ["crypt-img", "cut", undefined],
      ["mara-greets", "crossfade", 1200],
      ["hello-cap", "hold", undefined],
    ]);
    expect(steps[0]?.ambient?.id).toBe("hall-amb");
    expect(steps[0]?.music?.id).toBe("hall-music");
    expect(steps[1]?.ambient).toBeUndefined();
  });

  it("inlines a nested chain, giving its first step the outer transition", () => {
    const { steps } = planAsset(lib, "outer");
    expect(steps.map((s) => [s.ref, s.transition])).toEqual([
      ["crypt-img", "fade"],
      ["mara-greets", "crossfade"],
      ["hello-cap", "hold"],
      ["door-sfx", "cut"],
    ]);
  });

  it("draws one ref from a pool; the variant changes the draw", () => {
    const a = planAsset(lib, "hall-or-crypt", { seed: "s", variant: 0 }).steps[0]?.backdrop?.id;
    const b = planAsset(lib, "hall-or-crypt", { seed: "s", variant: 1 }).steps[0]?.backdrop?.id;
    expect(new Set([a, b])).toEqual(new Set(["hall-img", "crypt-img"]));
  });

  it("gives an empty pool zero steps and no issue", () => {
    expect(planAsset(lib, "empty-pool")).toEqual({ steps: [], issues: [] });
  });

  it("reports a missing ref and a cycle as issues instead of throwing", () => {
    expect(planAsset(lib, "nope").issues).toEqual([
      "stage-player: asset `nope` is not in the pack.",
    ]);
    expect(planAsset(lib, "loop").issues).toEqual(["stage-player: asset `loop` refers to itself."]);
  });
});
