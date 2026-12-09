// A speaker's mood-aware portrait, mouth set and mouth anchor, and the lip-sync frame to show.
import { type Pool, resolveCharacterPresentation, selectFromPool } from "@dark-tower/pack-core";
import type { PlanOptions, StageLibrary, StageMedia, StageSpeaker } from "./plan.ts";

/** Frames in a mouth set sprite, closed (0) to wide open. */
export const MOUTH_FRAMES = 4;

/** How long each lip-sync frame shows when no voice level is known. */
export const MOUTH_FRAME_MS = 90;

const TALK_CYCLE = [1, 3, 2, 0, 2, 3, 1, 2] as const;

export type ResolvedSpeaker = {
  readonly character: string;
  readonly mood?: string | undefined;
  /** A mood was asked for but the character has no portrait of its own for it. */
  readonly moodFellBack: boolean;
  readonly portrait?: StageMedia | undefined;
  readonly mouths?: StageMedia | undefined;
  readonly anchor?: StageMedia | undefined;
};

export function resolveSpeaker(
  lib: StageLibrary,
  speaker: StageSpeaker,
  opts: PlanOptions = {},
): { speaker?: ResolvedSpeaker; issues: string[] } {
  const character =
    lib.characters !== undefined && Object.hasOwn(lib.characters, speaker.character)
      ? lib.characters[speaker.character]
      : undefined;
  if (character === undefined) {
    return { issues: [`stage-player: character \`${speaker.character}\` is not in the pack.`] };
  }
  const resolved = resolveCharacterPresentation({ story: character.presentation }, speaker.mood);
  if (resolved === undefined) {
    return { issues: [`stage-player: character \`${speaker.character}\` has no presentation.`] };
  }
  const issues: string[] = [];
  const draw = (slot: "portrait" | "mouths" | "anchor", pool: Pool): StageMedia | undefined => {
    const ref = selectFromPool(pool, {
      seed: opts.seed ?? "stage-player",
      poolId: `${speaker.character}:${slot}:${resolved.sources[slot]}`,
      drawCount: opts.variant ?? 0,
    });
    if (ref === undefined) return undefined;
    const asset = Object.hasOwn(lib.assets, ref) ? lib.assets[ref] : undefined;
    if (asset === undefined || asset.type !== "atomic") {
      issues.push(
        `stage-player: ${speaker.character}'s ${slot} \`${ref}\` is not an atomic in the pack.`,
      );
      return undefined;
    }
    return asset.file === undefined ? { id: ref } : { id: ref, file: asset.file };
  };
  const moodFellBack =
    speaker.mood !== undefined && resolved.sources.portrait !== `story[${speaker.mood}]`;
  return {
    speaker: {
      character: speaker.character,
      mood: speaker.mood,
      moodFellBack,
      portrait: draw("portrait", resolved.slots.portrait),
      mouths: draw("mouths", resolved.slots.mouths),
      anchor: draw("anchor", resolved.slots.anchor),
    },
    issues,
  };
}

/**
 * The mouth-set frame to show. With a voice `level` (0..1) the mouth opens with it; without one
 * it runs a talking cycle while the voice plays. Silent mouths rest closed.
 */
export function mouthFrame(elapsedMs: number, speaking: boolean, level?: number): number {
  if (!speaking) return 0;
  if (level !== undefined) {
    const clamped = Math.min(1, Math.max(0, level));
    return Math.round(clamped * (MOUTH_FRAMES - 1));
  }
  const tick = Math.floor(Math.max(0, elapsedMs) / MOUTH_FRAME_MS) % TALK_CYCLE.length;
  return TALK_CYCLE[tick] as number;
}
