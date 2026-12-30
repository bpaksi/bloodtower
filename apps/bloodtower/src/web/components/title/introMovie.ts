import {
  clipsOn,
  INTRO_BEAT,
  introBeat,
  type RuntimeAsset,
  type RuntimePack,
} from "@dark-tower/pack-core";
import { planAsset, type StageLibrary } from "@dark-tower/stage-player";
import type { BasePack } from "../../lib/basePack.ts";
import { displayCaption } from "../../lib/caption.ts";
import { stageLibraryFor } from "../board/StageLayer.tsx";

/**
 * Asset paths for the landing page intro movie, under `public/landing/`.
 */
export const INTRO_MOVIE_URL = "/landing/intro.mp4";
export const INTRO_CAPTIONS_URL = "/landing/intro.vtt";

export type ActiveIntro =
  | { readonly kind: "movie" }
  | {
      readonly kind: "beat";
      readonly ref: string;
      readonly landingRef?: string | undefined;
      readonly painting: string;
      readonly library: StageLibrary;
    };

/**
 * Builds the `StageLibrary` for `shell.intro`: keeps caption text (unlike `/board`'s
 * `stageLibraryFor`) and cleans `[pause N]` pacing tags and `(style)` directions via
 * `displayCaption` so they never appear on screen (#1333).
 */
export function introLibraryFor(manifest: RuntimePack, origin?: string): StageLibrary {
  const base = stageLibraryFor("base", manifest, origin);
  const assets: Record<string, RuntimeAsset> = Object.fromEntries(
    Object.entries(manifest.assets).map(([id, asset]) => [
      id,
      asset.type === "atomic" && asset.kind === "caption" && asset.text !== undefined
        ? { ...asset, text: displayCaption(asset.text) }
        : asset,
    ]),
  );
  return { ...base, assets };
}

/** Resolves the first picture URL for an intro timeline, using `planAsset` when it is a pool. */
function firstIntroPainting(
  manifest: RuntimePack,
  library: StageLibrary,
  ref: string,
): string | undefined {
  const timeline = Object.hasOwn(manifest.assets, ref) ? manifest.assets[ref] : undefined;
  if (timeline?.type !== "timeline") return undefined;
  const first = clipsOn(timeline, "picture")[0];
  if (first === undefined) return undefined;
  const target = Object.hasOwn(manifest.assets, first.ref) ? manifest.assets[first.ref] : undefined;
  let file: string | undefined;
  if (target?.type === "atomic") {
    file = target.file;
  } else if (target?.type === "pool") {
    const planned = planAsset(library, first.ref, { variant: 0 });
    file = planned.steps[0]?.backdrop?.file;
  }
  if (file === undefined) return undefined;
  return library.resolveUrl?.(file) ?? file;
}

/**
 * Chooses beat vs legacy movie once when Play intro is pressed (#1333).
 * Falls back to the movie while the base pack is loading/failed, unbound, has any missing or
 * unfinished piece, or has no resolvable first picture.
 */
export function pickIntroSource(
  basePack: Pick<BasePack, "manifest" | "introLibrary"> | "failed" | null,
): ActiveIntro {
  if (basePack === null || basePack === "failed") return { kind: "movie" };
  const resolved = introBeat(basePack.manifest);
  if (resolved.kind !== "ready") return { kind: "movie" };
  const painting = firstIntroPainting(basePack.manifest, basePack.introLibrary, resolved.ref);
  if (painting === undefined) return { kind: "movie" };
  return {
    kind: "beat",
    ref: resolved.ref,
    ...(resolved.landingRef === undefined ? {} : { landingRef: resolved.landingRef }),
    painting,
    library: basePack.introLibrary,
  };
}

export type IntroTimelineAction = "close" | "fatal" | "continue";

/** Decides what `StagePlayer`'s `onTimeline` callback means for the landing intro. */
export function introTimelineAction(
  now: { readonly id: string; readonly over?: boolean | undefined } | undefined,
  landingRef: string | undefined,
): IntroTimelineAction {
  if (now === undefined) return "fatal";
  if (now.over === true && landingRef !== undefined && now.id === landingRef) return "close";
  return "continue";
}

export type IntroFatalReason = "no-timeline" | "picture-load";

/**
 * Synchronous guard for intro beat callbacks: once a fatal signal fires (`onTimeline(undefined)` or
 * first-picture load failure), subsequent `onBeatStart` / `onBeatEnd` calls emitted before React
 * unmounts `StagePlayer` are ignored so the error remains visible on screen (#1333).
 */
export function createIntroBeatHandlers(opts: {
  readonly landingRef?: string | undefined;
  readonly onStart: () => void;
  readonly onClose: () => void;
  readonly onFatal: (reason: IntroFatalReason) => void;
}) {
  let failed = false;
  const fail = (reason: IntroFatalReason) => {
    if (failed) return;
    failed = true;
    opts.onFatal(reason);
  };
  return {
    onPaintingError: () => fail("picture-load"),
    onTimeline: (now: { readonly id: string; readonly over?: boolean | undefined } | undefined) => {
      if (failed) return;
      const action = introTimelineAction(now, opts.landingRef);
      if (action === "fatal") fail("no-timeline");
      else if (action === "close") opts.onClose();
    },
    onBeatStart: () => {
      if (failed) return;
      opts.onStart();
    },
    onBeatEnd: () => {
      if (failed) return;
      opts.onClose();
    },
  };
}

export { INTRO_BEAT };
