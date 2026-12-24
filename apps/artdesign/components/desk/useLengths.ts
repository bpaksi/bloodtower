"use client";

// How long each recording really is, read from the file's own header. Nothing is played.
import { useEffect, useState } from "react";
import type { Lengths } from "../../lib/beat-timeline.ts";

/** Kept for the page: a recording's address changes when its file does. */
const known = new Map<string, number | null>();
const asked = new Map<string, Promise<void>>();

export function measure(url: string): Promise<void> {
  const before = asked.get(url);
  if (before) return before;
  const job = new Promise<void>((resolve) => {
    const audio = new Audio();
    const done = (length: number | null) => {
      known.set(url, length);
      audio.removeAttribute("src");
      resolve();
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const ms = audio.duration * 1000;
      done(Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null);
    };
    audio.onerror = () => {
      console.error(`[GF_MEDIA_LOAD] cannot read how long ${url} is`);
      done(null);
    };
    audio.src = url;
  });
  asked.set(url, job);
  return job;
}

/** The length read before, undefined when it has not been read. */
export const lengthRead = (url: string): number | null | undefined => known.get(url);

/**
 * The lengths of these recordings (asset id → address): undefined while it is being read, null when
 * it cannot be.
 */
export function useLengths(urls: Readonly<Record<string, string>>): Lengths {
  const [, again] = useState(0);
  const list = Object.values(urls).join("\n");
  useEffect(() => {
    let live = true;
    const waiting = list.split("\n").filter((url) => url !== "" && !known.has(url));
    if (waiting.length === 0) return;
    void Promise.all(waiting.map(measure)).then(() => {
      if (live) again((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [list]);
  return (id) => {
    const url = Object.hasOwn(urls, id) ? urls[id] : undefined;
    return url === undefined ? undefined : known.get(url);
  };
}
