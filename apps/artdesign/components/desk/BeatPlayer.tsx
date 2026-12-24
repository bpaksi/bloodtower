"use client";

// The picture the TV shows at a moment of the beat, and its clock while it plays.
// TODO(#1298): replaced by the stage player's own timeline player from #1294 before this ships.
import type { StageLibrary } from "@dark-tower/stage-player";
import { useEffect, useRef } from "react";
import { type BeatTimeline, wordsOf } from "../../lib/beat-timeline.ts";
import { pictureAt } from "../../lib/timeline-edit.ts";

export function BeatPlayer(props: {
  timeline: BeatTimeline;
  library: StageLibrary;
  at: number;
  playing: boolean;
  onTime: (ms: number) => void;
  onEnd: () => void;
  onError: (code: string, message: string) => void;
  children?: React.ReactNode;
}) {
  const { timeline, library, at, playing } = props;
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let now = latest.current.at;
    let frame = requestAnimationFrame(function tick(time) {
      now += Math.max(0, time - last);
      last = time;
      const { timeline: beat, onTime, onEnd } = latest.current;
      onTime(Math.min(now, beat.durationMs));
      if (now >= beat.durationMs) onEnd();
      else frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  const picture = pictureAt(timeline, at);
  const asset = picture && library.assets[picture.ref];
  const file = asset?.type === "atomic" ? asset.file : undefined;
  const line = timeline.clips.find(
    (clip) =>
      clip.track === "dialogue" && at >= clip.startMs && at < clip.startMs + clip.durationMs,
  );
  const words = line?.track === "dialogue" ? wordsOf(library.assets as never, line) : undefined;
  return (
    <>
      {file && library.resolveUrl && (
        // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
        <img alt="" src={library.resolveUrl(file)} />
      )}
      {words && <p className="caption">{words}</p>}
    </>
  );
}
