"use client";

import { type RuntimeAsset, timelineSchema } from "@dark-tower/pack-core";
import {
  type StageErrorCode,
  type StageFoe,
  type StageLibrary,
  StagePlayer,
} from "@dark-tower/stage-player";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { hasGraphicsCard } from "../../lib/graphicsCard.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import type { RoomPicture } from "./roomPicture.ts";
import { holdStagePlaying, logStageError } from "./StageLayer.tsx";

/*
 * A living picture inside a panel (#1403, #1409, #1411, #1412): a StagePlayer with no sound over the
 * still painting. The still stays under it, so the frame is never empty, and it is what shows when
 * the graphics card is missing or gives up. `StageLayer` alone plays sound.
 */

/** A page that opens this long after the room began joins it; before that it just begins. */
const JOIN_AFTER_MS = 1_500;

const BEAT_MS = 60_000;

/** This TV cannot draw living pictures at all. Once a page: it is the TV's, not the picture's. */
export const LIVE_PICTURE_STILL = "live-picture-still";
let stillTold = false;

const tellStill = (): void => {
  if (stillTold) return;
  stillTold = true;
  void reportPageLog({
    level: "info",
    code: LIVE_PICTURE_STILL,
    message: "This browser has no graphics card to draw with, so rooms and foes stand still.",
    source: "board",
  });
};

/** A painting as the smallest living beat: mist over it, and sparks where a fire would throw them. */
export function atmosphereLibrary(painting: string, sparks: boolean): StageLibrary {
  const assets: Record<string, RuntimeAsset> = {
    painting: { type: "atomic", kind: "image", file: painting } as const,
    beat: timelineSchema.parse({
      type: "timeline",
      durationMs: BEAT_MS,
      clips: [
        { id: "p1", track: "picture", ref: "painting", startMs: 0, durationMs: BEAT_MS },
        { id: "mist", track: "visual", picture: "p1", kind: "mist", strength: 0.7 },
        ...(sparks
          ? [
              {
                id: "sparks",
                track: "visual",
                row: 1,
                picture: "p1",
                kind: "sparks",
                place: { x: 0.1, y: 0.35, width: 0.8, height: 0.6 },
                strength: 0.6,
              },
            ]
          : []),
      ],
      ending: { kind: "loop" },
    }),
  };
  return { assets };
}

const NO_PICTURES: readonly string[] = [];

/**
 * The shape of the tallest of some pictures. A frame of that shape shows each of them up to its top:
 * a wider one loses only its sides. Null until one is known.
 */
function useTallest(urls: readonly string[]): number | null {
  const [shapes, setShapes] = useState<ReadonlyMap<string, number>>(new Map());
  useEffect(() => {
    const images = urls.map((url) => {
      const image = new Image();
      image.onload = () => {
        const { naturalWidth, naturalHeight } = image;
        if (naturalHeight > 0) {
          setShapes((old) => new Map([...old, [url, naturalWidth / naturalHeight]]));
        }
      };
      // One that does not load is the player's and the still's to tell.
      image.src = url;
      return image;
    });
    return () => {
      for (const image of images) image.onload = null;
    };
  }, [urls]);
  const known = urls.flatMap((url) => shapes.get(url) ?? []);
  return known.length === 0 ? null : Math.min(...known);
}

export function LivePicture({
  id,
  playKey,
  library,
  beatRef,
  elapsedMs = 0,
  foe,
  headOf = NO_PICTURES,
  under,
  fallback,
}: {
  /** What it is, for the log and the tests. */
  id: string;
  /** Another one starts another picture. */
  playKey: string;
  /** Keep it stable: a new object starts the picture again. */
  library: StageLibrary;
  beatRef: string;
  elapsedMs?: number;
  foe?: StageFoe | undefined;
  /**
   * The addresses of its pictures, when they are of a figure whose head must stay in the frame. Keep
   * it stable: a new list measures them again.
   */
  headOf?: readonly string[];
  /** The still that shows under it while its own pictures load. */
  under: ReactNode;
  /** What shows when it cannot be drawn. Left out: `under`. */
  fallback?: ReactNode;
}) {
  const [lost, setLost] = useState<string | null>(null);
  // Read once: a later clock of the same picture starts nothing again.
  const [joined] = useState(() => (elapsedMs >= JOIN_AFTER_MS ? { playKey, elapsedMs } : null));
  const shape = useTallest(headOf);
  const draws = hasGraphicsCard();
  const live = lost !== playKey && draws;
  useEffect(() => {
    if (!draws) tellStill();
  }, [draws]);
  useEffect(() => (live ? holdStagePlaying() : undefined), [live]);
  const failed = (message: string, code: StageErrorCode) => {
    logStageError(`${id}: ${message}`, code);
    // A TV that cannot keep up draws less sharp and goes on.
    if (code !== "STAGE_SLOW") setLost(playKey);
  };
  return (
    <div
      className="bt-live-picture"
      data-live-picture={id}
      data-live={live ? "playing" : "still"}
      data-framed={headOf.length === 0 ? undefined : "top"}
      style={shape === null ? undefined : ({ "--picture-shape": shape } as CSSProperties)}
    >
      {live ? under : (fallback ?? under)}
      {live ? (
        <div className="bt-live-canvas" data-foe-cutout={foe?.ref}>
          <StagePlayer
            library={library}
            beat={{
              id,
              ref: beatRef,
              key: playKey,
              elapsedMs: joined?.playKey === playKey ? joined.elapsedMs : undefined,
            }}
            foe={foe}
            muted
            cameraMoves
            onError={failed}
          />
        </div>
      ) : null}
    </div>
  );
}

/** A room's own beat, with its first picture still under it. */
export function RoomLivePicture({
  picture,
  foe,
  head = false,
  under,
  fallback,
}: {
  picture: RoomPicture;
  foe?: StageFoe | undefined;
  /** It shows a figure whose head must stay in the frame. */
  head?: boolean;
  under: ReactNode;
  fallback?: ReactNode;
}) {
  return (
    <LivePicture
      id={picture.beat}
      playKey={String(picture.seq)}
      library={picture.library}
      beatRef={picture.ref}
      elapsedMs={picture.elapsedMs}
      foe={foe}
      headOf={head ? picture.pictures : undefined}
      under={under}
      fallback={fallback}
    />
  );
}
