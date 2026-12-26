// The backgrounds of the game's own pages (decision 0007): which timeline a base pack gives one.
import { type BeatLookup, beatsFrom } from "../endings.ts";
import type { RuntimePack } from "../runtime.ts";
import { getBeat } from "./registry.ts";

export const BACKGROUND_BEATS = [
  "shell.landing",
  "shell.waiting",
  "shell.connected",
  "shell.idle",
] as const;
export type BackgroundBeatId = (typeof BACKGROUND_BEATS)[number];

/** Post-story TV backdrop behind the bronze frame: story pack overrides base pack (#1365). */
export const PLAY_BACKDROP_BEAT = "shell.play" as const;
export type PlayBackdropBeatId = typeof PLAY_BACKDROP_BEAT;

/** The registry ids only the base pack may bind. */
export const isBaseOnlyBeat = (id: string): boolean => getBeat(id)?.baseOnly === true;

export type BackgroundBeat =
  | { readonly ref: string; readonly why?: undefined }
  | { readonly ref?: undefined; readonly why: string };

export type PlayBackdropBeat =
  | { readonly ref: string; readonly source: "story" | "base"; readonly why?: undefined }
  | { readonly ref?: undefined; readonly source?: undefined; readonly why: string };

/** The timeline a base pack plays behind one of the game's pages, or why it has none. */
export function backgroundBeat(
  pack: Pick<RuntimePack, "assets" | "beats">,
  id: BackgroundBeatId,
): BackgroundBeat {
  const lookup: BeatLookup = (ref) =>
    Object.hasOwn(pack.assets, ref) ? pack.assets[ref] : undefined;
  const ref = pack.beats.base.find((binding) => binding.beat === id)?.pool.refs[0];
  if (ref === undefined) return { why: `the base pack binds nothing to ${id}` };
  if (beatsFrom(lookup, ref).length === 0) return { why: `${id} plays ${ref}, which is no beat` };
  return { ref };
}

/**
 * The timeline played behind the bronze frame once a story is active (#1365).
 * Resolves the story pack's binding first, then falls back to the base pack's default.
 */
export function playBackdropBeat(pack: Pick<RuntimePack, "assets" | "beats">): PlayBackdropBeat {
  const lookup: BeatLookup = (ref) =>
    Object.hasOwn(pack.assets, ref) ? pack.assets[ref] : undefined;
  const storyRef = pack.beats.story.find((binding) => binding.beat === PLAY_BACKDROP_BEAT)?.pool
    .refs[0];
  if (storyRef !== undefined) {
    if (beatsFrom(lookup, storyRef).length === 0) {
      return { why: `${PLAY_BACKDROP_BEAT} plays ${storyRef}, which is no beat` };
    }
    return { ref: storyRef, source: "story" };
  }
  const baseRef = pack.beats.base.find((binding) => binding.beat === PLAY_BACKDROP_BEAT)?.pool
    .refs[0];
  if (baseRef === undefined) {
    return { why: `neither the story nor the base pack binds ${PLAY_BACKDROP_BEAT}` };
  }
  if (beatsFrom(lookup, baseRef).length === 0) {
    return { why: `${PLAY_BACKDROP_BEAT} plays ${baseRef}, which is no beat` };
  }
  return { ref: baseRef, source: "base" };
}
