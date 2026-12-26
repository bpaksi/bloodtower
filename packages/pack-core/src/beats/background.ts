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

/** The registry ids only the base pack may bind. */
export const isBaseOnlyBeat = (id: string): boolean => getBeat(id)?.baseOnly === true;

export type BackgroundBeat =
  | { readonly ref: string; readonly why?: undefined }
  | { readonly ref?: undefined; readonly why: string };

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
