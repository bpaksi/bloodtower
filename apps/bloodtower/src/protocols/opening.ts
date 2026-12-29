/**
 * The opening on the TV, after the last setup step and before the first move. It plays by itself.
 * Prompt and wait ids stay free of dots so they fit `promptIdSchema`.
 */
/** The stair: the opening of a story with no cold open of its own. */
export const OPENING_MOMENTS = [
  "grey-stair.01",
  "grey-stair.02",
  "grey-stair.03",
  "grey-stair.04",
] as const;

/**
 * The cold open (DEC-1038): the Narrator's storm, the party at Egan's End (two lines on one
 * picture) and Tomas at the well. Each id is the pack's line id: its words are `<id>.caption` and
 * its take, when recorded, is `<id>`. It has as many moments as the stair, so `openingIndex` means
 * the same in both.
 */
export const COLD_OPEN_MOMENTS = [
  "cold-open.01~vo-01",
  "cold-open.02~vo-01",
  "cold-open.02~vo-02",
  "cold-open.03~vo-01",
] as const;

export type ColdOpenMomentId = (typeof COLD_OPEN_MOMENTS)[number];
export type OpeningMomentId = (typeof OPENING_MOMENTS)[number] | ColdOpenMomentId;

/** The pack's words for the cold open. */
export type ColdOpenWords = Record<ColdOpenMomentId, string>;

/**
 * What a story plays before its first move: the cold open in its own words, the stair, or nothing
 * (a story whose cold open words are missing, which must not fall back to another story's stair).
 */
export type StoryOpening = ColdOpenWords | "stair" | "none";

export const openingMoments = (opening: StoryOpening): readonly OpeningMomentId[] | null => {
  if (opening === "none") return null;
  return opening === "stair" ? OPENING_MOMENTS : COLD_OPEN_MOMENTS;
};

export const isColdOpenMomentId = (id: string): id is ColdOpenMomentId =>
  (COLD_OPEN_MOMENTS as readonly string[]).includes(id);

/** The picture a cold open moment is told over: `cold-open.01`, `.02` or `.03`. */
export const coldOpenScene = (momentId: ColdOpenMomentId): string => momentId.split("~")[0] ?? "";

/** A line with no final copy. The Keeper plate may replace this with its own caption. */
export const OPENING_PLACEHOLDER = "The grey stair.";

/** The one press the opening takes: any iPad ends it, first press wins (DEC-962). */
export const OPENING_SKIP_PROMPT = "skip-opening";
export const OPENING_SKIP_ACTION = "skip";

/**
 * How long each moment stays, in ms. The opening moves on by this clock alone, so a muted board or
 * a file that does not load never holds the table. A caption gets time to be read aloud and a
 * recorded take time to start and to settle.
 */
export const OPENING_HOLD_MS: Record<OpeningMomentId, number> = {
  "grey-stair.01": 8000,
  "grey-stair.02": 8000,
  "grey-stair.03": 9000,
  "grey-stair.04": 8000,
  "cold-open.01~vo-01": 11_000,
  "cold-open.02~vo-01": 12_000,
  "cold-open.02~vo-02": 7000,
  "cold-open.03~vo-01": 10_000,
};

export const openingWaitId = (momentId: string): string =>
  `opening-${momentId.replaceAll(/[.~]/g, "-")}`;

/** The one short wait that ends an opening there is nothing to play of. */
export const NO_OPENING_WAIT_ID = "opening-none";

export const isOpeningMomentId = (id: string): id is OpeningMomentId =>
  (OPENING_MOMENTS as readonly string[]).includes(id) || isColdOpenMomentId(id);

/** `openingIndex` while a moment is up. `-1` has not started. */
export const openingActiveIndex = (index: number): boolean =>
  index >= 0 && index < OPENING_MOMENTS.length;

export const openingFinishedIndex = (index: number): boolean => index >= OPENING_MOMENTS.length;
