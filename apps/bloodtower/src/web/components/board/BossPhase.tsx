"use client";

import type { BattleScene } from "bloodtower-protocols";
import { useEffect, useRef } from "react";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { DEFAULT_PACK_ID } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";

/**
 * C5/08 (DEC-567, DEC-327): The Warden on the Story board. His three phase paintings are the foe
 * panel's (`FoePanel.tsx`); this file holds his words, the phase beat's line and the board's own
 * show for a table with no tower (Q-C5-08): the painting change, a shake and a sound.
 */

/** Copy table, C5/08 (Loremaster, locked 2026-10-31). Braces are filled in by the app. */
export const BOSS_COPY = {
  /** `boss.opening`: his first line, with the first Fight or Retreat (DEC-661, DEC-667). */
  opening:
    'The Warden waits at the top, in what is left of his armour. "I kept it forty years," he says. "Then it spoke."',
  /** `board.foe`: the heading while he stands, in place of C4/09's `Foe: {foe}. …` line. */
  foe: (left: number) => `The Warden. Strength left: ${left}.`,
  /** `board.phase`: the phase beat. */
  phase: "The Warden changes.",
  /** `board.falls`: the victory beat. */
  falls: "The Warden falls.",
} as const;

/**
 * The Warden's phase-change sound on the board (#463, SND-065 "Foe Event"): the Ruined Keep's own,
 * packed in the story pack. It replaced the stand-in, the base pack's horn `snd.battle_start`.
 */
export const BOSS_CUE_ASSET_ID = "snd.warden-phase";

/** The beat is the Warden's phase change and the board plays the show: no tower is linked. */
export const bossShakes = (scene: BattleScene): boolean =>
  scene.beat?.kind === "boss-phase" && scene.beat.show === "board";

/** The key of the phase beat now on, so the cue plays once for each one; null when none is. */
const phaseKey = (scene: BattleScene): string | null =>
  bossShakes(scene)
    ? `${scene.battleId}-phase-${scene.beat?.phase ?? scene.foe.boss?.phase}`
    : null;

/**
 * The board's sound for a phase change when no tower plays the show (Q-C5-08). It plays once for a
 * beat this page saw begin: a board that loads in the middle of one (a reload, a Continue) stays
 * quiet. A refused play (a browser that blocks sound) is logged as a warning, as the horn's is.
 * `data-cue-plays` counts the plays for the e2e.
 */
export function BossPhaseCue({ scene, origin }: { scene: BattleScene; origin?: string }) {
  const key = phaseKey(scene);
  const seen = useRef<string | null | undefined>(undefined);
  const plays = useRef(0);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const previous = seen.current;
    seen.current = key;
    if (previous === undefined || key === null || previous === key) return;
    plays.current += 1;
    const node = audio.current;
    if (!node) return;
    node.setAttribute("data-cue-plays", String(plays.current));
    node.currentTime = 0;
    node.play().catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      void reportPageLog({
        level: "warn",
        code: "boss-phase-cue",
        message: `The boss phase sound ${BOSS_CUE_ASSET_ID} did not play: ${detail}`,
        source: "board",
      });
    });
  }, [key]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: a one-shot sound cue has no speech to caption
    <audio
      ref={audio}
      data-boss-cue={BOSS_CUE_ASSET_ID}
      data-cue-plays="0"
      preload="none"
      src={packedFileUrl(DEFAULT_PACK_ID, BOSS_CUE_ASSET_ID, origin ?? "")}
    />
  );
}
