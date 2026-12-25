"use client";

// One beat while it is open: what the pack holds, the author's copy of it with its undo steps, and
// what that copy began from.
import type { SourceAsset } from "@dark-tower/pack-core";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  type Began,
  beganFrom,
  begin,
  type Draft,
  goesOnAs,
  type History,
  isDirty,
  type Kept,
  nowOf,
  push,
  redo,
  saved as savedAt,
  undo,
} from "../../lib/beat-copy.ts";
import {
  type Assets,
  type BeatReading,
  type Lengths,
  readBeat,
  refsOfClip,
} from "../../lib/beat-timeline.ts";
import { type BeatVariant, portrayedIn } from "../../lib/beats.ts";
import { isObject } from "../../lib/objects.ts";
import { takeOf, takeUrl } from "../../lib/placed.ts";
import { same } from "../../lib/recovery.ts";
import type { Row } from "../../lib/rows.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { lengthRead, measure, useLengths } from "./useLengths.ts";

const SOUNDS = new Set(["voice", "sfx", "ambient", "music"]);

/** The pack does not have it, or has only the empty piece this take is for. */
const isNew = (values: ReadonlyMap<string, Row>, id: string, piece: SourceAsset): boolean => {
  const row = values.get(id);
  return row === undefined || (takeOf(piece) !== undefined && row.media === undefined);
};

export type OpenBeat = ReturnType<typeof useBeat>;

export function useBeat(input: {
  packId: string;
  variant: BeatVariant | undefined;
  /** The empty list this beat draws from, when that is where its first piece goes. */
  pool: string | undefined;
  refs: readonly string[];
  rows: readonly Row[];
  assets: Assets;
  /** A piece of this beat that this page has just written itself. */
  wrote: { id: string; rows: readonly Row[] } | null;
}) {
  const { variant, refs, rows, assets } = input;
  const portrayed = useMemo(() => portrayedIn(rows, assets), [rows, assets]);
  const values = useMemo(
    () =>
      new Map(
        rows.flatMap((row) =>
          row.section === "assets" && !row.suppressed ? [[row.id, row] as const] : [],
        ),
      ),
    [rows],
  );
  /** Where a recording is, when there is one. */
  const urlOf = (id: string): string | undefined => {
    const media = values.get(id)?.media;
    const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
    return media && asset?.type === "atomic" && SOUNDS.has(asset.kind)
      ? packMediaUrl(media.pack, media.file)
      : undefined;
  };
  const urlsOf = (ids: readonly string[], of = urlOf): Record<string, string> =>
    Object.fromEntries(
      [...new Set(ids)].flatMap((id) => {
        const url = of(id);
        return url === undefined ? [] : [[id, url]];
      }),
    );
  /** What the beat played when it was opened, for an undo past its first change. */
  const [first, setFirst] = useState<string | undefined>(variant?.ref);
  // Every recording it plays is measured, now and as it was.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `urlsOf` reads only `assets` and `values`.
  const urls = useMemo(() => {
    const ids = [variant?.ref, first].flatMap((ref) =>
      ref === undefined ? [] : readBeat(ref, assets, { lengths: () => undefined, portrayed }).reads,
    );
    return urlsOf(ids);
  }, [variant?.ref, first, assets, portrayed, values]);
  const played = useLengths(urls);
  const read = (ref: string | undefined): BeatReading =>
    readBeat(ref, assets, { lengths: played, portrayed });
  const stored = read(variant?.ref);
  const storedValue = (id: string) => values.get(id)?.value;
  const live = beganFrom(variant, refs, stored, storedValue);
  if (input.pool !== undefined) live.values[input.pool] = storedValue(input.pool) ?? null;

  const [history, setHistory] = useState<History>(() =>
    begin(stored.stored === "timeline" ? stored.timeline : undefined),
  );
  const [began, setBegan] = useState<{ from: Began; rows: readonly Row[] }>({ from: live, rows });
  const dirty = isDirty(history);
  const reset = () => {
    setFirst(variant?.ref);
    setHistory(begin(stored.stored === "timeline" ? stored.timeline : undefined));
    setBegan({ from: live, rows });
  };
  // The page brought the pack again. A clean desk follows it, and an edited one holds what it began from.
  if (began.rows !== rows) {
    const kept = nowOf(history);
    const mine = kept === null ? variant?.ref === first : same(stored.timeline, kept.timeline);
    if (!dirty && !same(began.from, live)) {
      // What this desk has just saved is no news: its undo steps stay.
      if (mine) setBegan({ from: live, rows });
      else reset();
    } else {
      const own = input.wrote && input.wrote.rows !== rows ? input.wrote.id : undefined;
      const known = own !== undefined && Object.hasOwn(began.from.values, own);
      setBegan({
        rows,
        from: known
          ? { ...began.from, values: { ...began.from.values, [own]: live.values[own] ?? null } }
          : began.from,
      });
    }
  }

  const draft = nowOf(history);
  /** The same, or the take the author has placed and not saved. */
  const shownUrlOf = (id: string): string | undefined => {
    const placed = draft?.pieces;
    const take = placed && Object.hasOwn(placed, id) ? takeOf(placed[id]) : undefined;
    return urlOf(id) ?? (take && takeUrl(input.packId, id, take.id));
  };
  // And every recording the author's own copy plays.
  const mine = useLengths(urlsOf(draft?.timeline.clips.flatMap(refsOfClip) ?? [], shownUrlOf));
  const lengths: Lengths = (id) => {
    const length = played(id);
    return length === undefined ? mine(id) : length;
  };
  const older = draft === null ? read(first) : undefined;
  const shown: BeatReading =
    draft === null
      ? (older ?? stored)
      : {
          stored: "timeline",
          timeline: draft.timeline,
          guessed: new Set(
            draft.timeline.clips.flatMap((clip) =>
              clip.track === "dialogue" &&
              clip.voice &&
              (!values.get(clip.voice)?.media || lengths(clip.voice) === null)
                ? [clip.id]
                : [],
            ),
          ),
          unmeasured: [],
          stuck: [],
          reads: [],
        };
  // A new piece is the pack's once the beat was saved, and the pack's version of it counts.
  const written = useRef(new Map<string, readonly Row[]>());
  const pieces: Readonly<Record<string, SourceAsset>> = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(draft?.pieces ?? {}).filter(([id, piece]) => isNew(values, id, piece)),
      ),
    [draft, values],
  );
  const all = useMemo(() => ({ ...assets, ...pieces }), [assets, pieces]);

  const clock = useRef(() => performance.now());
  const edit = useCallback(
    (next: Draft, tag?: string) => setHistory((now) => push(now, next, tag, clock.current())),
    [],
  );
  return {
    reading: shown,
    timeline: shown.timeline,
    pieces,
    assets: all,
    lengths,
    urlOf: shownUrlOf,
    /** Give a recording's length to `use`: at once when it is known, or when it has been read. */
    withLength: (id: string, use: (ms: number | undefined) => void) => {
      const url = shownUrlOf(id);
      const length = url === undefined ? null : lengthRead(url);
      if (url === undefined || length !== undefined) use(length ?? undefined);
      else void measure(url).then(() => use(lengthRead(url) ?? undefined));
    },
    /** The new pieces a save has to write: those the pack does not have yet. */
    unwritten: (all: Readonly<Record<string, SourceAsset>>) =>
      Object.fromEntries(
        Object.entries(all).filter(
          ([id, piece]) => isNew(values, id, piece) && written.current.get(id) !== rows,
        ),
      ),
    dirty,
    draft,
    first,
    began: began.from,
    canUndo: history.at > 0,
    canRedo: history.at < history.entries.length - 1,
    edit,
    undo: useCallback(() => setHistory(undo), []),
    redo: useCallback(() => setHistory(redo), []),
    /** The pack holds this copy now. */
    saved: (ref: string | undefined) => {
      setHistory((now) => {
        const next = savedAt(now, draft);
        return ref === undefined || draft === null ? next : goesOnAs(next, variant?.ref, ref);
      });
      for (const id of Object.keys(draft?.pieces ?? {})) written.current.set(id, rows);
      const pool = variant?.pool ?? input.pool;
      const at = variant === undefined ? -1 : refs.indexOf(variant.pool ?? variant.ref);
      const next =
        ref === undefined
          ? refs.filter((_, i) => i !== at || pool !== undefined)
          : at < 0 && pool === undefined
            ? [...refs, ref]
            : pool === undefined
              ? refs.map((id, i) => (i === at ? ref : id))
              : [...refs];
      const list = pool === undefined ? undefined : values.get(pool)?.value;
      // An older beat is checked piece by piece, as when it was opened.
      const held: Began["values"] =
        ref !== undefined && older !== undefined
          ? beganFrom({ ref }, next, older, storedValue).values
          : {};
      if (ref !== undefined && draft !== null)
        held[ref] =
          nowOf(goesOnAs(begin(draft.timeline), variant?.ref, ref))?.timeline ?? draft.timeline;
      if (pool !== undefined && isObject(list) && Array.isArray(list.refs))
        held[pool] = {
          ...list,
          refs:
            variant === undefined
              ? [...list.refs, ref].filter((id) => id !== undefined)
              : list.refs.flatMap((id) => (id !== variant.ref ? [id] : ref ? [ref] : [])),
        };
      setBegan({ rows, from: { refs: next, values: held } });
    },
    /** Put a copy that outlived its page back, with what it began from. */
    restore: (kept: Kept) => {
      const at = begin(stored.stored === "timeline" ? stored.timeline : undefined);
      setFirst(kept.first ?? variant?.ref);
      setHistory(
        kept.draft === null
          ? { entries: [at.entries[0] ?? null, null], at: 1, saved: 0 }
          : push(at, kept.draft, undefined, 0),
      );
      setBegan({ from: kept.began, rows });
    },
    reset,
  };
}
