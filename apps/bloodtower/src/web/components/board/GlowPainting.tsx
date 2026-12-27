"use client";

import { type RuntimeAsset, timelineSchema } from "@dark-tower/pack-core";
import { type StageErrorCode, type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import { useMemo } from "react";

const BEAT_MS = 60_000;

/** A painting and its glow mask as the smallest beat there is: one picture with one light, looped. */
export function glowLibrary(painting: string, mask: string): StageLibrary {
  const image = (file: string) => ({ type: "atomic", kind: "image", file }) as const;
  const assets: Record<string, RuntimeAsset> = {
    painting: image(painting),
    mask: { ...image(mask), mask_of: "painting" },
    beat: timelineSchema.parse({
      type: "timeline",
      durationMs: BEAT_MS,
      clips: [
        { id: "p1", track: "picture", ref: "painting", startMs: 0, durationMs: BEAT_MS },
        { id: "e1", track: "visual", picture: "p1", kind: "light", mask: "mask" },
      ],
      ending: { kind: "loop" },
    }),
  };
  return { assets };
}

/**
 * Candlelight on a painting that has a glow mask and no timeline (DEC-401): white is where light
 * falls. It fills its box, over the plain painting, which stays when the light cannot be drawn.
 */
export function GlowPainting({
  painting,
  mask,
  onStart,
  onError,
}: {
  /** Addresses of the two files. */
  painting: string;
  mask: string;
  onStart?: () => void;
  onError: (message: string, code: StageErrorCode) => void;
}) {
  const library = useMemo(() => glowLibrary(painting, mask), [painting, mask]);
  return (
    <StagePlayer
      library={library}
      beat={{ id: "glow", ref: "beat" }}
      muted
      onBeatStart={onStart}
      onError={onError}
    />
  );
}
