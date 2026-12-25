// The author's unsaved copy of a beat (#1299): every step can be undone, a save marks where the pack
// is, and what the copy began from goes with it so a newer version is never replaced unseen. Pure.
import type { SourceAsset } from "@dark-tower/pack-core";
import { type BeatReading, type BeatTimeline, refsOfClip } from "./beat-timeline.ts";
import type { BeatVariant } from "./beats.ts";
import { isObject } from "./objects.ts";
import { same } from "./recovery.ts";

/** Pieces with nothing in them yet. They are written to the pack when the beat is saved. */
export type NewPieces = Readonly<Record<string, SourceAsset>>;
export type Draft = { timeline: BeatTimeline; pieces: NewPieces };

/** What the pack held when the copy began: the beat's refs, and every asset read to show it. */
export type Began = { refs: string[]; values: Record<string, unknown> };

/** An entry of null is the older beat itself, before it became a timeline. */
export type History = {
  entries: readonly (Draft | null)[];
  at: number;
  /** The entry the pack holds. -1 when that step was dropped by a later edit. */
  saved: number;
  last?: { tag: string; when: number } | undefined;
};

const GROUP_MS = 900;
/** Steps of a control that is still held, or dragged, are one step however long that takes. */
export const HELD = "held ";
const MOST = 200;

export const begin = (stored: BeatTimeline | undefined): History => ({
  entries: [stored === undefined ? null : { timeline: stored, pieces: {} }],
  at: 0,
  saved: 0,
});

export const nowOf = (history: History): Draft | null => history.entries[history.at] ?? null;
export const isDirty = (history: History): boolean =>
  history.at !== history.saved &&
  !same(nowOf(history), history.entries[history.saved] ?? undefined);

/** One more step. Steps with one tag close together (a held arrow key) are one step to undo. */
export function push(
  history: History,
  draft: Draft,
  tag: string | undefined,
  when: number,
): History {
  if (same(draft, nowOf(history))) return history;
  const { last, at, saved } = history;
  const joins =
    tag !== undefined &&
    last?.tag === tag &&
    (when - last.when < GROUP_MS || tag.startsWith(HELD)) &&
    at > 0 &&
    at !== saved;
  const before = history.entries.slice(0, joins ? at : at + 1);
  const entries = [...before, draft];
  const over = Math.max(0, entries.length - MOST);
  return {
    entries: entries.slice(over),
    at: entries.length - 1 - over,
    saved: saved < before.length ? Math.max(-1, saved - over) : -1,
    last: tag === undefined ? undefined : { tag, when },
  };
}

export const undo = (history: History): History =>
  history.at === 0 ? history : { ...history, at: history.at - 1, last: undefined };
export const redo = (history: History): History =>
  history.at >= history.entries.length - 1
    ? history
    : { ...history, at: history.at + 1, last: undefined };
/** The pack holds this step now. The author may have gone on, or back, while it was being saved. */
export const saved = (history: History, sent: Draft | null): History => ({
  ...history,
  saved: nowOf(history) === sent ? history.at : history.entries.lastIndexOf(sent),
  last: undefined,
});

/** A beat saved as a copy of a shared one: where it goes on to itself, that is the copy, in every step. */
export const goesOnAs = (history: History, old: string | undefined, now: string): History => {
  const as = (draft: Draft | null) =>
    old !== undefined &&
    draft?.timeline.ending?.kind === "go-to" &&
    draft.timeline.ending.beat === old
      ? {
          ...draft,
          timeline: { ...draft.timeline, ending: { ...draft.timeline.ending, beat: now } },
        }
      : draft;
  return old === now ? history : { ...history, entries: history.entries.map(as) };
};

/** What a save must find unchanged. A stored timeline is whole in itself; an older beat is not. */
export function beganFrom(
  variant: BeatVariant | undefined,
  refs: readonly string[],
  reading: Pick<BeatReading, "stored" | "reads">,
  entryOf: (assetId: string) => unknown,
): Began {
  const read =
    reading.stored === "timeline" ? (variant === undefined ? [] : [variant.ref]) : reading.reads;
  const ids = variant?.pool === undefined ? read : [...read, variant.pool];
  return {
    refs: [...refs],
    values: Object.fromEntries([...new Set(ids)].map((id) => [id, entryOf(id) ?? null])),
  };
}

/** Pieces the timeline no longer plays are not written. */
export function usedPieces({ timeline, pieces }: Draft): NewPieces {
  const played = new Set(timeline.clips.flatMap(refsOfClip));
  return Object.fromEntries(Object.entries(pieces).filter(([id]) => played.has(id)));
}

const isDraft = (value: unknown): value is Draft =>
  isObject(value) &&
  isObject(value.pieces) &&
  isObject(value.timeline) &&
  value.timeline.type === "timeline" &&
  Array.isArray(value.timeline.clips);

/** What this browser keeps of an unsaved copy, so a reload or a crash loses nothing. */
export type Kept = { draft: Draft | null; began: Began; first: string | null };
export const keptOf = (value: unknown): Kept | undefined =>
  isObject(value) &&
  (value.draft === null || isDraft(value.draft)) &&
  isObject(value.began) &&
  Array.isArray(value.began.refs) &&
  isObject(value.began.values) &&
  (value.first === null || typeof value.first === "string")
    ? (value as Kept)
    : undefined;
