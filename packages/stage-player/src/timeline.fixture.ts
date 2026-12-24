// A small beat for the timeline tests.
import { type Timeline, type TimelineClip, timelineSchema } from "@dark-tower/pack-core";

/** A timeline from clips written short: `strength` and the like may be left out, as in a pack. */
export const beat = (durationMs: number, ...clips: Record<string, unknown>[]): Timeline =>
  timelineSchema.parse({ type: "timeline", durationMs, clips });

export const picture = (
  id: string,
  startMs: number,
  durationMs: number,
  into?: string,
  ms = 1000,
) => ({
  id,
  track: "picture",
  ref: `img-${id}`,
  startMs,
  durationMs,
  ...(into === undefined
    ? {}
    : { in: into === "cut" ? { kind: into } : { kind: into, durationMs: ms } }),
});

export const line = (id: string, startMs: number, durationMs: number, voice = true) => ({
  id,
  track: "dialogue",
  caption: `cap-${id}`,
  ...(voice ? { voice: `vo-${id}` } : {}),
  startMs,
  durationMs,
});

export const bed = (
  track: "ambience" | "music" | "effects",
  id: string,
  startMs: number,
  durationMs: number,
  more: Partial<TimelineClip> & Record<string, unknown> = {},
) => ({ id, track, ref: `snd-${id}`, startMs, durationMs, ...more });
