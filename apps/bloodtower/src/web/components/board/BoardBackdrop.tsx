"use client";

import type { BackgroundBeatId } from "@dark-tower/pack-core";
import { useEffect, useRef, useState } from "react";
import { ShellBackdrop, useShellBackdrop } from "./ShellBackdrop.tsx";

export type TowerGlowState = "dim" | "flare" | "ready";

/**
 * Which background the TV's startup screens show (#878, #1331):
 * - Disconnected → `"dim"`
 * - Disconnected → connected → `"flare"`, whose beat flares once and goes on into the idle one
 * - Already connected on mount → `"ready"`
 * - Connected → disconnected → `"dim"`
 * - `undefined`, before the host has answered, changes nothing. A page that loads again with the Tower
 *   connected goes straight to `"ready"`.
 */
export const nextTowerGlowState = (
  wasConnected: boolean | undefined,
  isConnected: boolean | undefined,
  current: TowerGlowState,
): TowerGlowState => {
  if (isConnected === undefined) return current;
  if (!isConnected) return "dim";
  if (wasConnected === false) return "flare";
  return current === "dim" ? "ready" : current;
};

export const GLOW_BEATS: Readonly<Record<TowerGlowState, BackgroundBeatId>> = {
  dim: "shell.waiting",
  flare: "shell.connected",
  ready: "shell.idle",
};

/**
 * The background of the TV's startup screens: a beat of the base pack for each state of the Dark
 * Tower's connection. It only shows. It never sends the Tower anything.
 */
export function BoardBackdrop({ towerConnected }: { towerConnected: boolean | undefined }) {
  const [glowState, setGlowState] = useState<TowerGlowState>(() =>
    towerConnected ? "ready" : "dim",
  );
  const prevConnectedRef = useRef(towerConnected);

  useEffect(() => {
    const prev = prevConnectedRef.current;
    prevConnectedRef.current = towerConnected ?? prev;
    setGlowState((current) => nextTowerGlowState(prev, towerConnected, current));
  }, [towerConnected]);

  const beat = GLOW_BEATS[glowState];
  const shell = useShellBackdrop(beat);
  return (
    <div className="bt-board-backdrop" aria-hidden="true" data-tower-glow={glowState}>
      <ShellBackdrop shell={shell} beat={beat} />
    </div>
  );
}
