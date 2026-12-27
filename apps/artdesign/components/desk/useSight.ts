"use client";

// "See the ending" (#1327): the last two seconds, and then what the TV would do for three more.
import type { SourceAsset } from "@dark-tower/pack-core";
import { useEffect, useRef, useState } from "react";
import type { BeatTimeline } from "../../lib/beat-timeline.ts";
import { AFTER_MS, BEFORE_MS, goOn } from "../../lib/ending.ts";

export type Sight = { kind: "hold" | "loop" | "go-to"; timeline: BeatTimeline };

export function useSight(props: {
  timeline: BeatTimeline;
  assetOf: (id: string) => SourceAsset | undefined;
  /** Play from here. */
  play: (from: number) => void;
  /** It has been seen: stop, and stand here. */
  done: (at: number) => void;
  /** Where the playhead is now. It never leaves the beat. */
  setAt: (ms: number) => void;
  tower: { time: (ms: number) => void; end: (ms: number) => void };
}) {
  const { timeline, tower } = props;
  const long = timeline.durationMs;
  const [sight, setSight] = useState<Sight | null>(null);
  /** The beat's own end has gone by, so the Tower has nothing more to do. */
  const over = useRef(false);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const passed = () => {
    if (over.current) return;
    over.current = true;
    tower.end(long);
  };
  return {
    sight,
    clear: () => {
      clearTimeout(timer.current);
      setSight(null);
    },
    see: () => {
      const { ending } = timeline;
      const next = ending?.kind === "go-to" ? props.assetOf(ending.beat) : undefined;
      if (ending?.kind === "go-to" && next?.type !== "timeline") return;
      clearTimeout(timer.current);
      over.current = false;
      last.current = Math.max(0, long - BEFORE_MS);
      setSight({
        kind: ending?.kind ?? "hold",
        timeline:
          ending?.kind === "go-to" && next?.type === "timeline"
            ? goOn(timeline, next, ending.in)
            : timeline,
      });
      props.play(last.current);
    },
    onTime: (ms: number) => {
      if (sight?.kind === "loop" && ms < last.current) passed();
      if (sight?.kind === "go-to" && ms >= long) passed();
      last.current = ms;
      props.setAt(Math.min(ms, long));
      if (!over.current) tower.time(ms);
      else if (sight?.kind === "loop" && ms >= Math.min(AFTER_MS, long - 100)) props.done(ms);
    },
    onEnd: () => {
      passed();
      if (sight?.kind !== "hold") return props.done(long);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => props.done(long), AFTER_MS);
    },
  };
}
