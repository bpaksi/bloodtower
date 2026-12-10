"use client";

import type { RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";
import { type StageErrorCode, type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import type { StageBeatView } from "bloodtower-protocols";
import { useEffect, useMemo, useState } from "react";
import { reportAudioStartRefused } from "../../lib/audio/audioError.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { pageServerOrigin } from "../../lib/serverOrigin.ts";

/*
 * The Story board's StagePlayer (#956): the host resolves each engine beat against the bound
 * story's compiled pack and puts it on the board view (`stage`); this plays it on the persistent
 * backdrop, ambient, music and stage channels, with transitions, bed ducking and lip-sync. The
 * pack's manifest is fetched once per pack from the host's pack route, and media resolve to
 * `/packs/<id>/media/<file>`.
 *
 * The board draws narration captions itself, so the stage's library carries no caption text (no
 * second copy on screen). A tower cue is not sent: the board is display only and nothing physical
 * happens on its own (Tower safety); the host plays tower effects from the engine. Every error is
 * logged with its code, and the host's echo toasts it (decision 0003).
 */

export const STAGE_MANIFEST_LOAD = "stage-manifest-load";

type Loaded = { packId: string; manifest: RuntimePack } | null;

const withoutCaptionText = (
  assets: Readonly<Record<string, RuntimeAsset>>,
): Record<string, RuntimeAsset> =>
  Object.fromEntries(
    Object.entries(assets).map(([id, asset]) => [
      id,
      asset.type === "atomic" && asset.kind === "caption" ? { ...asset, text: undefined } : asset,
    ]),
  );

/** The library a compiled pack gives the StagePlayer, with its media on the host's pack route. */
export const stageLibraryFor = (
  packId: string,
  manifest: RuntimePack,
  origin: string = pageServerOrigin(),
): StageLibrary => ({
  assets: withoutCaptionText(manifest.assets),
  characters: manifest.characters,
  resolveUrl: (file) =>
    `${origin}/packs/${encodeURIComponent(packId)}/media/${file
      .split("/")
      .map(encodeURIComponent)
      .join("/")}`,
});

const logStageError = (message: string, code: StageErrorCode | typeof STAGE_MANIFEST_LOAD) => {
  // The next beat took a sound off the stage before it started: the player already moved on, so
  // nothing is lost (decision 0003: an expected, fully recovered outcome is a debug line).
  if (code === "STAGE_MEDIA_PLAY" && /removed from the document/i.test(message)) {
    void reportPageLog({ level: "debug", code: "stage-media-replaced", message, source: "board" });
    return;
  }
  // A blocked autoplay is the board's audio-start refusal: one code, one toast, one log line.
  if (code === "STAGE_MEDIA_PLAY") {
    reportAudioStartRefused(new Error(message));
    return;
  }
  void reportPageLog({
    level: "error",
    code: code.toLowerCase().replaceAll("_", "-"),
    message,
    source: "board",
  });
};

export function StageLayer({ stage, muted }: { stage: StageBeatView | null; muted?: boolean }) {
  const packId = stage?.packId ?? null;
  const [loaded, setLoaded] = useState<Loaded>(null);

  useEffect(() => {
    if (!packId || loaded?.packId === packId) return;
    let live = true;
    const url = `${pageServerOrigin()}/packs/${encodeURIComponent(packId)}/manifest.json`;
    fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        const manifest = (await response.json()) as RuntimePack;
        if (live) setLoaded({ packId, manifest });
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        logStageError(`The stage could not load pack ${packId}: ${message}`, STAGE_MANIFEST_LOAD);
      });
    return () => {
      live = false;
    };
  }, [packId, loaded?.packId]);

  const library = useMemo(
    () => (loaded ? stageLibraryFor(loaded.packId, loaded.manifest) : null),
    [loaded],
  );

  if (!stage || !library || loaded?.packId !== stage.packId) return null;
  return (
    <div className="bt-stage-layer" data-beat={stage.beat} data-binding={stage.binding ?? ""}>
      <StagePlayer
        library={library}
        beat={{ id: stage.beat, ref: stage.ref ?? undefined, key: stage.seq }}
        seed={`${stage.packId}:${stage.seq}`}
        muted={muted}
        onError={logStageError}
        onTowerCue={(cue) => {
          void reportPageLog({
            level: "debug",
            code: "stage-tower-cue",
            message: `Beat ${stage.beat} asked for tower cue ${cue}; the board does not drive the tower.`,
            source: "board",
          });
        }}
      />
    </div>
  );
}
