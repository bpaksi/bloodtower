// Every edit of a beat's timeline (#1299), one piece at a time. Each takes a timeline and gives a new
// one, or says in words why it cannot. Times move in tenths of a second and stick to the edges of
// other pieces and to the playhead. Pure.

import {
  type Ending,
  type FoeShadow,
  type FoeSlot,
  type FoeTint,
  foeSlotSchema,
  freeVisualRow,
  type PictureTransition,
  type Place,
  transitionMs,
  VISUAL_RULES,
  type VisualKind,
} from "@dark-tower/pack-core";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  type CameraClip,
  clipOf,
  type DialogueClip,
  laneOf,
  type Move,
  OLD_BED_FADE_MS,
  type PictureClip,
  type SoundClip,
  spanOf,
  TOWER_CLIP_MS,
  type Track,
  type TransitionKind,
  type VisualClip,
} from "./beat-timeline.ts";

export { transitionMs };

export type Edited = {
  timeline: BeatTimeline;
  /** The clip to show next. */
  select?: string | null | undefined;
  /** Something the author should know about what just happened. */
  said?: string | undefined;
};
export type Refused = { refused: string };
export type EditResult = Edited | Refused;

export const STEP_MS = 100;
export const LEAST_MS = 500;
export const MOST_MS = 10 * 60_000;
export const NEW_EFFECT_MS = 2000;
export const NEW_TRANSITION_MS = 1000;
/** An empty beat is drawn this long, so there is somewhere to put the first piece. */
export const EMPTY_BEAT_MS = 10_000;
const SNAP_MS = 250;

export const tenth = (ms: number): number => Math.round(ms / STEP_MS) * STEP_MS;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/** The nearest tenth of a second, but never past an edge that is not on one. */
const inTenths = (value: number, low: number, high: number) => clamp(tenth(value), low, high);

/** A clip with a time of its own. The others take theirs from a line or a picture. */
type TimedClip = Exclude<BeatClip, { track: "mouth" | "camera" | "visual" }>;
const isTimed = (clip: BeatClip): clip is TimedClip =>
  clip.track !== "mouth" && clip.track !== "camera" && clip.track !== "visual";
const isBed = (clip: BeatClip): clip is SoundClip =>
  clip.track === "ambience" || clip.track === "music";

export const rowOf = (clip: BeatClip): number => ("row" in clip ? (clip.row ?? 0) : 0);

/** Clips of one row, in time order. */
export const inRow = (timeline: BeatTimeline, track: Track, row = 0): BeatClip[] =>
  timeline.clips
    .filter((clip) => clip.track === track && rowOf(clip) === row)
    .sort((a, b) => spanOf(a, timeline).start - spanOf(b, timeline).start);

/**
 * The other clips a clip shares its row with, so none may lie over another. Movements and effects of two
 * pictures may, as the pictures do. A Tower sound is only a start, so it is in nobody's way.
 */
function matesOf(timeline: BeatTimeline, clip: BeatClip, assets: Assets): BeatClip[] {
  const lane = laneOf(clip, assets);
  if (lane === "sound") return [];
  return inRow(timeline, clip.track, rowOf(clip)).filter(
    (mate) =>
      mate.id !== clip.id &&
      laneOf(mate, assets) === lane &&
      !("picture" in clip && "picture" in mate && mate.picture !== clip.picture),
  );
}

export const picturesOf = (timeline: BeatTimeline): PictureClip[] =>
  inRow(timeline, "picture").filter((clip) => clip.track === "picture");

/** The picture on screen at a time: the last one that has begun. */
export const pictureAt = (timeline: BeatTimeline, at: number): PictureClip | undefined =>
  picturesOf(timeline).findLast((clip) => clip.startMs <= at);

/** When a picture has come in, and is still the one on screen: the next can begin at that very moment. */
export function wholeAt(timeline: BeatTimeline, clip: PictureClip): number {
  const whole = clip.startMs + transitionMs(clip);
  const next = picturesOf(timeline).find(({ startMs }) => startMs > clip.startMs);
  return next ? Math.max(clip.startMs, Math.min(whole, next.startMs - 1)) : whole;
}

const freshId = (timeline: BeatTimeline, kind: string): string => {
  const taken = new Set(timeline.clips.map((clip) => clip.id));
  for (let n = 1; ; n++) if (!taken.has(`${kind}-${n}`)) return `${kind}-${n}`;
};

const KIND: Record<Track, string> = {
  picture: "picture",
  camera: "movement",
  visual: "visual",
  dialogue: "line",
  mouth: "mouth",
  ambience: "ambience",
  music: "music",
  effects: "effect",
  tower: "tower",
};

/** Put one changed clip back. */
const replace = (timeline: BeatTimeline, next: BeatClip): BeatTimeline => ({
  ...timeline,
  clips: timeline.clips.map((clip) => (clip.id === next.id ? next : clip)),
});

/**
 * Bring the rest in line after a change: the beat ends with its last piece, a bed that ran to the old
 * end runs to the new one, a movement stays inside its picture, an effect goes where its picture goes, and nothing points at a piece that
 * has gone.
 */
export function settleTimeline(before: BeatTimeline, next: BeatTimeline): BeatTimeline {
  const known = new Map(next.clips.map((clip) => [clip.id, clip]));
  let clips = next.clips.filter((clip) => {
    if (clip.track === "camera" || clip.track === "visual")
      return known.get(clip.picture)?.track === "picture";
    if (clip.track === "mouth") return known.get(clip.follows)?.track === "dialogue";
    return true;
  });
  clips = metPictures(effectsAlong(before, clips));
  const end = (some: BeatClip[]) =>
    Math.max(0, ...some.filter(isTimed).map((clip) => clip.startMs + clip.durationMs));
  const was = new Map(before.clips.map((clip) => [clip.id, clip]));
  const follows = (clip: BeatClip): clip is SoundClip => {
    const old = was.get(clip.id);
    return (
      isBed(clip) &&
      old !== undefined &&
      isBed(old) &&
      old.startMs + old.durationMs === before.durationMs &&
      old.startMs === clip.startMs &&
      old.durationMs === clip.durationMs &&
      // Another one after it on its row has taken over the end.
      !clips.some(
        (other) =>
          other.id !== clip.id &&
          other.track === clip.track &&
          rowOf(other) === rowOf(clip) &&
          spanOf(other, next).start >= clip.startMs,
      )
    );
  };
  const others = clips.filter((clip) => !follows(clip));
  const durationMs = others.some(isTimed) ? end(others) : end(clips);
  clips = clips.map((clip) => {
    if (follows(clip) && durationMs - clip.startMs >= LEAST_MS) {
      const ms = durationMs - clip.startMs;
      return { ...clip, durationMs: ms, ...cappedFades(clip, ms) };
    }
    return isTimed(clip) && ("fadeInMs" in clip || "fadeOutMs" in clip)
      ? { ...clip, ...cappedFades(clip, clip.durationMs) }
      : clip;
  });
  clips = effectsInside(insideTheirPictures(clips));
  return { ...next, clips, durationMs: end(clips) };
}

/** A transition is no longer than its picture, and two pictures overlap no longer than it. */
function metPictures(clips: BeatClip[]): BeatClip[] {
  const pictures = clips
    .filter((clip): clip is PictureClip => clip.track === "picture")
    .sort((a, b) => a.startMs - b.startMs)
    .map((clip, i, all) => {
      if (clip.in === undefined || clip.in.kind === "cut") return clip;
      // Nothing comes before the first picture, so it can only come in from black.
      const kind = i === 0 ? "through-black" : clip.in.kind;
      // It has come in before the next one begins to.
      const next = all[i + 1]?.startMs ?? Number.POSITIVE_INFINITY;
      const durationMs = Math.min(clip.in.durationMs, clip.durationMs, next - clip.startMs);
      return kind === clip.in.kind && durationMs === clip.in.durationMs
        ? clip
        : { ...clip, in: { kind, durationMs } };
    });
  const now = new Map(
    pictures.map((clip, i) => {
      const next = pictures[i + 1];
      const last = next ? next.startMs + transitionMs(next) : Number.POSITIVE_INFINITY;
      const over = clip.startMs + clip.durationMs > last;
      return [clip.id, over ? { ...clip, durationMs: last - clip.startMs } : clip];
    }),
  );
  return clips.map((clip) => now.get(clip.id) ?? clip);
}

/** Movements stay inside their picture, in order. One with no time left in it goes. */
function insideTheirPictures(clips: BeatClip[]): BeatClip[] {
  const moved = new Map<string, CameraClip | undefined>();
  for (const picture of clips) {
    if (picture.track !== "picture") continue;
    const last = picture.startMs + picture.durationMs;
    let free = picture.startMs;
    const own = clips
      .filter((clip): clip is CameraClip => clip.track === "camera" && clip.picture === picture.id)
      .sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
    for (const clip of own) {
      if (clip.fit) continue;
      const startMs = Math.max(free, Math.min(clip.startMs ?? 0, last - LEAST_MS));
      const durationMs = Math.min(clip.durationMs ?? 0, last - startMs);
      const same = startMs === clip.startMs && durationMs === clip.durationMs;
      const fits = durationMs >= Math.min(LEAST_MS, clip.durationMs ?? 0) && durationMs > 0;
      moved.set(clip.id, same ? clip : fits ? { ...clip, startMs, durationMs } : undefined);
      if (fits) free = startMs + durationMs;
    }
  }
  return clips.flatMap((clip) => {
    if (!moved.has(clip.id)) return [clip];
    const now = moved.get(clip.id);
    return now ? [now] : [];
  });
}

/** An effect with times of its own keeps its place in a picture that was moved. */
function effectsAlong(before: BeatTimeline, clips: BeatClip[]): BeatClip[] {
  return clips.map((clip) => {
    if (clip.track !== "visual") return clip;
    const old = clipOf(before, clip.picture);
    const now = clips.find((other) => other.id === clip.picture);
    if (old?.track !== "picture" || now?.track !== "picture") return clip;
    const by = now.startMs - old.startMs;
    // A picture that only got a new start, or a new end, has not taken its effects anywhere.
    if (by === 0 || now.durationMs !== old.durationMs) return clip;
    return {
      ...clip,
      ...(clip.startMs === undefined ? {} : { startMs: clip.startMs + by }),
      ...(clip.atMs === undefined ? {} : { atMs: clip.atMs + by }),
    };
  });
}

/**
 * An effect with times of its own stays inside its picture. One with no time left in it goes, and so
 * does a figure whose one pass was in the part that was cut away.
 */
function effectsInside(clips: BeatClip[]): BeatClip[] {
  return clips.flatMap((clip): BeatClip[] => {
    if (clip.track !== "visual") return [clip];
    const picture = clips.find((other) => other.id === clip.picture);
    if (picture?.track !== "picture") return [clip];
    const end = picture.startMs + picture.durationMs;
    const startMs = Math.max(clip.startMs ?? 0, picture.startMs);
    const last =
      clip.startMs === undefined ? end : Math.min(clip.startMs + (clip.durationMs ?? 0), end);
    if (last <= startMs) return [];
    if (clip.atMs !== undefined && (clip.atMs < startMs || clip.atMs >= last)) return [];
    return clip.startMs === undefined ? [clip] : [{ ...clip, startMs, durationMs: last - startMs }];
  });
}

function cappedFades(clip: SoundClip, ms: number): Partial<SoundClip> {
  const half = Math.floor(ms / 2);
  return {
    ...(clip.fadeInMs === undefined ? {} : { fadeInMs: Math.min(clip.fadeInMs, half) }),
    ...(clip.fadeOutMs === undefined ? {} : { fadeOutMs: Math.min(clip.fadeOutMs, half) }),
  };
}

const done = (
  before: BeatTimeline,
  next: BeatTimeline,
  more: Omit<Edited, "timeline"> = {},
): Edited => ({ timeline: settleTimeline(before, next), ...more });

const GONE: Refused = { refused: "That piece is not on the timeline any more." };

export type Change = "move" | "start" | "end";
export type Snap = { playhead: number; zoom: number };

/**
 * Move a clip, or one of its ends, to a time. It stops at the pieces beside it: only two pictures may
 * overlap, and only for as long as the transition between them.
 */
export function moveClip(
  timeline: BeatTimeline,
  id: string,
  change: Change,
  to: number,
  snap?: Snap,
  /** What each Tower clip does is in the piece it plays. */
  assets: Assets = {},
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip === undefined) return GONE;
  if (clip.track === "mouth") return { refused: "A mouth moves with its line. Move the line." };
  const cue = laneOf(clip, assets) === "sound";
  if (cue && change !== "move")
    return { refused: "The Tower plays a sound to its end. Only its start can be moved." };
  const { start, end } = spanOf(clip, timeline);
  const length = end - start;

  let low = 0;
  let high = MOST_MS;
  if (clip.track === "camera" || clip.track === "visual") {
    const picture = clipOf(timeline, clip.picture);
    if (picture?.track !== "picture") return GONE;
    low = picture.startMs;
    high = picture.startMs + picture.durationMs;
  }
  // The clip was between these two, and it stays between them.
  const mates = matesOf(timeline, clip, assets);
  const before = mates.filter((mate) => middle(mate, timeline) < (start + end) / 2).at(-1);
  const after = mates.find((mate) => middle(mate, timeline) >= (start + end) / 2);
  if (before) {
    const over = clip.track === "picture" ? transitionMs(clip) : 0;
    low = Math.max(low, spanOf(before, timeline).end - Math.min(over, length));
    // A picture never begins before the one it follows has been seen.
    if (clip.track === "picture") low = Math.max(low, spanOf(before, timeline).start + LEAST_MS);
  }
  if (after) {
    const over = after.track === "picture" ? transitionMs(after) : 0;
    const next = spanOf(after, timeline).start;
    high = Math.min(high, next + over);
    // Nor does it wait until the next one is coming in.
    if (change === "move" && clip.track === "picture")
      high = Math.min(high, next - LEAST_MS + length);
  }

  const edges = snap
    ? [
        0,
        timeline.durationMs,
        snap.playhead,
        ...timeline.clips
          .filter((other) => other.id !== id && !tied(other, id))
          .flatMap((other) => {
            const { start, end } = spanOf(other, timeline);
            return laneOf(other, assets) === "sound" ? [start] : [start, end];
          }),
      ]
    : [];
  const stick = (at: number): number => {
    const near = edges.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a), Infinity);
    return Math.abs(near - at) < SNAP_MS / (snap?.zoom ?? 1) ? near : at;
  };

  let next = { start, end };
  if (change === "start") {
    next.start = inTenths(stick(to), low, end - LEAST_MS);
  } else if (change === "end") {
    next.end = inTenths(stick(to), start + LEAST_MS, Math.max(start + LEAST_MS, high));
  } else {
    let at = stick(to);
    if (at === to && !cue) at = stick(to + length) - length;
    at = inTenths(at, low, Math.max(low, high - length));
    next = { start: at, end: at + length };
  }
  if (next.start === start && next.end === end) return { timeline, select: id };
  const time = { startMs: next.start, durationMs: next.end - next.start };
  const moved: BeatClip =
    clip.track === "camera"
      ? { ...clip, fit: false, ...time }
      : clip.track === "visual"
        ? movedEffect(clip, start, time, change)
        : clip.track === "picture" || clip.track === "dialogue" || clip.track === "tower"
          ? { ...clip, ...time }
          : { ...clip, ...time, ...cappedFades(clip, time.durationMs) };
  return done(timeline, replace(timeline, moved), { select: id });
}

/** A figure's one pass goes with its clip, and stays inside it. */
function movedEffect(
  clip: VisualClip,
  from: number,
  time: { startMs: number; durationMs: number },
  change: Change,
): VisualClip {
  if (clip.atMs === undefined) return { ...clip, ...time };
  const at = clip.atMs + (change === "move" ? time.startMs - from : 0);
  return { ...clip, ...time, atMs: clamp(at, time.startMs, time.startMs + time.durationMs - 1) };
}

const middle = (clip: BeatClip, timeline: BeatTimeline): number => {
  const { start, end } = spanOf(clip, timeline);
  return (start + end) / 2;
};
/** A clip that takes its time from this one is no edge to stick to. */
const tied = (clip: BeatClip, id: string): boolean =>
  (clip.track === "mouth" && clip.follows === id) ||
  ((clip.track === "camera" || clip.track === "visual") && clip.picture === id);

/** Cut a clip in two at the playhead. */
export function splitClip(timeline: BeatTimeline, id: string, at: number): EditResult {
  const clip = clipOf(timeline, id);
  if (clip === undefined) return GONE;
  if (clip.track === "mouth" || clip.track === "tower" || clip.track === "dialogue")
    return {
      refused:
        clip.track === "tower"
          ? "A Tower piece cannot be split. Add another one."
          : "A line is one recording, so it cannot be split.",
    };
  if (clip.track === "visual" && clip.atMs !== undefined)
    return { refused: "It passes once, so there is nothing to split." };
  const { start, end } = spanOf(clip, timeline);
  const cut = tenth(at);
  if (cut - start < LEAST_MS || end - cut < LEAST_MS)
    return { refused: "Put the playhead inside the piece, at least half a second from its ends." };
  if (clip.track === "picture" && pictureAt(timeline, cut)?.id !== id)
    return { refused: "The next picture is already coming in here. Move the playhead back." };
  const second = freshId(timeline, KIND[clip.track]);
  const [a, b] = [
    { startMs: start, durationMs: cut - start },
    { startMs: cut, durationMs: end - cut },
  ];
  const pair: BeatClip[] =
    clip.track === "camera"
      ? [
          { ...clip, fit: false, ...a },
          { ...clip, id: second, fit: false, ...b },
        ]
      : clip.track === "picture"
        ? [
            { ...clip, ...a },
            { ...clip, id: second, ...b, in: undefined },
          ]
        : clip.track === "visual"
          ? [
              { ...clip, ...a },
              { ...clip, id: second, ...b },
            ]
          : [
              { ...clip, ...a, ...cappedFades(clip, a.durationMs), fadeOutMs: undefined },
              {
                ...clip,
                id: second,
                ...b,
                ...cappedFades(clip, b.durationMs),
                fadeInMs: undefined,
              },
            ];
  // Each half of a picture keeps the part of the movement that played over it, and its effects.
  const extra: BeatClip[] = [];
  const clips = timeline.clips.flatMap((other): BeatClip[] => {
    if (other.id === id) return pair;
    if (clip.track === "picture" && other.track === "visual" && other.picture === id) {
      const known = { ...timeline, clips: [...timeline.clips, ...extra] };
      const halves = visualHalves(other, cut, second, freshId(known, KIND.visual));
      extra.push(...halves.slice(1));
      return halves.slice(0, 1);
    }
    if (clip.track !== "picture" || other.track !== "camera" || other.picture !== id)
      return [other];
    if (other.fit) {
      extra.push({ ...other, id: freshId(timeline, KIND.camera), picture: second });
      return [other];
    }
    return [(other.startMs ?? 0) >= cut ? { ...other, picture: second } : other];
  });
  return done(
    timeline,
    { ...timeline, clips: [...clips, ...extra].map(plain) },
    { select: second },
  );
}

/** An effect on a picture that was cut in two: one on each half it was seen in. */
function visualHalves(clip: VisualClip, cut: number, second: string, id: string): VisualClip[] {
  const { startMs, durationMs, atMs } = clip;
  const later = { ...clip, picture: second };
  // One pass of a figure is on one side of the cut.
  if (startMs === undefined || durationMs === undefined) {
    if (atMs !== undefined) return [atMs < cut ? clip : later];
    return [clip, { ...later, id }];
  }
  if (startMs >= cut) return [later];
  if (startMs + durationMs <= cut) return [clip];
  const ends = { ...clip, durationMs: cut - startMs };
  const goesOn = { ...later, startMs: cut, durationMs: startMs + durationMs - cut };
  if (atMs !== undefined) return [atMs < cut ? ends : goesOn];
  return [ends, { ...goesOn, id }];
}

/** Without the fields that are only there as `undefined`. */
const plain = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/** Take a clip off. Its row goes with the last piece on it. */
export function removeClip(
  timeline: BeatTimeline,
  id: string,
  name: string,
  assets: Assets = {},
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip === undefined) return GONE;
  const next = { ...timeline, clips: timeline.clips.filter((other) => other.id !== id) };
  const lane = laneOf(clip, assets);
  const emptied = !inRow(next, clip.track, rowOf(clip)).some(
    (other) => laneOf(other, assets) === lane,
  );
  return done(timeline, next, {
    select: null,
    said: emptied
      ? `${name} is removed. Nothing is left on that row, so it has gone too.`
      : `${name} is removed.`,
  });
}

export type NewPiece =
  | { track: "picture"; ref: string }
  | { track: "camera"; move?: Move | undefined }
  | {
      track: "dialogue";
      caption?: string | undefined;
      voice?: string | undefined;
      lengthMs: number;
    }
  | { track: "ambience" | "music" | "effects"; ref: string; lengthMs?: number | undefined }
  /** Lights last. A sound is a start, and its length only says how long it is drawn. */
  | { track: "tower"; lane: "lights" | "sound"; ref: string; lengthMs?: number | undefined };

/**
 * Add a piece at the playhead. It shortens the piece it lands on, or goes to the next free place. A
 * new row's first picture, ambience or music starts with the beat.
 */
export function addClip(
  timeline: BeatTimeline,
  piece: NewPiece,
  at: number,
  where: { row?: number | undefined; newRow?: boolean | undefined } = {},
  assets: Assets = {},
): EditResult {
  const { track } = piece;
  const id = freshId(timeline, KIND[track]);
  if (track === "camera") return addMovement(timeline, id, piece.move ?? "drift-right", at);

  const rows = timeline.clips.filter((clip) => clip.track === track).map(rowOf);
  const row = where.newRow ? Math.max(-1, ...rows) + 1 : (where.row ?? 0);
  const mates = inRow(timeline, track, row)
    .filter(isTimed)
    .filter((mate) => track !== "tower" || laneOf(mate, assets) === piece.lane)
    // A Tower sound is only a start, so there is room for it everywhere.
    .filter(() => track !== "tower" || piece.lane !== "sound");
  const fills = track === "picture" || track === "ambience" || track === "music";
  const whole = Math.max(timeline.durationMs, 0) || EMPTY_BEAT_MS;
  let from = mates.length === 0 && fills ? 0 : tenth(clamp(at, 0, MOST_MS));
  let to = fills ? Math.max(whole, from + LEAST_MS) : Number.POSITIVE_INFINITY;
  let clips = timeline.clips;
  const under = mates.findLast(
    (clip) => clip.startMs <= from && clip.startMs + clip.durationMs > from,
  );
  if (under) {
    // A picture ends, for this, where the next one starts coming in.
    const after = mates.find((clip) => clip.startMs > under.startMs);
    const end = Math.min(under.startMs + under.durationMs, after?.startMs ?? MOST_MS);
    if (!fills || from - under.startMs < 1000 || end - from < 1000) from = end;
    else {
      to = end;
      clips = clips.map((clip) =>
        clip.id === under.id ? { ...under, durationMs: from - under.startMs } : clip,
      );
    }
  }
  const next = mates.find((clip) => clip.startMs >= from && clip.id !== under?.id);
  const wanted = "lengthMs" in piece && piece.lengthMs !== undefined ? piece.lengthMs : undefined;
  const usual =
    track === "effects" || track === "tower"
      ? track === "tower" && piece.lane === "sound"
        ? TOWER_CLIP_MS
        : NEW_EFFECT_MS
      : undefined;
  const length = wanted ?? usual;
  if (length !== undefined && !fills) to = from + Math.max(LEAST_MS, length);
  if (next) to = Math.min(to, next.startMs);
  if (fills && to - from < LEAST_MS && !next) to = from + NEW_EFFECT_MS;
  if (to - from < LEAST_MS)
    return { refused: "There is no room here. Move the playhead and add it again." };

  const time = { startMs: from, durationMs: to - from };
  const clip: BeatClip =
    track === "picture"
      ? { id, track, ref: piece.ref, ...time }
      : track === "dialogue"
        ? plain({ id, track, caption: piece.caption, voice: piece.voice, ...time })
        : track === "tower"
          ? { id, track, ref: piece.ref, ...time }
          : {
              id,
              track,
              ...(row === 0 ? {} : { row }),
              ref: piece.ref,
              ...time,
              ...(fills
                ? { fadeInMs: Math.min(OLD_BED_FADE_MS, Math.floor(time.durationMs / 2)) }
                : {}),
            };
  return done(timeline, { ...timeline, clips: [...clips, clip] }, { select: id });
}

function addMovement(timeline: BeatTimeline, id: string, move: Move, at: number): EditResult {
  const picture = pictureAt(timeline, at) ?? picturesOf(timeline)[0];
  if (picture === undefined) return { refused: "A movement needs a picture. Add one first." };
  const own = timeline.clips
    .filter((clip): clip is CameraClip => clip.track === "camera" && clip.picture === picture.id)
    .sort((a, b) => spanOf(a, timeline).start - spanOf(b, timeline).start);
  const clip: CameraClip = { id, track: "camera", picture: picture.id, move, strength: 1 };
  if (own.length === 0)
    return done(
      timeline,
      { ...timeline, clips: [...timeline.clips, { ...clip, fit: true }] },
      { select: id },
    );
  // The picture moves already: use the rest of its time, from the playhead.
  const end = picture.startMs + picture.durationMs;
  let from = tenth(clamp(at, picture.startMs, end));
  const under = own.find((other) => {
    const span = spanOf(other, timeline);
    return span.start <= from && span.end > from;
  });
  let clips = timeline.clips;
  if (under) {
    const span = spanOf(under, timeline);
    if (from - span.start < 1000 || span.end - from < 1000) from = span.end;
    else
      clips = clips.map((other) =>
        other.id === under.id
          ? { ...under, fit: false, startMs: span.start, durationMs: from - span.start }
          : other,
      );
  }
  const next = own.find((other) => spanOf(other, timeline).start > from);
  const to = Math.min(end, next ? spanOf(next, timeline).start : end);
  if (to - from < LEAST_MS)
    return { refused: "This picture already moves here. Move the playhead and add it again." };
  return done(
    timeline,
    { ...timeline, clips: [...clips, { ...clip, startMs: from, durationMs: to - from }] },
    { select: id },
  );
}

/** Choose how the TV gets to a picture. */
export function setTransition(
  timeline: BeatTimeline,
  id: string,
  kind: TransitionKind,
  ms?: number,
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "picture") return GONE;
  const pictures = picturesOf(timeline);
  const before = pictures[pictures.findIndex((other) => other.id === id) - 1];
  if (before === undefined && kind !== "cut" && kind !== "through-black")
    return {
      refused: "This is the beat's first picture. It can only cut in or come through black.",
    };
  const after = pictures[pictures.findIndex((other) => other.id === id) + 1];
  const most = Math.min(clip.durationMs, 4000, (after?.startMs ?? MOST_MS) - clip.startMs);
  const length = tenth(clamp(ms ?? (transitionMs(clip) || NEW_TRANSITION_MS), STEP_MS, most));
  const next = plain({ ...clip, in: kind === "cut" ? undefined : { kind, durationMs: length } });
  let out = replace(timeline, next);
  // Two pictures overlap for no longer than the transition between them.
  const over = kind === "cut" ? 0 : length;
  if (before && before.startMs + before.durationMs > clip.startMs + over)
    out = replace(out, { ...before, durationMs: clip.startMs + over - before.startMs });
  return done(timeline, out, { select: id });
}

/** Change a movement: its direction, its strength, how far each image goes, or whose time it keeps. */
export function setMovement(
  timeline: BeatTimeline,
  id: string,
  change: {
    move?: Move;
    strength?: number;
    travel?: number[] | undefined;
    fit?: boolean;
  },
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "camera") return GONE;
  const { fit, ...rest } = change;
  let next: CameraClip = plain({ ...clip, ...rest });
  let clips = timeline.clips;
  if (fit === true) {
    next = plain({ ...next, fit: true, startMs: undefined, durationMs: undefined });
    // It has the picture to itself again.
    clips = clips.filter(
      (other) => other.id === id || other.track !== "camera" || other.picture !== clip.picture,
    );
  } else if (fit === false) {
    const { start, end } = spanOf(clip, timeline);
    next = { ...next, fit: false, startMs: start, durationMs: end - start };
  }
  return done(timeline, replace({ ...timeline, clips }, next), { select: id });
}

export function setFade(
  timeline: BeatTimeline,
  id: string,
  side: "fadeInMs" | "fadeOutMs",
  ms: number,
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip === undefined || !("ref" in clip) || clip.track === "picture" || clip.track === "tower")
    return GONE;
  const value = inTenths(ms, 0, Math.floor(clip.durationMs / 2));
  return done(
    timeline,
    replace(timeline, plain({ ...clip, [side]: value === 0 ? undefined : value })),
    { select: id },
  );
}

/** How a bed that is cut short goes out. */
const CUT_FADE_MS = 2000;

/**
 * A bed longer than its clip fades out (#1304). One that reaches the end of the beat is not cut: the
 * game carries it on (decision 0006). A fade the author set stays.
 */
export function fadeLongBed(timeline: BeatTimeline, id: string, lengthMs?: number): BeatTimeline {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "ambience" && clip?.track !== "music") return timeline;
  const cut =
    lengthMs !== undefined &&
    lengthMs > clip.durationMs &&
    clip.startMs + clip.durationMs < timeline.durationMs;
  return cut && clip.fadeOutMs === undefined
    ? replace(timeline, {
        ...clip,
        fadeOutMs: Math.min(CUT_FADE_MS, Math.floor(clip.durationMs / 2)),
      })
    : timeline;
}

/** A line is spoken, or only shown. Its mouth cannot move without a voice to follow. */
export function setVoice(
  timeline: BeatTimeline,
  id: string,
  voice: string | undefined,
  lengthMs?: number,
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "dialogue") return GONE;
  if (voice === undefined && clip.caption === undefined)
    return {
      refused: "This line has no written words, so without its voice nothing would be left.",
    };
  const next: DialogueClip = plain({
    ...clip,
    voice,
    durationMs: roomFor(timeline, clip, lengthMs ?? clip.durationMs),
  });
  const clips = timeline.clips.filter(
    (other) => voice !== undefined || other.track !== "mouth" || other.follows !== id,
  );
  return done(timeline, replace({ ...timeline, clips }, next), { select: id });
}

const roomFor = (timeline: BeatTimeline, clip: TimedClip, ms: number): number => {
  const next = inRow(timeline, clip.track, rowOf(clip)).find(
    (other) => other.id !== clip.id && spanOf(other, timeline).start > clip.startMs,
  );
  const room = next ? spanOf(next, timeline).start - clip.startMs : MOST_MS;
  return Math.min(ms, room);
};

/** Does the mouth move for this line? A line turned off says so itself, and stays off. */
export function setMouth(
  timeline: BeatTimeline,
  line: string,
  speaker: { character: string; mood?: string | undefined } | undefined,
): EditResult {
  const clip = clipOf(timeline, line);
  if (clip?.track !== "dialogue") return GONE;
  const rest = timeline.clips.filter((other) => other.track !== "mouth" || other.follows !== line);
  const { still: _still, ...heard } = clip;
  const put = (next: DialogueClip, clips: BeatClip[]) => ({
    ...timeline,
    clips: clips.map((other) => (other.id === line ? next : other)),
  });
  if (speaker === undefined)
    return done(timeline, put({ ...heard, still: true }, rest), { select: line });
  if (clip.voice === undefined)
    return { refused: "This line is a caption, so there is no sound for a mouth to follow." };
  const mouth = plain({
    id: freshId({ ...timeline, clips: rest }, KIND.mouth),
    track: "mouth" as const,
    follows: line,
    ...speaker,
  });
  return done(timeline, put(heard, [...rest, mouth]), { select: line });
}

/**
 * A clip plays another asset. A recording of another length keeps the clip's start, and says when it
 * now touches the next piece.
 */
export function setAsset(
  timeline: BeatTimeline,
  id: string,
  ref: string,
  lengthMs?: number,
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip === undefined || !isTimed(clip)) return GONE;
  const fitted = clip.track === "effects" || clip.track === "dialogue" ? lengthMs : undefined;
  const wanted = fitted === undefined ? clip.durationMs : Math.max(STEP_MS, Math.round(fitted));
  const durationMs = roomFor(timeline, clip, wanted);
  const next: BeatClip =
    clip.track === "dialogue"
      ? { ...clip, voice: ref, durationMs }
      : clip.track === "picture" || clip.track === "tower"
        ? { ...clip, ref }
        : { ...clip, ref, durationMs, ...cappedFades(clip, durationMs) };
  return done(timeline, replace(timeline, next), {
    select: id,
    said:
      durationMs < wanted
        ? "The new recording is longer than the room it has, so it now touches the next piece and its end is cut off."
        : undefined,
  });
}

/** Another cue for a Tower clip. Lights keep their time. A sound is drawn as long as it lasts. */
export function setCue(
  timeline: BeatTimeline,
  id: string,
  ref: string,
  sound?: { lengthMs: number | undefined } | undefined,
): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "tower") return GONE;
  const next: BeatClip = {
    ...clip,
    ref,
    ...(sound ? { durationMs: Math.max(STEP_MS, sound.lengthMs ?? TOWER_CLIP_MS) } : {}),
  };
  return done(timeline, replace(timeline, next), { select: id });
}

/** Where a new effect stands until the author moves it. */
const FIRST_PLACE: Partial<Record<VisualKind, Place>> = {
  light: { x: 0.35, y: 0.3, width: 0.3, height: 0.4 },
  fire: { x: 0.4, y: 0.45, width: 0.2, height: 0.4 },
  sparks: { x: 0.35, y: 0.3, width: 0.3, height: 0.5 },
  figure: { x: 0.3, y: 0.3, width: 0.4, height: 0.5 },
};

/** Does this kind show nothing without a mask? */
export const needsMask = (kind: VisualKind): boolean =>
  VISUAL_RULES[kind].needs.some((group) => group.length === 1 && group[0] === "mask");

const onRow = (clip: VisualClip, row: number): VisualClip =>
  plain({ ...clip, row: row === 0 ? undefined : row });
const FULL: Refused = { refused: "This picture has as many rows of effects as it can hold." };

/** Add an effect to the picture at the playhead, for as long as that picture. */
export function addEffect(
  timeline: BeatTimeline,
  kind: VisualKind,
  at: number,
  mask?: string,
): EditResult {
  const picture = pictureAt(timeline, at) ?? picturesOf(timeline)[0];
  if (picture === undefined) return { refused: "An effect needs a picture. Add one first." };
  const clip: VisualClip = plain({
    id: freshId(timeline, kind),
    track: "visual" as const,
    picture: picture.id,
    kind,
    mask,
    place: FIRST_PLACE[kind],
    strength: 1,
    speed: 1,
  });
  const row = freeVisualRow(timeline, clip);
  if (row === undefined) return FULL;
  return done(
    timeline,
    { ...timeline, clips: [...timeline.clips, onRow(clip, row)] },
    { select: clip.id },
  );
}

export type EffectChange = Partial<
  Pick<
    VisualClip,
    "strength" | "speed" | "color" | "everyMs" | "atMs" | "over" | "place" | "foot" | "mask" | "art"
  >
> & {
  /** As long as its picture, or with times of its own. */
  fit?: boolean;
};

/** Change an effect. A field given as `undefined` is taken away. */
export function setEffect(timeline: BeatTimeline, id: string, change: EffectChange): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "visual") return GONE;
  const { fit, ...rest } = change;
  let next: VisualClip = plain({ ...clip, ...rest });
  if (fit === false && clip.startMs === undefined) {
    const { start, end } = spanOf(clip, timeline);
    next = { ...next, startMs: start, durationMs: end - start };
  }
  if (fit === true) {
    next = plain({ ...next, startMs: undefined, durationMs: undefined });
    // It is longer now, and may meet another one on its row.
    const row = freeVisualRow(timeline, next);
    if (row === undefined) return FULL;
    if (matesOf(timeline, next, {}).length > 0) next = onRow(next, row);
  }
  return done(timeline, replace(timeline, next), { select: id });
}

/** A place inside the painting, at least a hundredth of it wide and high. */
export function placeInside({ x, y, width, height }: Place): Place {
  const share = (value: number, low: number, high: number) =>
    Math.round(clamp(value, low, high) * 1000) / 1000;
  const w = share(width, 0.01, 1);
  const h = share(height, 0.01, 1);
  return { x: share(x, 0, 1 - w), y: share(y, 0, 1 - h), width: w, height: h };
}

/**
 * A foe layer has no time of its own, so nothing else is brought in line: a beat whose sound outlasts
 * its picture keeps its length.
 */
const withFoeSlot = (timeline: BeatTimeline, clip: PictureClip, foeSlot?: FoeSlot): Edited => ({
  timeline: replace(timeline, plain({ ...clip, foeSlot })),
  select: clip.id,
});

/** The colour a new tint starts with: cold stone in shade. */
const FIRST_TINT = "#1c2838";
export type FoeChange = Partial<Pick<FoeSlot, "anchor" | "scale" | "over">> & {
  /** What changes of it. The rest stays, or is the schema's own. `undefined` is the usual shadow. */
  shadow?: Partial<FoeShadow> | undefined;
  /** `undefined` takes the tint away. */
  tint?: Partial<FoeTint> | undefined;
};

/** A picture gets a place for a foe, with the schema's own numbers. */
export function addFoe(timeline: BeatTimeline, id: string): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "picture") return { refused: "A foe needs a picture. Add one first." };
  if (clip.foeSlot) return { timeline, select: id };
  return withFoeSlot(timeline, clip, foeSlotSchema.parse({}));
}

/** Change where and how a foe stands in a picture. A field given as `undefined` is taken away. */
export function setFoe(timeline: BeatTimeline, id: string, change: FoeChange): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "picture" || clip.foeSlot === undefined) return GONE;
  const { foeSlot: old } = clip;
  const made = foeSlotSchema.safeParse(
    plain({
      ...old,
      ...change,
      ...(change.shadow ? { shadow: { ...old.shadow, ...change.shadow } } : {}),
      ...(change.tint ? { tint: { color: FIRST_TINT, ...old.tint, ...change.tint } } : {}),
    }),
  );
  if (!made.success) return { refused: "A foe cannot stand like that. Nothing was changed." };
  return withFoeSlot(timeline, clip, made.data);
}

/** Take the place for a foe off its picture. */
export function removeFoe(timeline: BeatTimeline, id: string): EditResult {
  const clip = clipOf(timeline, id);
  if (clip?.track !== "picture") return GONE;
  return withFoeSlot(timeline, clip);
}

/** What happens when the beat is over. Holding is what a beat with no ending does. */
export function setEnding(timeline: BeatTimeline, ending: Ending): EditResult {
  const { ending: _, ...rest } = timeline;
  return { timeline: ending.kind === "hold" ? rest : { ...rest, ending } };
}
/** How the next beat's first picture comes in, for a Go to. */
export const endingIn = (
  kind: PictureTransition,
  durationMs = NEW_TRANSITION_MS,
): NonNullable<Extract<Ending, { kind: "go-to" }>["in"]> =>
  kind === "cut" ? { kind } : { kind, durationMs: tenth(clamp(durationMs, STEP_MS, 4000)) };
