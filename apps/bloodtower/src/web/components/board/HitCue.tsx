"use client";

import type { BattleScene } from "bloodtower-protocols";
import { useEffect, useRef } from "react";
import { type HitKind, playHitCue, readyHitCue } from "../../lib/audio/hitCue.ts";

/** The blow on show: who struck, and a key of its own. Null for a round in which nobody was hit. */
export const blowOf = (scene: BattleScene): { key: string; kind: HitKind } | null => {
  const { beat } = scene;
  if (beat?.kind !== "round-won" && beat?.kind !== "round-lost") return null;
  const key = `${scene.battleId}-${beat.kind}-${beat.round}`;
  if (beat.kind === "round-won") return (beat.cut ?? 0) > 0 ? { key, kind: "won" } : null;
  // A Falter strikes nobody, and a Howl only heals the foe.
  const struck = (beat.swept?.length ?? 0) > 0 || Boolean(beat.heroId);
  return struck && beat.regrown === undefined ? { key, kind: "lost" } : null;
};

/**
 * The sound of a round's blow (#1403), once for each this page saw land: a board that loads on a
 * result (a reload, a Continue) stays quiet. `data-cue-plays` counts the plays for the e2e.
 */
export function HitCue({ scene, volume }: { scene: BattleScene; volume: number }) {
  const blow = blowOf(scene);
  const key = blow?.key ?? null;
  const kind = blow?.kind ?? null;
  const spoken = Boolean(scene.beat?.clip);
  const seen = useRef<string | null | undefined>(undefined);
  const plays = useRef(0);
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(readyHitCue, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: one blow sounds once, at the level it landed at.
  useEffect(() => {
    const previous = seen.current;
    seen.current = key;
    if (previous === undefined || key === null || kind === null || previous === key) return;
    // A muted board plays nothing, so it counts nothing.
    if (volume === 0) return;
    plays.current += 1;
    mark.current?.setAttribute("data-cue-plays", String(plays.current));
    playHitCue(kind, volume, spoken);
  }, [key]);
  return <span ref={mark} hidden data-blow-cue={kind ?? ""} data-cue-plays="0" />;
}
