import type { DungeonConfig } from "@dark-tower/pack-core";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { type DungeonDef, ensureQuests } from "../quest/store.ts";

export type FortressConfig = Omit<Extract<DungeonConfig, { type: "fortress" }>, "effects">;
export type FortressPosition = FortressConfig["positions"][number];
export type FortressRole = FortressPosition["role"];

/** How a position fell: by a fight, a story key, or a Melee Advantage's breach. */
export type FortressFall = "assault" | "key" | "breach";

/**
 * A foe a retreat or a fall left in its position. `wounds` is what it had left with `bonus` of it
 * from the Barracks; both are absent once the commander has healed.
 */
export type FortressStanding = { level: number; wounds?: number; bonus?: number };

/** One fortress as the game keeps it between visits (MEC-029, DEC-151). Saved with the quests. */
export type FortressRecord = {
  /** The quest's foe level, set on the first entry (DEC-608). */
  level: number;
  fallen: Record<string, FortressFall>;
  standing: Record<string, FortressStanding>;
  /** Battles fought here, so each deals its own. */
  battles: number;
};

/** DEC-608: the commander is one level over the quest's foe. */
export const COMMANDER_LEVEL_UP = 1;

export const fortressDefOf = (play: PlayState, questId: string): DungeonDef => {
  const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === questId);
  if (!def) throw new Error(`Quest ${questId} has no fortress definition.`);
  return def;
};

export const fortressConfigOf = (play: PlayState, questId: string): FortressConfig => {
  const config = fortressDefOf(play, questId).config;
  if (config?.type !== "fortress") {
    throw new Error(`Quest ${questId} is played as a fortress and has no fortress block.`);
  }
  return config;
};

export const fortressRecordOf = (play: PlayState, questId: string): FortressRecord | null => {
  const record = ensureQuests(play).dungeons?.[questId];
  return record?.type === "fortress" ? record.state : null;
};

export const openFortress = (play: PlayState, questId: string): FortressRecord => {
  const kept = fortressRecordOf(play, questId);
  if (kept) return kept;
  fortressConfigOf(play, questId);
  const state: FortressRecord = {
    level: tryChapters(play)?.foeLevel ?? 1,
    fallen: {},
    standing: {},
    battles: 0,
  };
  const store = ensureQuests(play);
  store.dungeons = { ...store.dungeons, [questId]: { type: "fortress", state } };
  return state;
};

export const keepOf = (config: FortressConfig): FortressPosition =>
  config.positions.find((p) => p.role === "keep")!;

/** What the standing positions add to a fight at `target` (MEC-029). */
export type FortressBenefits = { firstStrike: boolean; bonusWounds: number; spellCutLess: number };

export const benefitsAt = (
  config: FortressConfig,
  fallen: FortressRecord["fallen"],
  target: string,
): FortressBenefits => {
  const standing = config.positions.filter((p) => !fallen[p.id]);
  const others = standing.filter((p) => p.id !== target);
  return {
    firstStrike: others.some((p) => p.role === "watchtower"),
    bonusWounds: others.filter((p) => p.role === "barracks").length,
    // The Armory's cut is on every Fortress foe, its own defenders included.
    spellCutLess: standing.filter((p) => p.role === "armory").length,
  };
};

/** The count a kept foe returns with: it loses only the Barracks bonus that has since fallen. */
export const keptWounds = (
  kept: FortressStanding | undefined,
  bonusNow: number,
): number | undefined =>
  kept?.wounds === undefined
    ? undefined
    : Math.max(1, kept.wounds - Math.max(0, (kept.bonus ?? 0) - bonusNow));

/** The position's name: its role, numbered when the story has more than one of it. */
export const positionName = (config: FortressConfig, id: string): string => {
  const position = config.positions.find((p) => p.id === id)!;
  const { role } = position;
  if (role === "keep") return "The Keep";
  const word = role.charAt(0).toUpperCase() + role.slice(1);
  const same = config.positions.filter((p) => p.role === role);
  return same.length > 1 ? `${word} ${same.indexOf(position) + 1}` : word;
};
