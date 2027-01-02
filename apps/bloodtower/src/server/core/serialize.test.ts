import { describe, expect, it } from "vitest";
import { initPlayState } from "../../engine/loops/chapter/playState.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import { initialShellState, type ShellState } from "../../engine/loops/session/state.ts";
import { stepShell } from "../../engine/loops/session/stepShell.ts";
import { deserializeShellState, serializeShellState } from "./serialize.ts";

describe("serializeShellState", () => {
  it("rehydrates the board graph after checkpoint JSON round-trip", () => {
    const state: ShellState = {
      ...initialShellState({ sessionId: "s1", seed: "checkpoint-seed" }),
      play: initPlayState("checkpoint-seed", PROVING_GROUNDS_PLAY),
    };
    const spaceId = state.play?.groups[0]?.spaceId;
    expect(spaceId).toBeTruthy();
    expect(state.play?.content.board.spaceById.size).toBeGreaterThan(10);

    const json = JSON.stringify(serializeShellState(state));
    expect(json).not.toContain('"spaceById":{}');

    const restored = deserializeShellState(
      JSON.parse(json) as ReturnType<typeof serializeShellState>,
    );
    expect(restored.play?.content.board.spaceById.size).toBe(
      state.play?.content.board.spaceById.size,
    );
    expect(restored.play?.content.board.spaceById.get(spaceId ?? "")).toMatchObject({
      id: spaceId,
    });
  });

  it("drops an open gear panel and keeps the tower volume", () => {
    const state: ShellState = {
      ...initialShellState({ sessionId: "s1", seed: "checkpoint-seed" }),
      towerVolume: 2,
      gearPanel: "volume",
      gearPaused: true,
      gearOwner: "device-a",
      gearOpens: 3,
    };
    const restored = deserializeShellState(serializeShellState(state));
    expect(restored.gearPanel).toBeNull();
    expect(restored.gearPaused).toBe(false);
    expect(restored.gearOwner).toBeNull();
    expect(restored.gearOpens).toBe(0);
    expect(restored.towerVolume).toBe(2);
  });

  it("preserves an explicit loud choice across restore without replaying a pending sample", () => {
    const state = initialShellState({ sessionId: "s", seed: "volume" });
    const restored = deserializeShellState(
      serializeShellState({
        ...state,
        towerVolume: 0,
        keptVolume: 0,
        sound: { pad: { phase: "levels", played: null, pending: 1 } },
      }),
    );
    expect(restored.keptVolume).toBe(0);
    expect(restored.sound).toEqual({});
    expect(deserializeShellState(serializeShellState(state)).keptVolume).toBeNull();
  });

  it("replays a logged settings Keep without a panel, a preview or another physical cue", () => {
    const state = initialShellState({ sessionId: "s1", seed: "gear-keep" });
    const restored = deserializeShellState(serializeShellState(state));
    const replay = stepShell(restored, {
      kind: "gear",
      v: 1,
      action: "keep-volume",
      deviceId: "pad",
      volume: 0,
    });
    expect(replay.state.keptVolume).toBe(0);
    expect(replay.effects.some((effect) => effect.kind === "tower-command")).toBe(false);
  });

  it("reads a pre-C2-11 checkpoint without drums as calibrated home (0, 0, 0)", () => {
    const state = initialShellState({ sessionId: "s1", seed: "old-save" });
    const serialized = serializeShellState(state) as Record<string, unknown>;
    delete serialized.drums;
    delete serialized.pieceCheck;
    delete serialized.unconfirmedPieces;
    const restored = deserializeShellState(
      serialized as unknown as ReturnType<typeof serializeShellState>,
    );
    expect(restored.drums).toEqual({ top: 0, middle: 0, bottom: 0 });
    expect(restored.pieceCheck).toBeNull();
    expect(restored.unconfirmedPieces).toEqual([]);
  });
});
