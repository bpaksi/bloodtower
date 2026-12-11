"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";
import { BOARD_WINDOW_MASK_URL, WINDOW_GLOWS } from "./boardWindowMask.ts";

export type TowerGlowState = "dim" | "flare" | "ready";

/** Duration of the one-shot tower-ready flare before settling into candle flicker. */
export const TOWER_FLARE_MS = 1200;

/**
 * Pure transition helper for the `/board` window glow (#878):
 * - Disconnected → `"dim"`
 * - Disconnected → connected → `"flare"` (one-shot tower-ready signal)
 * - Already connected on mount → `"ready"`
 * - Connected → disconnected → `"dim"`
 */
export const nextTowerGlowState = (
  wasConnected: boolean,
  isConnected: boolean,
  current: TowerGlowState,
): TowerGlowState => {
  if (!isConnected) return "dim";
  if (!wasConnected) return "flare";
  return current === "dim" ? "ready" : current;
};

/**
 * The Story board's permanent landing-painting backdrop with the four stepped `.bt-window-glow`
 * layers (#878, R3-UI-02). Holds dim while the Dark Tower is disconnected, flares once when the
 * tower connects, and then settles into the candle flicker. Under `prefers-reduced-motion: reduce`,
 * CSS holds a static dim/bright opacity step with no animation.
 */
export function BoardBackdrop({ towerConnected = false }: { towerConnected?: boolean }) {
  const [glowState, setGlowState] = useState<TowerGlowState>(() =>
    towerConnected ? "ready" : "dim",
  );
  const prevConnectedRef = useRef(towerConnected);

  useEffect(() => {
    const prev = prevConnectedRef.current;
    prevConnectedRef.current = towerConnected;
    setGlowState((current) => nextTowerGlowState(prev, towerConnected, current));
  }, [towerConnected]);

  useEffect(() => {
    if (glowState !== "flare") return;
    const timer = window.setTimeout(() => setGlowState("ready"), TOWER_FLARE_MS);
    return () => window.clearTimeout(timer);
  }, [glowState]);

  return (
    <div
      className="bt-board-backdrop"
      aria-hidden="true"
      data-tower-glow={glowState}
      style={{ "--bt-window-mask": `url("${BOARD_WINDOW_MASK_URL}")` } as CSSProperties}
    >
      {WINDOW_GLOWS.map((glow) => (
        <div
          key={glow.group}
          className="bt-window-glow"
          data-group={glow.group}
          aria-hidden="true"
          style={{
            backgroundImage: `url("${glow.url}")`,
            animationDuration: `${glow.durationS}s`,
            animationDelay: `${glow.delayS}s`,
          }}
        />
      ))}
    </div>
  );
}
