import { tuningSchema } from "../../../protocols/pack-v2/base.ts";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { ensureQuests, type TombDef } from "../quest/store.ts";
import { buildTomb, type TombLayout, type TombLength, type TombTuning } from "./layout.ts";

/** One Tomb as the game keeps it between visits (DEC-151, DEC-602). Saved with the quests. */
export type TombRecord = {
  layout: TombLayout;
  /** The quest's foe level, set on the first entry (DEC-608). */
  level: number;
  /** Rooms the party has been in, by id, in the order found. */
  found: number[];
  /** Rooms with nothing left in them (DEC-907, DEC-940). */
  cleared: number[];
  /** A battle room's foe left standing by a retreat or a fall, by room id (DEC-651). */
  standing: Record<string, { level: number; wounds: number }>;
  exitFound: boolean;
  /** Battles started in this Tomb, so each deals its own. Absent in a save from before them. */
  battles?: number;
};

/** The base tuning's `tomb` block, or an error that names the missing piece. */
export const tombTuningFrom = (tuning: unknown): TombTuning => {
  const parsed = tuningSchema.shape.tomb.safeParse((tuning as { tomb?: unknown } | null)?.tomb);
  if (!parsed.success) {
    throw new Error(
      `The Tomb needs the base tuning's "tomb" numbers, which the story did not give: ${parsed.error.message}`,
    );
  }
  return parsed.data;
};

export const tombDefOf = (play: PlayState, questId: string): TombDef | null =>
  ensureQuests(play).tombDefs?.find((def) => def.id === questId) ?? null;

export const tombRecordOf = (play: PlayState, questId: string): TombRecord | null =>
  ensureQuests(play).tombs?.[questId] ?? null;

/** The tomb as kept, built whole from the game's seed on the first entry only (DEC-602). */
export const openTomb = (
  play: PlayState,
  seed: string,
  questId: string,
  length?: TombLength,
): TombRecord => {
  const kept = tombRecordOf(play, questId);
  if (kept) return kept;
  const record: TombRecord = {
    layout: buildTomb({
      seed: `${seed}:tomb:${questId}`,
      tuning: tombTuningFrom(play.content.tuning),
      ...(length ? { length } : {}),
    }),
    level: tryChapters(play)?.foeLevel ?? 1,
    found: [0],
    cleared: [0],
    standing: {},
    exitFound: false,
  };
  const store = ensureQuests(play);
  store.tombs = { ...store.tombs, [questId]: record };
  return record;
};
