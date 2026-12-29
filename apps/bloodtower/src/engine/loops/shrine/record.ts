import type { DungeonConfig } from "@dark-tower/pack-core";
import type { PlayState } from "../chapter/playState.ts";
import { type DungeonDef, ensureQuests } from "../quest/store.ts";

export type ShrineConfig = Omit<Extract<DungeonConfig, { type: "shrine" }>, "effects">;
export type Altar = ShrineConfig["altars"][number];

/** One shrine as the game keeps it between visits (MEC-031, DEC-151). Saved with the quests. */
export type ShrineRecord = {
  lit: string[];
  /** Altars a lit rival closed. */
  closed: string[];
  /** What was given, as `altar:kind`, in order. */
  given: string[];
};

export const shrineDefOf = (play: PlayState, questId: string): DungeonDef => {
  const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === questId);
  if (!def) throw new Error(`Quest ${questId} has no shrine definition.`);
  return def;
};

export const shrineConfigOf = (play: PlayState, questId: string): ShrineConfig => {
  const config = shrineDefOf(play, questId).config;
  if (config?.type !== "shrine") {
    throw new Error(`Quest ${questId} is played as a shrine and has no shrine block.`);
  }
  return config;
};

export const altarOf = (config: ShrineConfig, id: string): Altar => {
  const altar = config.altars.find((row) => row.id === id);
  if (!altar) throw new Error(`The shrine has no altar ${id}.`);
  return altar;
};

export const shrineRecordOf = (play: PlayState, questId: string): ShrineRecord | null => {
  const record = ensureQuests(play).dungeons?.[questId];
  return record?.type === "shrine" ? record.state : null;
};

/** The shrine as kept, made on the first entry. */
export const openShrine = (play: PlayState, questId: string): ShrineRecord => {
  const kept = shrineRecordOf(play, questId);
  if (kept) return kept;
  const state: ShrineRecord = { lit: [], closed: [], given: [] };
  const store = ensureQuests(play);
  store.dungeons = { ...store.dungeons, [questId]: { type: "shrine", state } };
  return state;
};
