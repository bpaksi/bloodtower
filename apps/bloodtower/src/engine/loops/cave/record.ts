import type { DungeonConfig } from "@dark-tower/pack-core";
import { createRng } from "@dark-tower/rng";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { type DungeonDef, ensureQuests } from "../quest/store.ts";
import { buildCave, type CaveMap, stepToward } from "./map.ts";

export type CaveConfig = Omit<Extract<DungeonConfig, { type: "cave" }>, "effects">;
export type CaveBehavior = CaveConfig["behavior"];

/** One cave as the game keeps it between visits (MEC-027, DEC-151). Saved with the quests. */
export type CaveRecord = {
  /** Seeds a prowling creature, so a view can say where it goes next. */
  seed: string;
  map: CaveMap;
  /** The quest's foe level, set on the first entry (DEC-608). */
  level: number;
  /** The chamber the creature is in. */
  creature: number;
  /** The last chambers it left, newest last: tracks and bones. */
  trail: number[];
  /** Chambers the party has stood in. */
  seen: number[];
  /** A creature left standing by a retreat or a fall, with its cut count. */
  standing: { level: number; wounds: number } | null;
  /** Rounds played here, which seed a prowling creature. */
  moves: number;
  /** Battles fought here, so each deals its own. */
  battles: number;
};

export const CAVE_TRAIL = 3;

export const caveDefOf = (play: PlayState, questId: string): DungeonDef => {
  const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === questId);
  if (!def) throw new Error(`Quest ${questId} has no cave definition.`);
  return def;
};

export const caveConfigOf = (play: PlayState, questId: string): CaveConfig => {
  const config = caveDefOf(play, questId).config;
  if (config?.type !== "cave") {
    throw new Error(`Quest ${questId} is played as a cave and has no cave block.`);
  }
  return config;
};

export const caveRecordOf = (play: PlayState, questId: string): CaveRecord | null => {
  const record = ensureQuests(play).dungeons?.[questId];
  return record?.type === "cave" ? record.state : null;
};

/** The cave as kept, its passages built from the game's seed on the first entry only. */
export const openCave = (play: PlayState, seed: string, questId: string): CaveRecord => {
  const kept = caveRecordOf(play, questId);
  if (kept) return kept;
  const config = caveConfigOf(play, questId);
  const map = buildCave(createRng(`${seed}:cave:${questId}`), config.length ?? "standard");
  const state: CaveRecord = {
    seed: `${seed}:cave:${questId}`,
    map,
    level: tryChapters(play)?.foeLevel ?? 1,
    creature: map.lair,
    trail: [],
    seen: [0],
    standing: null,
    moves: 0,
    battles: 0,
  };
  const store = ensureQuests(play);
  store.dungeons = { ...store.dungeons, [questId]: { type: "cave", state } };
  return state;
};

/** The lair and the chambers beside it: a territorial creature's ground. */
export const territoryOf = (map: CaveMap): number[] => [map.lair, ...map.chambers[map.lair]!.links];

/**
 * Where the creature goes this round if the party stands in `party` (MEC-027). A predator comes one
 * chamber closer. A territorial one comes only while the party is on its ground, heads home when it
 * was lured off it, and otherwise prowls, by the seed and the rounds played.
 */
export const habitStep = (
  behavior: CaveBehavior,
  record: Pick<CaveRecord, "seed" | "map" | "creature" | "moves">,
  party: number,
): number => {
  const { map, creature } = record;
  if (behavior === "predator") return stepToward(map, creature, party);
  const ground = territoryOf(map);
  if (ground.includes(party)) return stepToward(map, creature, party);
  if (!ground.includes(creature)) return stepToward(map, creature, map.lair);
  const near = map.chambers[creature]!.links.filter((at) => ground.includes(at));
  return createRng(`${record.seed}:prowl:${record.moves}`).shuffle([...near])[0] ?? creature;
};
