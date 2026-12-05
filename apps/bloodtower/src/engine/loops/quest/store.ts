import type { PackItemBonus, PackPlainScene } from "../../../protocols/pack-v2/scenes.ts";
import type { PlayState } from "../chapter/playState.ts";
import { type PlainScene, sceneFromPack } from "../scene/scene.ts";
import { towerEndSceneFrom } from "../scene/vote.ts";
import type { TombRecord } from "../tomb/record.ts";

export type QuestProgress = {
  /** The option the group took; null until it chooses. */
  optionId: string | null;
  /** The corruption cost is paid (or there is none). */
  costPaid: boolean;
  /** Index of the next effect to apply. */
  next: number;
  /** The taken option's battle was won, so its effects may apply (MEC-077 .6). */
  won?: boolean;
  /** The foe a retreat or a fall left with the quest: no board token (DEC-685). */
  foe?: { level: number; wounds: number };
};

export type QuestDef = {
  id: string;
  chapter: number;
  scene: PlainScene;
};

/** A quest played as a Tomb (MEC-026): no plain scene; its fall of the guardian gives `item`. */
export type TombDef = {
  id: string;
  chapter: number;
  /** The story item the pack takes from this quest (DEC-653), or null. */
  item: string | null;
};

/** `questGold` is paid once to the group's purse, whatever its size (DEC-827, BE-03). */
export type QuestTuning = { tollGold: number; tollHitPoints: number; questGold: number };

export const BASE_QUEST_TUNING: QuestTuning = { tollGold: 10, tollHitPoints: 2, questGold: 10 };

/** Battles that ended with the game going on, by how they ended (DEC-116, C4/08 EV-03). */
export type BattleTally = {
  won: number;
  retreated: number;
  fallen: number;
  /** Counted from part way through an older autosave: the game's totals stay unknown. */
  partial?: true;
};

export type QuestStore = {
  /** The game's battle counts. Absent only in an autosave from before them. */
  battles?: BattleTally;
  tuning: QuestTuning;
  defs: QuestDef[];
  /** Space id → quest id for each quest marker (DEC-083). */
  bySpace: Record<string, string>;
  /**
   * Every chapter's markers, from the pack (C3-19). `bySpace` holds the current chapter's only.
   * Absent in an autosave from before C3-19; `bySpace` then stands as saved.
   */
  markersByChapter?: Record<number, Record<string, string>>;
  /** The chapter whose markers `bySpace` holds; set with `markersByChapter`. */
  chapter?: number;
  done: string[];
  progress: Record<string, QuestProgress>;
  /** Hero id → story items held (DEC-653). */
  items: Record<string, string[]>;
  /** The pack's battle bonuses by item id (DEC-461, DEC-673). Absent when no item has one. */
  itemBonuses?: Record<string, PackItemBonus>;
  flags: string[];
  /** Applied effects in order, as `kind:detail`. */
  log: string[];
  /** The pack's Tomb quests. Absent when it has none, and in an autosave from before them. */
  tombDefs?: TombDef[];
  /** Each entered Tomb, kept across visits (DEC-151, DEC-602). Absent until one is entered. */
  tombs?: Record<string, TombRecord>;
  /** The scene of the Tower's end hook (DEC-664). Absent when the pack has none. */
  towerEnd?: PlainScene;
};

const stores = new WeakMap<PlayState, QuestStore>();

export const tryQuests = (play: PlayState): QuestStore | null => stores.get(play) ?? null;

export const ensureQuests = (play: PlayState): QuestStore => {
  const existing = stores.get(play);
  if (existing) return existing;
  const created: QuestStore = {
    tuning: BASE_QUEST_TUNING,
    defs: [],
    bySpace: {},
    done: [],
    progress: {},
    items: {},
    flags: [],
    log: [],
    battles: { won: 0, retreated: 0, fallen: 0 },
  };
  stores.set(play, created);
  return created;
};

/** One battle that ended with the game going on (C4/08 EV-03). */
export const tallyBattle = (play: PlayState, kind: "won" | "retreated" | "fallen"): void => {
  const store = ensureQuests(play);
  const tally = store.battles ?? { won: 0, retreated: 0, fallen: 0, partial: true };
  store.battles = { ...tally, [kind]: tally[kind] + 1 };
};

export const configureQuests = (
  play: PlayState,
  options: {
    defs?: QuestDef[];
    tombDefs?: TombDef[];
    bySpace?: Record<string, string>;
    markersByChapter?: Record<number, Record<string, string>>;
    /** The current chapter; with `markersByChapter` it picks the live markers. */
    chapter?: number;
    tuning?: Partial<QuestTuning>;
    itemBonuses?: Record<string, PackItemBonus>;
    towerEnd?: PlainScene;
  },
): QuestStore => {
  const store = ensureQuests(play);
  if (options.towerEnd) store.towerEnd = options.towerEnd;
  if (options.itemBonuses && Object.keys(options.itemBonuses).length > 0) {
    store.itemBonuses = options.itemBonuses;
  }
  if (options.defs) store.defs = options.defs;
  if (options.tombDefs && options.tombDefs.length > 0) store.tombDefs = options.tombDefs;
  if (options.bySpace) store.bySpace = options.bySpace;
  if (options.markersByChapter) {
    store.markersByChapter = options.markersByChapter;
    const chapters = Object.keys(options.markersByChapter).map(Number);
    const first = chapters.length > 0 ? Math.min(...chapters) : 1;
    setQuestChapter(play, options.chapter ?? store.chapter ?? first);
  }
  if (options.tuning) store.tuning = { ...store.tuning, ...options.tuning };
  return store;
};

/**
 * Makes `chapter` the current one: only its quest markers are live (C3-19). A store with no
 * per-chapter markers (a hand-set `bySpace`, or an older autosave) keeps `bySpace` as it is.
 */
export const setQuestChapter = (play: PlayState, chapter: number): QuestStore => {
  const store = ensureQuests(play);
  store.chapter = chapter;
  if (store.markersByChapter) store.bySpace = { ...(store.markersByChapter[chapter] ?? {}) };
  return store;
};

/** The parts of a loaded story pack the quest store reads (C3-18). */
export type QuestPackData = {
  chapters: Array<{
    index: number;
    quests: Array<{
      id: string;
      quest_type?: string | undefined;
      scene?: string | undefined;
      place?: { space: string } | undefined;
    }>;
  }>;
  scenes?: PackPlainScene[] | undefined;
  items?:
    | Array<{ id: string; from?: object | undefined; bonus?: PackItemBonus | undefined }>
    | undefined;
};

const itemFromQuest = (story: QuestPackData, questId: string): string | null =>
  story.items?.find((item) => (item.from as { quest?: string } | undefined)?.quest === questId)
    ?.id ?? null;

/**
 * The quest defs and markers a loaded pack declares: each quest with a plain scene and each Tomb,
 * in its chapter, and each placed quest's space. A quest with neither has no def. Lint has already
 * refused a scene id that is not declared; one that gets here anyway throws, so a broken pack is
 * never played as if the quest were missing.
 */
export const questsFromPack = (
  story: QuestPackData,
): {
  defs: QuestDef[];
  tombDefs: TombDef[];
  bySpace: Record<string, string>;
  markersByChapter: Record<number, Record<string, string>>;
  itemBonuses: Record<string, PackItemBonus>;
  towerEnd?: PlainScene;
} => {
  const towerEnd = towerEndSceneFrom(story.scenes ?? []);
  const scenes = new Map((story.scenes ?? []).map((scene) => [scene.id, scene]));
  const itemBonuses = Object.fromEntries(
    (story.items ?? []).flatMap((item) => (item.bonus ? [[item.id, item.bonus] as const] : [])),
  );
  const defs: QuestDef[] = [];
  const tombDefs: TombDef[] = [];
  const markersByChapter: Record<number, Record<string, string>> = {};
  for (const chapter of story.chapters) {
    const markers: Record<string, string> = {};
    markersByChapter[chapter.index] = markers;
    for (const quest of chapter.quests) {
      if (quest.place) markers[quest.place.space] = quest.id;
      if (quest.quest_type === "tomb") {
        tombDefs.push({
          id: quest.id,
          chapter: chapter.index,
          item: itemFromQuest(story, quest.id),
        });
        continue;
      }
      if (quest.scene === undefined) continue;
      const scene = scenes.get(quest.scene);
      if (!scene) {
        throw new Error(`quest ${quest.id} names scene ${quest.scene}, which the pack lacks`);
      }
      defs.push({ id: quest.id, chapter: chapter.index, scene: sceneFromPack(scene) });
    }
  }
  // `bySpace` is the first chapter's markers; the store swaps it as the chapter changes.
  const first = Math.min(...story.chapters.map((c) => c.index));
  return {
    defs,
    tombDefs,
    bySpace: { ...(markersByChapter[first] ?? {}) },
    markersByChapter,
    itemBonuses,
    ...(towerEnd ? { towerEnd } : {}),
  };
};

/**
 * The pack's `gold.won_quest` (DEC-827): what the game pays and the `winQuest` simulation reads. A
 * tuning without the number is refused, never read as the built-in 10.
 */
export const questGoldFromTuning = (tuning: unknown): number => {
  const gold = (tuning as { gold?: { won_quest?: unknown } } | null)?.gold?.won_quest;
  if (typeof gold !== "number" || !Number.isInteger(gold) || gold < 0) {
    throw new Error("The pack tuning has no gold.won_quest.");
  }
  return gold;
};

/** Loads the pack's quests into the store; tuning stays as configured. */
export const configureQuestsFromPack = (
  play: PlayState,
  story: QuestPackData,
  chapter?: number,
): QuestStore => {
  const loaded = questsFromPack(story);
  return configureQuests(play, chapter === undefined ? loaded : { ...loaded, chapter });
};

/** Done quests against the chapter's quests (DEC-041). */
export const chapterProgress = (
  play: PlayState,
  chapter: number,
): { done: number; total: number } => {
  const store = ensureQuests(play);
  const ids = [...store.defs, ...(store.tombDefs ?? [])]
    .filter((d) => d.chapter === chapter)
    .map((d) => d.id);
  return { done: ids.filter((id) => store.done.includes(id)).length, total: ids.length };
};

export const heroItems = (play: PlayState, heroId: string): string[] =>
  ensureQuests(play).items[heroId] ?? [];

/**
 * Open quest tokens on the physical board (PT-08, DEC-920, C2-11).
 * Read-only: uses `tryQuests` and never writes quest state (EV-23).
 * A done quest is excluded; before chapter 1 tokens exist, returns empty.
 */
export const openQuestTokens = (
  play: PlayState,
): { questId: string; spaceId: string; spaceName: string; kingdom: "N" | "E" | "S" | "W" }[] => {
  const store = tryQuests(play);
  if (!store) return [];
  const out: {
    questId: string;
    spaceId: string;
    spaceName: string;
    kingdom: "N" | "E" | "S" | "W";
  }[] = [];
  for (const [spaceId, questId] of Object.entries(store.bySpace)) {
    if (store.done.includes(questId)) continue;
    const space = play.content.board.spaceById.get(spaceId);
    out.push({
      questId,
      spaceId,
      spaceName: space?.name ?? spaceId,
      kingdom: space?.kingdom ?? "N",
    });
  }
  return out;
};

/** Saved with the autosave; Continue restores it whole (DEC-151). */
export const snapshotQuests = (play: PlayState): string => JSON.stringify(ensureQuests(play));

export const restoreQuests = (play: PlayState, saved: string): QuestStore => {
  const restored = JSON.parse(saved) as QuestStore;
  stores.set(play, restored);
  return restored;
};
