// Filtering, searching and grouping for the dense list. Pure, so the client runs it on each keystroke.
import { BEAT_CHANNELS } from "@dark-tower/pack-core";
import {
  type BeatOrigin,
  ORIGINS,
  type Origin,
  type Row,
  SECTIONS,
  type Section,
  STATUSES,
  type Status,
} from "./rows.ts";

export const ALL = "all" as const;
type Any = typeof ALL;

export type ViewFilter = {
  section: Section | Any;
  origin: Origin | Any;
  status: Status | Any;
  /** A row kind (`atomic`, `pool`, `character`, …). */
  kind: string;
  query: string;
};

export const GROUP_BYS = ["none", "section", "origin", "status", "kind", "character"] as const;
export type GroupBy = (typeof GROUP_BYS)[number];

export type RowGroup = { label: string; rows: Row[] };

const NONE = "(none)";

const haystack = (row: Row): string =>
  [row.id, row.name, row.kind, row.detail, row.character, row.mood]
    .filter((part): part is string => part !== undefined)
    .join("\n")
    .toLowerCase();

export function filterRows(rows: readonly Row[], filter: ViewFilter): Row[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (filter.section !== ALL && row.section !== filter.section) return false;
    if (filter.origin !== ALL && row.origin !== filter.origin) return false;
    if (filter.status !== ALL && row.status !== filter.status) return false;
    if (filter.kind !== ALL && row.kind !== filter.kind) return false;
    if (words.length === 0) return true;
    const text = haystack(row);
    return words.every((word) => text.includes(word));
  });
}

/** The Beats view's filters: the five registry channels, plus `voice` (a bound voice asset). */
export const BEAT_CHANNEL_FILTERS = [...BEAT_CHANNELS, "voice"] as const;

export type BeatFilter = {
  /** Matches when any bound asset has the status; `missing` also matches an unbound beat. */
  status: Status | Any;
  channel: string;
  character: string;
  origin: BeatOrigin | Any;
  query: string;
};

export const emptyBeatFilter = (): BeatFilter => ({
  status: ALL,
  channel: ALL,
  character: ALL,
  origin: ALL,
  query: "",
});

const beatHaystack = (row: Row): string =>
  [
    row.id,
    row.name,
    ...(row.beat?.bindings.flatMap((binding) => [binding.id, ...binding.refs]) ?? []),
    ...(row.beat?.bound.map((asset) => asset.id) ?? []),
    ...(row.beat?.characters ?? []),
  ]
    .join("\n")
    .toLowerCase();

/** The beat rows that pass every filter, in registry order. Rows of other sections are ignored. */
export function filterBeats(rows: readonly Row[], filter: BeatFilter): Row[] {
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    const beat = row.beat;
    if (row.section !== "beats" || beat === undefined) return false;
    if (filter.status !== ALL && !beat.statuses.includes(filter.status)) return false;
    if (filter.channel !== ALL && !beat.channels.includes(filter.channel)) return false;
    if (filter.character !== ALL && !beat.characters.includes(filter.character)) return false;
    if (filter.origin !== ALL && beat.origin !== filter.origin) return false;
    if (words.length === 0) return true;
    const text = beatHaystack(row);
    return words.every((word) => text.includes(word));
  });
}

/** Every character a beat's binding or bound asset names, for the character filter. */
export const beatCharacters = (rows: readonly Row[]): string[] =>
  [...new Set(rows.flatMap((row) => row.beat?.characters ?? []))].sort();

const FIXED_ORDER: Partial<Record<GroupBy, readonly string[]>> = {
  section: SECTIONS,
  origin: ORIGINS,
  status: STATUSES,
};

const labelOf = (row: Row, by: GroupBy): string => {
  switch (by) {
    case "none":
      return "all";
    case "character":
      return row.character ?? NONE;
    default:
      return row[by];
  }
};

/** Group rows, keeping row order within a group and dropping empty groups. */
export function groupRows(rows: readonly Row[], by: GroupBy): RowGroup[] {
  if (by === "none") return [{ label: "all", rows: [...rows] }];
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const label = labelOf(row, by);
    const list = groups.get(label);
    if (list) list.push(row);
    else groups.set(label, [row]);
  }
  const order = FIXED_ORDER[by];
  const rank = (label: string): number => {
    if (label === NONE) return Number.MAX_SAFE_INTEGER;
    const index = order?.indexOf(label) ?? -1;
    return index === -1 ? (order?.length ?? 0) : index;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([label, list]) => ({ label, rows: list }));
}

/** Every distinct row kind, for the kind filter. */
export const kindsOf = (rows: readonly Row[]): string[] =>
  [...new Set(rows.map((row) => row.kind))].sort();
