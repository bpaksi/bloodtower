"use client";

import { useEffect, useState } from "react";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * Silent, seamless drifting mist over the title screen painting (#686).
 *
 * - Pure CSS (`translate3d` on 200%-wide tiled ribbons, 62s and 84s cycles), so there is no
 *   WebGL context to lose and zero per-frame main-thread work.
 * - Sits in the lower sky and valley only, capped below 0.35 opacity.
 * - Redraws the tower cutout (`/landing/bats/tower-mask.png`) directly above the mist and below
 *   the window-glow layers, keeping the tower and lit windows pixel-identical.
 * - Under `prefers-reduced-motion: reduce`, renders nothing at all (no mist element in the DOM).
 * - Pauses CSS animations while `document.hidden` is true.
 */
export function TitleMist() {
  const [motionOk, setMotionOk] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION);
    const syncMotion = () => setMotionOk(!query.matches);
    syncMotion();
    query.addEventListener("change", syncMotion);
    return () => query.removeEventListener("change", syncMotion);
  }, []);

  useEffect(() => {
    if (!motionOk) return;
    const syncVisibility = () => setPaused(document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, [motionOk]);

  if (!motionOk) return null;

  return (
    <>
      <div
        className="bt-title-mist"
        aria-hidden="true"
        data-title-mist=""
        data-paused={paused ? "true" : "false"}
      >
        <div className="bt-title-mist-layer bt-title-mist-layer--far" />
        <div className="bt-title-mist-layer bt-title-mist-layer--near" />
      </div>
      <div className="bt-title-mist-tower" aria-hidden="true" data-title-mist-tower="" />
    </>
  );
}
