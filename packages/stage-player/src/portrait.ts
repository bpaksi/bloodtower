// A speaker's mood-aware portrait, mouth set and mouth anchor, and the lip-sync frame to show.
import {
  canTalk,
  type Pool,
  resolveCharacterPresentation,
  selectFromPool,
  type Talk,
} from "@dark-tower/pack-core";
import type { PlanOptions, StageLibrary, StageMedia, StageSpeaker } from "./plan.ts";

/** Mouths in a set, side by side, closed first. Older sets hold four and do not say so. */
export const MOUTH_FRAMES = 8;
export const OLD_MOUTH_FRAMES = 4;

/** A character's mouth on one picture, and the pictures of it. */
export type PlacedMouth = {
  readonly talk: Talk;
  /** Left out while the mouth cannot move here: turned off, unchecked, or with no pictures. */
  readonly mouths?: { readonly media: StageMedia; readonly frames: number } | undefined;
};

/** Where a character's mouth is on a picture, when that picture has a place for it. */
export function placedMouth(
  lib: StageLibrary,
  talks: Readonly<Record<string, Talk>> | undefined,
  character: string,
): PlacedMouth | undefined {
  const talk =
    talks !== undefined && Object.hasOwn(talks, character) ? talks[character] : undefined;
  if (talk === undefined) return undefined;
  const id = canTalk(talk) ? talk.mouths : undefined;
  const set = id !== undefined && Object.hasOwn(lib.assets, id) ? lib.assets[id] : undefined;
  if (id === undefined || set?.type !== "atomic" || set.file === undefined) return { talk };
  return {
    talk,
    mouths: { media: { id, file: set.file }, frames: set.frames ?? OLD_MOUTH_FRAMES },
  };
}

/** How long each lip-sync frame shows when no voice level is known. */
export const MOUTH_FRAME_MS = 90;

/** The widest mouth in a set of four, and Rhubarb's D in a set of eight. */
const WIDEST = 3;
/** Reads the same in both: closed, a little open, open, wide. */
const TALK_CYCLE = [1, 3, 2, 0, 2, 3, 1, 2] as const;

export type ResolvedSpeaker = {
  readonly character: string;
  readonly mood?: string | undefined;
  /** A mood was asked for but the character has no portrait of its own for it. */
  readonly moodFellBack: boolean;
  readonly portrait?: StageMedia | undefined;
  readonly mouths?: StageMedia | undefined;
  /** How many mouths the set holds. */
  readonly frames: number;
  /** The mouth's place on the portrait itself. It wins over the set and anchor above. */
  readonly placed?: PlacedMouth | undefined;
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
  const portrait = draw("portrait", resolved.slots.portrait);
  const mouths = draw("mouths", resolved.slots.mouths);
  const atomic = (id: string | undefined) => {
    const asset = id === undefined ? undefined : lib.assets[id];
    return asset?.type === "atomic" ? asset : undefined;
  };
  const placed = placedMouth(lib, atomic(portrait?.id)?.talks, speaker.character);
  return {
    speaker: {
      character: speaker.character,
      mood: speaker.mood,
      moodFellBack,
      portrait,
      mouths,
      frames: atomic(mouths?.id)?.frames ?? OLD_MOUTH_FRAMES,
      ...(placed === undefined ? {} : { placed }),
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
    return Math.round(clamped * WIDEST);
  }
  const tick = Math.floor(Math.max(0, elapsedMs) / MOUTH_FRAME_MS) % TALK_CYCLE.length;
  return TALK_CYCLE[tick] as number;
}
