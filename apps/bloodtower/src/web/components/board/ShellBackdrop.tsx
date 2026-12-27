"use client";

import {
  type BackgroundBeatId,
  backgroundBeat,
  clipsOn,
  PLAY_BACKDROP_BEAT,
  type PlayBackdropBeatId,
  playBackdropBeat,
} from "@dark-tower/pack-core";
import { type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import { useEffect, useMemo, useState } from "react";
import { type BasePack, knownBasePack, loadBasePack } from "../../lib/basePack.ts";
import { hasGraphicsCard } from "../../lib/graphicsCard.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { logStageError, useLoadedStagePack } from "./StageLayer.tsx";

/** The base pack, or the picture of a background, could not be read. A warning state shows. */
export const SHELL_BACKDROP_LOAD = "shell-backdrop-load";
/** The base pack has no beat for this page. A warning state shows. */
export const SHELL_BACKDROP_NONE = "shell-backdrop-none";
/** No graphics card, so the painting stands still. Nothing is broken. */
export const SHELL_BACKDROP_STILL = "shell-backdrop-still";

export type Shell =
  /** The answer is not there yet: the page is dark, so it never flashes a picture the pack changed. */
  | { readonly kind: "loading" }
  /** No base-pack beat is available; a warning replacement shows instead of playable fallback art. */
  | { readonly kind: "missing"; readonly failed: boolean }
  | {
      readonly kind: "beat";
      readonly library: StageLibrary;
      readonly ref: string;
      /** The address of the beat's first picture. */
      readonly painting: string;
      readonly onPaintingError: () => void;
    };

/** The timeline of a page and its first picture, or why the plain painting shows. */
export function shellBeat(
  { manifest, library }: Pick<BasePack, "manifest" | "library">,
  beat: BackgroundBeatId,
): { ref: string; painting: string } | { why: string } {
  const found = backgroundBeat(manifest, beat);
  if (found.ref === undefined) return { why: found.why };
  const timeline = manifest.assets[found.ref];
  const first = timeline?.type === "timeline" ? clipsOn(timeline, "picture")[0] : undefined;
  const picture = first && manifest.assets[first.ref];
  const file = picture?.type === "atomic" ? picture.file : undefined;
  if (file === undefined) return { why: `${found.ref} begins with no picture` };
  return { ref: found.ref, painting: library.resolveUrl?.(file) ?? file };
}

export type PlayShell =
  | { readonly kind: "loading" }
  | { readonly kind: "missing"; readonly failed: boolean }
  | {
      readonly kind: "beat";
      readonly source: "story" | "base";
      readonly library: StageLibrary;
      readonly ref: string;
      readonly painting: string;
      readonly onPaintingError: () => void;
    };

/** The post-story TV backdrop timeline and its first picture: story binding first, then base (#1365). */
export function playShellBeat({
  manifest,
  library,
}: Pick<BasePack, "manifest" | "library">):
  | { ref: string; painting: string; source: "story" | "base" }
  | { why: string } {
  const found = playBackdropBeat(manifest);
  if (found.ref === undefined) return { why: found.why };
  const timeline = manifest.assets[found.ref];
  const first = timeline?.type === "timeline" ? clipsOn(timeline, "picture")[0] : undefined;
  const picture = first && manifest.assets[first.ref];
  const file = picture?.type === "atomic" ? picture.file : undefined;
  if (file === undefined) return { why: `${found.ref} begins with no picture` };
  return {
    ref: found.ref,
    painting: library.resolveUrl?.(file) ?? file,
    source: found.source,
  };
}

/**
 * Resolves the post-story TV backdrop beat (`shell.play`) from the active story pack when loaded,
 * falling back to the base pack default (#1365).
 */
export function usePlayBackdrop(packId: string | null): PlayShell {
  const stagePack = useLoadedStagePack(packId);
  const [basePack, setBasePack] = useState<BasePack | "failed" | null>(knownBasePack);
  const [broken, setBroken] = useState<string | null>(null);

  useEffect(() => {
    if (basePack !== null) return;
    let live = true;
    loadBasePack().then(
      (loaded) => {
        if (live) setBasePack(loaded);
      },
      (error: unknown) => {
        if (!live) return;
        const why = error instanceof Error ? error.message : String(error);
        void reportPageLog({
          level: "error",
          code: SHELL_BACKDROP_LOAD,
          message: `The play backdrop could not be read, so a fallback shows: ${why}`,
          source: "board",
        });
        setBasePack("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [basePack]);

  const shell = useMemo((): PlayShell & { why?: string } => {
    const active = stagePack ?? (basePack !== "failed" ? basePack : null);
    if (active === null) {
      return basePack === "failed" ? { kind: "missing", failed: true } : { kind: "loading" };
    }
    const found = playShellBeat(active);
    if ("why" in found) return { kind: "missing", failed: false, why: found.why };
    // Keep the cached base pack (both library and painting) when resolving the base default so
    // loading a story pack without a `shell.play` override never restarts the backdrop beat or
    // mixes a story-replaced painting with the base library.
    const baseFound =
      found.source === "base" && basePack !== null && basePack !== "failed"
        ? playShellBeat(basePack)
        : null;
    const resolved = baseFound !== null && !("why" in baseFound) ? baseFound : found;
    const resolvedLibrary =
      baseFound !== null && !("why" in baseFound) && basePack !== null && basePack !== "failed"
        ? basePack.library
        : active.library;
    if (resolved.painting === broken) return { kind: "missing", failed: true };
    return {
      kind: "beat",
      source: resolved.source,
      library: resolvedLibrary,
      ref: resolved.ref,
      painting: resolved.painting,
      onPaintingError: () => {
        void reportPageLog({
          level: "error",
          code: SHELL_BACKDROP_LOAD,
          message: `The painting ${resolved.painting} of ${PLAY_BACKDROP_BEAT} could not be loaded, so a warning state shows.`,
          source: "board",
        });
        setBroken(resolved.painting);
      },
    };
  }, [stagePack, basePack, broken]);

  const { why } = shell;
  useEffect(() => {
    if (why === undefined || told.has(why)) return;
    told.add(why);
    void reportPageLog({
      level: "warn",
      code: SHELL_BACKDROP_NONE,
      message: `No post-story backdrop beat is bound: ${why}.`,
      source: "board",
    });
  }, [why]);

  return shell;
}

/** Told once for the page's life: three TV screens ask for the same beat. */
const told = new Set<string>();

/**
 * Reads the base pack once for the page, sharing `knownBasePack` / `loadBasePack`.
 */
export function useBasePack(): BasePack | "failed" | null {
  const [pack, setPack] = useState<BasePack | "failed" | null>(knownBasePack);

  useEffect(() => {
    if (pack !== null) return;
    let live = true;
    loadBasePack().then(
      (loaded) => {
        if (live) setPack(loaded);
      },
      (error: unknown) => {
        if (!live) return;
        const why = error instanceof Error ? error.message : String(error);
        void reportPageLog({
          level: "error",
          code: SHELL_BACKDROP_LOAD,
          message: `The background could not be read, so a warning state shows: ${why}`,
          source: "board",
        });
        setPack("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [pack]);

  return pack;
}

/**
 * Resolves a base-pack backdrop beat from an already-loaded `useBasePack()` state so a page
 * that also reads the base pack for `shell.intro` never registers two failure loggers (#1333).
 */
export function useShellBackdropFromPack(
  pack: BasePack | "failed" | null,
  beat: BackgroundBeatId,
): Shell {
  const [broken, setBroken] = useState<string | null>(null);

  const shell = useMemo((): Shell & { why?: string } => {
    if (pack === null) return { kind: "loading" };
    if (pack === "failed") return { kind: "missing", failed: true };
    const found = shellBeat(pack, beat);
    if ("why" in found) return { kind: "missing", failed: false, why: found.why };
    if (found.painting === broken) return { kind: "missing", failed: true };
    return {
      kind: "beat",
      library: pack.library,
      ...found,
      onPaintingError: () => {
        void reportPageLog({
          level: "error",
          code: SHELL_BACKDROP_LOAD,
          message: `The painting ${found.painting} of ${beat} could not be loaded, so a warning state shows.`,
          source: "board",
        });
        setBroken(found.painting);
      },
    };
  }, [pack, beat, broken]);

  const { why } = shell;
  useEffect(() => {
    if (why === undefined || told.has(why)) return;
    told.add(why);
    void reportPageLog({
      level: "warn",
      code: SHELL_BACKDROP_NONE,
      message: `No base-pack backdrop beat is bound: ${why}.`,
      source: "board",
    });
  }, [why]);
  return shell;
}

/**
 * What a page of the game's own shows behind its words (#1330, #1331): a beat of the base pack,
 * never the story's. The page itself never waits for it.
 */
export function useShellBackdrop(beat: BackgroundBeatId): Shell {
  return useShellBackdropFromPack(useBasePack(), beat);
}

const pageSize = () => ({ width: window.innerWidth, height: window.innerHeight });

/**
 * Draws it, filling the element it stands in. The player has a box of the painting's own shape, laid
 * over that element the way the plain painting is (`cover`, `left top`), so lights and mist stay on
 * the paint at every size. The painting lies under the player, which shows nothing until it has all
 * its files. Without a graphics card there is only the painting.
 */
export function ShellBackdrop({
  shell,
  beat,
  paused = false,
}: {
  shell: Shell;
  beat: BackgroundBeatId | PlayBackdropBeatId;
  /** Freezes the outer beat's WebGL/RAF loop while an inner stage beat plays (#1365). */
  paused?: boolean;
}) {
  const moves = shell.kind === "beat" && hasGraphicsCard();
  const still = shell.kind === "beat" && !moves;
  useEffect(() => {
    if (!still || told.has(SHELL_BACKDROP_STILL)) return;
    told.add(SHELL_BACKDROP_STILL);
    void reportPageLog({
      level: "info",
      code: SHELL_BACKDROP_STILL,
      message: "This browser has no graphics card to draw with, so the background stands still.",
      source: "board",
    });
  }, [still]);
  const isMissing = shell.kind === "missing";
  const missingCode = shell.kind === "missing" && shell.failed ? "BT-SHELL-LOAD" : "BT-SHELL-NONE";
  const missingText =
    shell.kind === "missing" && shell.failed
      ? `Base pack artwork could not be loaded (${missingCode}).`
      : `Base pack has no backdrop beat for ${beat} (${missingCode}).`;
  return (
    <div
      className="bt-shell-backdrop"
      aria-hidden={isMissing ? undefined : "true"}
      data-shell={shell.kind}
      data-beat={beat}
      data-paused={paused ? "true" : undefined}
    >
      {shell.kind === "missing" ? (
        <div
          className="bt-shell-missing"
          data-shell-missing={shell.failed ? "failed" : "unbound"}
          data-shell-warning-code={missingCode}
        >
          <p className="bt-shell-missing-message" role={shell.failed ? "alert" : "status"}>
            {missingText}
          </p>
        </div>
      ) : null}
      {shell.kind === "beat" ? (
        <div className="bt-shell-stage">
          {/* biome-ignore lint/performance/noImgElement: a pack file on the session host. */}
          <img
            src={shell.painting}
            alt=""
            crossOrigin="anonymous"
            onError={shell.onPaintingError}
          />
          {moves ? (
            <StagePlayer
              library={shell.library}
              beat={{ id: beat, ref: shell.ref }}
              variant={0}
              muted
              paused={paused}
              page={pageSize}
              onError={logStageError}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
