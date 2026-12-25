// Which beat is on, so long after a beat began, when every ending is followed (decision 0007). Pure.
// The TV and the host both go by this, so they agree without telling each other every step.
import type { RuntimeAsset } from "./assets.ts";
import type { Ending, Timeline } from "./timeline.ts";

export type BeatLookup = (id: string) => RuntimeAsset | undefined;
/** How one picture takes over from another. */
export type PictureIn = NonNullable<Extract<Ending, { kind: "go-to" }>["in"]>;

export type BeatPosition = {
  readonly ref: string;
  readonly timeline: Timeline;
  /** How far into it. Past its length only when it holds. */
  readonly ms: number;
  /** How many times it played through before, back to back or by way of other beats. */
  readonly round: number;
  /** Nothing follows: it holds its last picture. */
  readonly ended: boolean;
  /** When this round of it began, counted from the start of the first beat. */
  readonly beganMs: number;
};

const timelineOf = (lookup: BeatLookup, ref: string): Timeline | undefined => {
  const asset = lookup(ref);
  return asset?.type === "timeline" ? asset : undefined;
};

/** The timeline that plays after this one, when its ending names one the pack has. */
export function nextBeat(
  lookup: BeatLookup,
  timeline: Timeline,
): { readonly ref: string; readonly timeline: Timeline; readonly in?: PictureIn } | undefined {
  const { ending } = timeline;
  if (ending?.kind !== "go-to") return undefined;
  const next = timelineOf(lookup, ending.beat);
  return next && { ref: ending.beat, timeline: next, ...(ending.in ? { in: ending.in } : {}) };
}

/** A beat and every beat its ending leads to, each once, in the order they first play. */
export function beatsFrom(lookup: BeatLookup, ref: string): string[] {
  const seen: string[] = [];
  let id: string | undefined = ref;
  while (id !== undefined && !seen.includes(id)) {
    const timeline = timelineOf(lookup, id);
    if (timeline === undefined) break;
    seen.push(id);
    id = nextBeat(lookup, timeline)?.ref;
  }
  return seen;
}

/** Where play is `elapsedMs` after `ref` began. `undefined` when `ref` is no timeline. */
export function positionAt(
  lookup: BeatLookup,
  ref: string,
  elapsedMs: number,
): BeatPosition | undefined {
  const order = beatsFrom(lookup, ref);
  const legs = order.flatMap((id) => {
    const timeline = timelineOf(lookup, id);
    return timeline === undefined ? [] : [{ ref: id, timeline }];
  });
  const last = legs.at(-1);
  if (last === undefined) return undefined;
  let beganMs = 0;
  const at = Math.max(0, elapsedMs);
  for (const leg of legs) {
    if (at < beganMs + leg.timeline.durationMs) {
      return { ...leg, ms: at - beganMs, round: 0, ended: false, beganMs };
    }
    beganMs += leg.timeline.durationMs;
  }
  // What comes after the last one: itself, one of the beats before it, or nothing.
  const { ending } = last.timeline;
  const back = nextBeat(lookup, last.timeline)?.ref;
  const from =
    ending?.kind === "loop" ? legs.length - 1 : back === undefined ? -1 : order.indexOf(back);
  const ring = from < 0 ? [] : legs.slice(from);
  const length = ring.reduce((sum, leg) => sum + leg.timeline.durationMs, 0);
  if (length <= 0) {
    beganMs -= last.timeline.durationMs;
    return { ...last, ms: at - beganMs, round: 0, ended: true, beganMs };
  }
  const times = Math.floor((at - beganMs) / length);
  beganMs += times * length;
  for (const leg of ring) {
    if (at < beganMs + leg.timeline.durationMs) {
      return { ...leg, ms: at - beganMs, round: times + 1, ended: false, beganMs };
    }
    beganMs += leg.timeline.durationMs;
  }
  return undefined;
}
