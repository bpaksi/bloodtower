"use client";

import { type BackgroundBeatId, backgroundBeat, clipsOn } from "@dark-tower/pack-core";
import { type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import { useEffect, useMemo, useState } from "react";
import { type BasePack, knownBasePack, loadBasePack } from "../../lib/basePack.ts";
import { hasGraphicsCard } from "../../lib/graphicsCard.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { logStageError } from "./StageLayer.tsx";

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

const pageSize = () => ({ width: window.innerWidth, height: window.innerHeight });

/**
 * Draws it, filling the element it stands in. The player has a box of the painting's own shape, laid
 * over that element the way the plain painting is (`cover`, `left top`), so lights and mist stay on
 * the paint at every size. The painting lies under the player, which shows nothing until it has all
 * its files. Without a graphics card there is only the painting.
 */
export function ShellBackdrop({ shell, beat }: { shell: Shell; beat: BackgroundBeatId }) {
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
              page={pageSize}
              onError={logStageError}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
