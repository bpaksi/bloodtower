import { type DungeonConfig, idSchema } from "@dark-tower/pack-core";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { type DungeonDef, ensureQuests } from "../quest/store.ts";

/** One camp as the game keeps it between visits (MEC-028, DEC-151). Saved with the quests. */
export type CampRecord = {
  /** 0 to `TEMPER_FULL`. */
  temper: number;
  /** The once-only choices taken. */
  used: string[];
  calmUsed: boolean;
  /** A full temper that fights: every later pass is the battle. */
  hostile: boolean;
  /** A full temper that flees. */
  fled: boolean;
  /** The quest's foe level, set on the first entry (DEC-608's rule for the Tomb). */
  level: number;
  /** The foe a retreat or a fall left standing. */
  standing: { level: number; wounds: number } | null;
};

export const TEMPER_FULL = 6;
/** DEC-771: what Calm them takes off. */
export const CALM_AMOUNT = 2;
/** The default Buy's price, DEC-760's Gear. A story sets its own with its own choices. */
export const DEFAULT_PRIZE_GOLD = 12;

export type CampConfig = Omit<Extract<DungeonConfig, { type: "encampment" }>, "effects">;
export type CampChoice = NonNullable<CampConfig["choices"]>[number];

/** DEC-1049: a story that words no choices gets Buy and Haggle hard, both for the prize. */
export const DEFAULT_CHOICES: CampChoice[] = [
  {
    id: idSchema.parse("buy"),
    label: "Buy",
    price: { gold: DEFAULT_PRIZE_GOLD },
    temper: 0,
    gives: { kind: "prize" },
  },
  {
    id: idSchema.parse("haggle-hard"),
    label: "Haggle hard",
    price: { gold: DEFAULT_PRIZE_GOLD },
    temper: 1,
    haggle: true,
    gives: { kind: "prize" },
  },
];

export const campDefOf = (play: PlayState, questId: string): DungeonDef => {
  const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === questId);
  if (!def) throw new Error(`Quest ${questId} has no encampment definition.`);
  return def;
};

export const campConfigOf = (play: PlayState, questId: string): CampConfig => {
  const config = campDefOf(play, questId).config;
  if (config?.type !== "encampment") {
    throw new Error(`Quest ${questId} is played as a camp and has no encampment block.`);
  }
  return config;
};

export const choicesOf = (config: CampConfig): CampChoice[] => config.choices ?? DEFAULT_CHOICES;

export const campRecordOf = (play: PlayState, questId: string): CampRecord | null => {
  const record = ensureQuests(play).dungeons?.[questId];
  return record?.type === "encampment" ? record.state : null;
};

/** The camp as kept, made on the first entry. */
export const openCamp = (play: PlayState, questId: string): CampRecord => {
  const kept = campRecordOf(play, questId);
  if (kept) return kept;
  const state: CampRecord = {
    temper: 0,
    used: [],
    calmUsed: false,
    hostile: false,
    fled: false,
    level: tryChapters(play)?.foeLevel ?? 1,
    standing: null,
  };
  const store = ensureQuests(play);
  store.dungeons = { ...store.dungeons, [questId]: { type: "encampment", state } };
  return state;
};
