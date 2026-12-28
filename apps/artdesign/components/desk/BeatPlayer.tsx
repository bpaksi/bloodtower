"use client";

// The beat as the TV plays it: the shared timeline player, on the desk's clock.
import {
  type StageErrorCode,
  type StageFoe,
  type StageLibrary,
  TimelinePlayer,
} from "@dark-tower/stage-player";
import { useMemo } from "react";
import { type Anchor, own } from "../../lib/authoring.ts";
import type { BeatTimeline } from "../../lib/beat-timeline.ts";
import { loadLineTiming } from "../editors/StagePreview.tsx";

/** Problems a piece with nothing in it always has. The desk shows that piece as missing. */
const EMPTY: readonly StageErrorCode[] = ["STAGE_ASSET", "STAGE_VOICE_NO_FILE"];

export function BeatPlayer(props: {
  timeline: BeatTimeline;
  library: StageLibrary;
  anchors: Readonly<Record<string, Anchor>>;
  at: number;
  /** Counts the author's jumps, so the player tells one from the time it reported itself. */
  jump: number;
  playing: boolean;
  /** Start again at the end of a beat that loops. */
  loop?: boolean | undefined;
  /** Who stands in the pictures that have a place for a foe. */
  foe?: StageFoe | undefined;
  /** The clip has nothing in it yet, and the desk says so. */
  missing: (clipId: string) => boolean;
  onTime: (ms: number) => void;
  onEnd: () => void;
  onError: (notice: { code: string; message: string }) => void;
}) {
  const { library: files, anchors } = props;
  const library = useMemo<StageLibrary>(
    () => ({
      ...files,
      loadLineTiming: (file) => loadLineTiming(files, file),
      mouthAnchor: (id) => own(anchors, id),
    }),
    [files, anchors],
  );
  return (
    <TimelinePlayer
      timeline={props.timeline}
      library={library}
      playing={props.playing}
      loop={props.loop}
      atMs={props.at}
      atKey={props.jump}
      foe={props.foe}
      onTime={props.onTime}
      onEnd={props.onEnd}
      onError={(message, code, clipId) => {
        if (clipId !== undefined && EMPTY.includes(code) && props.missing(clipId)) return;
        console.error(`[GF_STAGE] ${code}: ${message}`);
        props.onError({ code: "GF_STAGE", message: `${code}: ${message}` });
      }}
    />
  );
}
