import { expect, it } from "vitest";
import type { ShellEffect } from "../../engine/loops/session/effects.ts";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { type EffectsContext, runShellEffects } from "./effects.ts";

it("a save does not wait for the lights of a beat; the Tower command after it does (#1325)", async () => {
  const done: string[] = [];
  let free = () => {};
  const lights = new Promise<void>((resolve) => {
    free = resolve;
  });
  const ctx = {
    store: { replaceAutosave: () => done.push("saved") },
    tower: {
      runCapability: async () => {
        done.push("tower");
        return "ok";
      },
    },
    onViewRefresh: () => done.push("shown"),
    beforeTower: () => lights,
  } as unknown as EffectsContext;
  const running = runShellEffects(
    { autosave: { gameId: "g", packId: "p" } } as unknown as ShellState,
    [
      { kind: "autosave-write" },
      { kind: "tower-command", capabilityId: "sound.play-stateful", params: {} },
    ] as unknown as ShellEffect[],
    ctx,
  );
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  expect(done).toEqual(["saved", "shown"]);
  free();
  await running;
  expect(done).toEqual(["saved", "shown", "tower"]);
});
