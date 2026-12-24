"use client";

// The shape of a recording inside its piece on the timeline: where it is loud, and where it is still.
import { useEffect, useState } from "react";
import { errorText } from "../../lib/errors.ts";
import { waveOf } from "../../lib/wave.ts";
import { canDecode, decode, Unopened } from "../easel/sound/decode.ts";

type Shape = { peaks: number[]; ms: number };
/** Kept for the page: a recording's address changes when its file does. */
const known = new Map<string, Shape | null>();
const asked = new Map<string, Promise<void>>();
/** One at a time: a whole recording is large once it is opened. */
let queue: Promise<void> = Promise.resolve();

function shapeOf(url: string): Promise<void> {
  const before = asked.get(url);
  if (before) return before;
  const job = queue.then(async () => {
    try {
      const { peaks, seconds } = await decode(url, 600);
      known.set(url, { peaks, ms: seconds * 1000 });
    } catch (error) {
      const code = error instanceof Unopened ? error.code : "GF_INTERNAL";
      console.error(`[${code}] cannot draw the sound of ${url}: ${errorText(error)}`);
      known.set(url, null);
    }
  });
  asked.set(url, job);
  queue = job;
  return job;
}

export function Wave(props: {
  url: string;
  /** How long the piece is. An ambience or music longer than its recording plays it again. */
  ms: number;
  loops: boolean;
}) {
  const { url, ms, loops } = props;
  const [, again] = useState(0);
  useEffect(() => {
    if (known.has(url) || !canDecode()) return;
    let live = true;
    void shapeOf(url).then(() => {
      if (live) again((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [url]);
  const shape = known.get(url);
  if (!shape) return null;
  const bars = waveOf(shape.peaks, shape.ms, ms, loops);
  return (
    <svg
      className="wave"
      aria-hidden="true"
      preserveAspectRatio="none"
      viewBox={`0 0 ${bars.length * 2} 20`}
    >
      <path
        d={bars.map((tall, i) => `M${i * 2} ${10 - tall * 9}h1.1v${tall * 18}h-1.1z`).join("")}
      />
    </svg>
  );
}
