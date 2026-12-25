"use client";

import { type BackgroundBeatId, backgroundBeat, clipsOn } from "@dark-tower/pack-core";
import { type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import { useEffect, useMemo, useState } from "react";
import { type BasePack, knownBasePack, loadBasePack } from "../../lib/basePack.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { logStageError } from "./StageLayer.tsx";

/** The base pack, or the picture of a background, could not be read. The plain painting shows. */
export const SHELL_BACKDROP_LOAD = "shell-backdrop-load";
/** The base pack has no beat for this page. The plain painting shows, and nothing is broken. */
export const SHELL_BACKDROP_NONE = "shell-backdrop-none";

export type Shell =
  /** The answer is not there yet: the page is dark, so it never flashes a picture the pack changed. */
  | { readonly kind: "loading" }
  /** The web build's own painting. `failed` when it should have been the pack's. */
  | { readonly kind: "plain"; readonly failed: boolean }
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
  { manifest, library }: BasePack,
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

/** Told once for the page's life: three TV screens ask for the same beat. */
const told = new Set<string>();

/**
 * What a page of the game's own shows behind its words (#1330, #1331): a beat of the base pack,
 * never the story's. The page itself never waits for it.
 */
export function useShellBackdrop(beat: BackgroundBeatId): Shell {
  const [pack, setPack] = useState<BasePack | "failed" | null>(knownBasePack);
  const [broken, setBroken] = useState<string | null>(null);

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
          message: `The background could not be read, so the plain painting shows: ${why}`,
          source: "board",
        });
        setPack("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [pack]);

  const shell = useMemo((): Shell & { why?: string } => {
    if (pack === null) return { kind: "loading" };
    if (pack === "failed") return { kind: "plain", failed: true };
    const found = shellBeat(pack, beat);
    if ("why" in found) return { kind: "plain", failed: false, why: found.why };
    if (found.painting === broken) return { kind: "plain", failed: true };
    return {
      kind: "beat",
      library: pack.library,
      ...found,
      onPaintingError: () => {
        void reportPageLog({
          level: "error",
          code: SHELL_BACKDROP_LOAD,
          message: `The painting ${found.painting} of ${beat} could not be loaded, so the plain one shows.`,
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
      message: `The plain painting shows: ${why}.`,
      source: "board",
    });
  }, [why]);
  return shell;
}

const pageSize = () => ({ width: window.innerWidth, height: window.innerHeight });

/**
 * Draws it, filling the element it stands in. The player has a box of the painting's own shape, laid
 * over that element the way the plain painting is (`cover`, `left top`), so lights and mist stay on
 * the paint at every size. The painting lies under the player, which shows nothing until it has all
 * its files.
 */
export function ShellBackdrop({ shell, beat }: { shell: Shell; beat: BackgroundBeatId }) {
  return (
    <div className="bt-shell-backdrop" aria-hidden="true" data-shell={shell.kind} data-beat={beat}>
      {shell.kind === "plain" ? <div className="bt-shell-plain" /> : null}
      {shell.kind === "beat" ? (
        <div className="bt-shell-stage">
          {/* biome-ignore lint/performance/noImgElement: a pack file on the session host. */}
          <img
            src={shell.painting}
            alt=""
            crossOrigin="anonymous"
            onError={shell.onPaintingError}
          />
          <StagePlayer
            library={shell.library}
            beat={{ id: beat, ref: shell.ref }}
            variant={0}
            muted
            page={pageSize}
            onError={logStageError}
          />
        </div>
      ) : null}
    </div>
  );
}
