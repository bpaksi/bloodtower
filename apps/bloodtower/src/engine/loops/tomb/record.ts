import { tuningSchema } from "@dark-tower/pack-core";
import { createRng } from "@dark-tower/rng";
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
  /**
   * The story's discoveries dealt to empty rooms, by room id (DEC-1048). Absent when the story
   * gives none, and in a save from before them.
   */
  discoveries?: Record<string, TombDiscovery>;
};

export type TombDiscovery = { caption: string; flag?: string };

/**
 * Deals the story's discoveries to nothing rooms, never the entrance, none twice. Its own seed, so
 * the layout, the traps and the guardian are the same with or without them.
 */
const dealDiscoveries = (
  seed: string,
  layout: TombLayout,
  found: readonly TombDiscovery[],
): Record<string, TombDiscovery> => {
  const rng = createRng(seed);
  const rooms = rng.shuffle(
    layout.rooms.filter((room) => room.id !== 0 && room.kind === "nothing"),
  );
  const deck = rng.shuffle([...found]);
  return Object.fromEntries(
    rooms.slice(0, deck.length).map((room, at) => [String(room.id), { ...deck[at]! }]),
  );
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

/** The story's own setup of a Tomb, as the game keeps it. Null when it gives none. */
export const tombConfigOf = (play: PlayState, questId: string) => {
  const config = tombDefOf(play, questId)?.config;
  return config?.type === "tomb" ? config : null;
};

export const tombRecordOf = (play: PlayState, questId: string): TombRecord | null =>
  ensureQuests(play).tombs?.[questId] ?? null;

/**
 * The tomb as kept, built whole from the game's seed on the first entry only (DEC-602). Its length
 * is the quest's own (DEC-1040) unless the caller names one.
 */
export const openTomb = (
  play: PlayState,
  seed: string,
  questId: string,
  length?: TombLength,
): TombRecord => {
  const kept = tombRecordOf(play, questId);
  if (kept) return kept;
  const config = tombConfigOf(play, questId);
  const size = length ?? config?.length;
  const layout = buildTomb({
    seed: `${seed}:tomb:${questId}`,
    tuning: tombTuningFrom(play.content.tuning),
    ...(size ? { length: size } : {}),
  });
  const stories = config?.discoveries;
  const record: TombRecord = {
    layout,
    ...(stories
      ? {
          discoveries: dealDiscoveries(`${seed}:tomb:${questId}:discoveries`, layout, stories),
        }
      : {}),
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
