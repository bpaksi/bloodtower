// The backgrounds and intro of the game's own pages (decision 0007): which timeline a base pack gives one.
import { type RuntimeAsset, refsOf, type SourceAsset, speakersOf } from "../assets.ts";
import { type Presentation, resolvePresentation } from "../character.ts";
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

/** Full-screen landing intro beat played before any story is chosen (#1333). */
export const INTRO_BEAT = "shell.intro" as const;
export type IntroBeatId = typeof INTRO_BEAT;

/** Post-story TV backdrop behind the bronze frame: story pack overrides base pack (#1365). */
export const PLAY_BACKDROP_BEAT = "shell.play" as const;
export type PlayBackdropBeatId = typeof PLAY_BACKDROP_BEAT;

/** The registry ids only the base pack may bind. */
export const isBaseOnlyBeat = (id: string): boolean => getBeat(id)?.baseOnly === true;

export type BackgroundBeat =
  | { readonly ref: string; readonly why?: undefined }
  | { readonly ref?: undefined; readonly why: string };

export type IntroBeat =
  | {
      readonly kind: "ready";
      readonly ref: string;
      readonly landingRef?: string | undefined;
    }
  | {
      readonly kind: "draft";
      readonly ref: string;
      readonly drafts: readonly string[];
      readonly why: string;
    }
  | { readonly kind: "missing"; readonly why: string };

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

type IntroCheckPack = {
  readonly assets: Readonly<Record<string, SourceAsset | RuntimeAsset>>;
  readonly characters?: Readonly<Record<string, { readonly presentation: Presentation }>>;
  readonly beats: {
    readonly base: readonly {
      readonly beat: string;
      readonly pool: { readonly refs: readonly string[] };
    }[];
  };
};

/**
 * Unfinished pieces reachable from `shell.intro`: draft atomics, missing media files, empty masks,
 * and speaker presentation assets (or an empty portrait pool when the speaker's mouth is not placed
 * directly on a picture). Stops before `shell.landing`'s timeline when an ending leads to it.
 */
export function introUnfinishedAssets(
  pack: IntroCheckPack,
  missing?: ReadonlySet<string>,
): string[] {
  const lookup: BeatLookup = (ref) =>
    Object.hasOwn(pack.assets, ref) ? pack.assets[ref] : undefined;
  const ref = pack.beats.base.find((binding) => binding.beat === INTRO_BEAT)?.pool.refs[0];
  if (ref === undefined || beatsFrom(lookup, ref).length === 0) return [];
  const rawLanding = pack.beats.base.find((binding) => binding.beat === "shell.landing")?.pool
    .refs[0];
  const landingRef = rawLanding !== undefined && rawLanding !== ref ? rawLanding : undefined;

  const visited = new Set<string>();
  const unfinished: string[] = [];
  const seenUnfinished = new Set<string>();
  const mark = (id: string) => {
    if (seenUnfinished.has(id)) return;
    seenUnfinished.add(id);
    unfinished.push(id);
  };

  /** True when any picture clip on `timeline` places `who`'s mouth directly on the picture. */
  const talksOnPicture = (
    timeline: Extract<SourceAsset | RuntimeAsset, { type: "timeline" }>,
    who: string,
  ): boolean => {
    for (const clip of timeline.clips) {
      if (clip.track !== "picture") continue;
      const target = lookup(clip.ref);
      if (target?.type === "atomic" && target.talks && Object.hasOwn(target.talks, who)) {
        return true;
      }
      if (target?.type === "pool") {
        for (const itemRef of target.refs) {
          const item = lookup(itemRef);
          if (item?.type === "atomic" && item.talks && Object.hasOwn(item.talks, who)) return true;
        }
      }
    }
    return false;
  };

  const open: string[] = [ref];
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (visited.has(id)) continue;
    const asset = lookup(id);
    if (asset === undefined) continue;
    visited.add(id);

    if (asset.type === "atomic") {
      const isDraft = asset.status === "draft";
      const isMissing = missing?.has(id) === true;
      const isEmptyMask = asset.mask_of !== undefined && asset.file === undefined;
      if (isDraft || isMissing || isEmptyMask) mark(id);
    }

    open.push(...refsOf(asset));

    if (asset.type === "timeline") {
      if (asset.ending?.kind === "go-to" && asset.ending.beat !== landingRef) {
        open.push(asset.ending.beat);
      }
      for (const speaker of speakersOf(asset)) {
        const character =
          pack.characters && Object.hasOwn(pack.characters, speaker.character)
            ? pack.characters[speaker.character]
            : undefined;
        if (!character) continue;
        const slots = resolvePresentation(character.presentation, speaker.mood);
        if (slots.portrait.refs.length === 0 && !talksOnPicture(asset, speaker.character)) {
          mark(`character:${speaker.character}`);
        }
        open.push(...slots.portrait.refs, ...slots.mouths.refs, ...slots.anchor.refs);
      }
    }
  }

  return unfinished;
}

/**
 * The intro beat bound by the base pack (`shell.intro`), or why the landing page should keep
 * playing the legacy intro movie (#1333). Never reads the story's bindings.
 */
export function introBeat(
  pack: Pick<RuntimePack, "assets" | "beats" | "characters" | "incompleteBeats">,
): IntroBeat {
  const lookup: BeatLookup = (ref) =>
    Object.hasOwn(pack.assets, ref) ? pack.assets[ref] : undefined;
  const ref = pack.beats.base.find((binding) => binding.beat === INTRO_BEAT)?.pool.refs[0];
  if (ref === undefined) {
    return { kind: "missing", why: `the base pack binds nothing to ${INTRO_BEAT}` };
  }
  if (beatsFrom(lookup, ref).length === 0) {
    return { kind: "missing", why: `${INTRO_BEAT} plays ${ref}, which is no beat` };
  }
  const drafts = introUnfinishedAssets(pack);
  if (drafts.length > 0 || pack.incompleteBeats?.includes(INTRO_BEAT)) {
    const detail =
      drafts.length > 0 ? drafts.join(", ") : "dropped empty masks or missing media in dev compile";
    return {
      kind: "draft",
      ref,
      drafts,
      why: `${INTRO_BEAT} has unfinished pieces (${detail})`,
    };
  }
  const landing = backgroundBeat(pack, "shell.landing");
  const landingRef = landing.ref !== undefined && landing.ref !== ref ? landing.ref : undefined;
  return { kind: "ready", ref, ...(landingRef === undefined ? {} : { landingRef }) };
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
