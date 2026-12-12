// The game-centric view of a pack (issue #1046): which sidebar bucket a row belongs to, read from
// the row's section, then an asset's id prefix, then its type. Pure, so the client runs it. The
// pack-v3 schema is unchanged (Bob, 2026-12-12).
import type { Row } from "./rows.ts";

/** The game buckets, in sidebar order. */
export const BUCKETS = ["beats", "characters", "foes", "locations", "items", "audio"] as const;
export type Bucket = (typeof BUCKETS)[number];

/** A bucket, or `all`: every row, the raw list. */
export type View = Bucket | "all";

export const VIEW_LABELS: Record<View, string> = {
  beats: "Beats & Scenes",
  characters: "Characters & NPCs",
  foes: "Foes & Bosses",
  locations: "Locations",
  items: "Items & Relics",
  audio: "Audio & Tower",
  all: "All Assets",
};

/** The id's first dot-separated part, for assets. */
const PREFIXES = new Map<string, Bucket>(
  Object.entries({
    seq: "beats",
    painting: "beats",
    por: "characters",
    portrait: "characters",
    foe: "foes",
    boss: "foes",
    place: "locations",
    bd: "locations",
    item: "items",
    mus: "audio",
    snd: "audio",
    amb: "audio",
    cue: "audio",
    pool: "audio",
  } as const),
);

/**
 * Where an asset with no listed prefix goes, by its pack-v3 type: an atomic's sub-kind, or
 * `composite`. Pictures (board art, glyphs, glow) stay in All Assets.
 */
const TYPES = new Map<string, Bucket>(
  Object.entries({
    voice: "beats",
    caption: "beats",
    composite: "beats",
    mouth_set: "characters",
    portrait: "characters",
  } as const),
);

/** The row's game bucket; undefined when only All Assets lists it. */
export function bucketOf(row: Pick<Row, "section" | "id" | "kind" | "detail">): Bucket | undefined {
  switch (row.section) {
    case "beats":
    case "quests":
      return "beats";
    case "characters":
      return "characters";
    case "assets": {
      const dot = row.id.indexOf(".");
      const prefix = dot === -1 ? undefined : PREFIXES.get(row.id.slice(0, dot));
      // A listed prefix wins over the type.
      return prefix ?? TYPES.get(row.detail ?? row.kind);
    }
  }
}

/**
 * What the open pack can still fill: missing entries it may write. Beats are code (an unbound one
 * is not a missing file), a suppressed entry is switched off, and inherited rows belong to base.
 */
export const missingCount = (
  rows: readonly Pick<Row, "section" | "status" | "readOnly" | "suppressed">[],
): number =>
  rows.filter(
    (row) =>
      row.status === "missing" && row.section !== "beats" && !row.readOnly && !row.suppressed,
  ).length;

export const rowsInView = (rows: readonly Row[], view: View): Row[] =>
  view === "all" ? [...rows] : rows.filter((row) => bucketOf(row) === view);
