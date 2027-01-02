import type {
  DungeonConfig,
  DungeonEffects,
  DungeonType,
  PackItemBonus,
  PackItemBoon,
  PackPlainScene,
} from "@dark-tower/pack-core";
import { itemNameIn } from "../../views/questItems.ts";
import type { CaveRecord } from "../cave/record.ts";
import type { PlayState } from "../chapter/playState.ts";
import type { CampRecord } from "../encampment/record.ts";
import type { FortressRecord } from "../fortress/record.ts";
import type { RuinsRecord } from "../ruins/record.ts";
import { type PlainScene, sceneFromPack } from "../scene/scene.ts";
import { towerEndSceneFrom } from "../scene/vote.ts";
import type { ShrineRecord } from "../shrine/record.ts";
import type { TombRecord } from "../tomb/record.ts";
import { DUNGEON_LOOPS } from "./dungeon.ts";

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

/** A story's dungeon block as the game keeps it; its effects are kept by quest id. */
export type DungeonSetup = DungeonConfig extends infer C
  ? C extends DungeonConfig
    ? Omit<C, "effects">
    : never
  : never;

/** A quest played as a dungeon loop: no plain scene. */
export type DungeonDef = {
  id: string;
  chapter: number;
  /** The story item the pack takes from this quest (DEC-653), or null. */
  item: string | null;
  type: DungeonType;
  /** The story's own setup, copied at the start so a changed pack never alters a game in play. */
  config?: DungeonSetup;
};

/** A quest played as a Tomb (MEC-026); its fall of the guardian gives `item`. */
export type TombDef = Omit<DungeonDef, "type"> & { type?: "tomb" };

/** One entered dungeon as kept between visits (DEC-151). Each new type adds its own member. */
export type DungeonRecord =
  | { type: "tomb"; state: TombRecord }
  | { type: "encampment"; state: CampRecord }
  | { type: "ruins"; state: RuinsRecord }
  | { type: "shrine"; state: ShrineRecord }
  | { type: "cave"; state: CaveRecord }
  | { type: "fortress"; state: FortressRecord };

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
  /** What holding an item changes outside battle, by item id (DEC-1040). Absent when none does. */
  itemBoons?: Record<string, PackItemBoon>;
  /** The pack's own item names by item id (#1481). Absent in an autosave from before them. */
  itemNames?: Record<string, string>;
  /** The pack's own quest names by quest id (#1481). Absent when it names none, as above. */
  questNames?: Record<string, string>;
  flags: string[];
  /** Applied effects in order, as `kind:detail`. */
  log: string[];
  /** The pack's dungeon quests. Absent when it has none, and in an autosave from before them. */
  dungeonDefs?: DungeonDef[];
  /** Each entered dungeon, kept across visits (DEC-151, DEC-602). Absent until one is entered. */
  dungeons?: Record<string, DungeonRecord>;
  /** The story's outcome effects by quest id. */
  dungeonEffects?: Record<string, DungeonEffects>;
  /** Story counters. A counter that was never added to is not listed. */
  counters?: Record<string, number>;
  /** Story leads opened, in order. */
  leads?: string[];
  /** The Tomb part of `dungeonDefs` and `dungeons`: views that are never saved themselves. */
  tombDefs?: TombDef[] | undefined;
  tombs?: Record<string, TombRecord> | undefined;
  /** The scene of the Tower's end hook (DEC-664). Absent when the pack has none. */
  towerEnd?: PlainScene;
};

const stores = new WeakMap<PlayState, QuestStore>();

const setTombDefs = (store: QuestStore, tombs: TombDef[] | undefined): void => {
  const next = [
    ...(store.dungeonDefs ?? []).filter((def) => def.type !== "tomb"),
    ...(tombs ?? []).map((def): DungeonDef => ({ ...def, type: "tomb" })),
  ];
  if (next.length > 0) store.dungeonDefs = next;
  else delete store.dungeonDefs;
};

const tombRecords = (store: QuestStore): Array<[string, TombRecord]> =>
  Object.entries(store.dungeons ?? {}).flatMap(([id, record]) =>
    record.type === "tomb" ? [[id, record.state] as [string, TombRecord]] : [],
  );

const setTombs = (store: QuestStore, tombs: Record<string, TombRecord> | undefined): void => {
  const next = Object.fromEntries<DungeonRecord>([
    ...Object.entries(store.dungeons ?? {}).filter(([, record]) => record.type !== "tomb"),
    ...Object.entries(tombs ?? {}).map(
      ([id, state]) => [id, { type: "tomb", state }] as [string, DungeonRecord],
    ),
  ]);
  if (Object.keys(next).length > 0) store.dungeons = next;
  else delete store.dungeons;
};

/**
 * Puts `tombDefs` and `tombs` on a store as views of the per-type fields, so their readers need no
 * change. An autosave from before the per-type fields holds its Tombs under these two names; they
 * move across here. The views are not enumerable, so nothing is saved twice.
 */
const withTombViews = (store: QuestStore): QuestStore => {
  const { tombDefs, tombs } = store;
  delete store.tombDefs;
  delete store.tombs;
  Object.defineProperties(store, {
    tombDefs: {
      enumerable: false,
      configurable: true,
      get: (): TombDef[] | undefined => {
        const found = store.dungeonDefs?.filter((def) => def.type === "tomb");
        return found && found.length > 0 ? (found as TombDef[]) : undefined;
      },
      set: (value: TombDef[] | undefined) => setTombDefs(store, value),
    },
    tombs: {
      enumerable: false,
      configurable: true,
      get: (): Record<string, TombRecord> | undefined => {
        const found = tombRecords(store);
        return found.length > 0 ? Object.fromEntries(found) : undefined;
      },
      set: (value: Record<string, TombRecord> | undefined) => setTombs(store, value),
    },
  });
  if (tombDefs) store.tombDefs = tombDefs;
  if (tombs) store.tombs = tombs;
  return store;
};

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
  stores.set(play, withTombViews(created));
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
    dungeonDefs?: DungeonDef[];
    dungeonEffects?: Record<string, DungeonEffects>;
    tombDefs?: TombDef[];
    bySpace?: Record<string, string>;
    markersByChapter?: Record<number, Record<string, string>>;
    /** The current chapter; with `markersByChapter` it picks the live markers. */
    chapter?: number;
    tuning?: Partial<QuestTuning>;
    itemBonuses?: Record<string, PackItemBonus>;
    itemBoons?: Record<string, PackItemBoon>;
    itemNames?: Record<string, string>;
    questNames?: Record<string, string>;
    towerEnd?: PlainScene;
  },
): QuestStore => {
  const store = ensureQuests(play);
  if (options.towerEnd) store.towerEnd = options.towerEnd;
  if (options.itemBonuses && Object.keys(options.itemBonuses).length > 0) {
    store.itemBonuses = options.itemBonuses;
  }
  if (options.itemBoons && Object.keys(options.itemBoons).length > 0) {
    store.itemBoons = options.itemBoons;
  }
  if (options.itemNames && Object.keys(options.itemNames).length > 0) {
    store.itemNames = options.itemNames;
  }
  if (options.questNames && Object.keys(options.questNames).length > 0) {
    store.questNames = options.questNames;
  }
  if (options.defs) store.defs = options.defs;
  if (options.tombDefs && options.tombDefs.length > 0) store.tombDefs = options.tombDefs;
  if (options.dungeonDefs && options.dungeonDefs.length > 0) {
    store.dungeonDefs = options.dungeonDefs;
  }
  if (options.dungeonEffects && Object.keys(options.dungeonEffects).length > 0) {
    store.dungeonEffects = options.dungeonEffects;
  }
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
      label?: string | undefined;
      scene?: string | undefined;
      place?: { space: string } | undefined;
      dungeon?: DungeonConfig | undefined;
    }>;
  }>;
  scenes?: PackPlainScene[] | undefined;
  items?:
    | Array<{
        id: string;
        label?: string | undefined;
        from?: object | undefined;
        bonus?: PackItemBonus | undefined;
        boon?: PackItemBoon | undefined;
      }>
    | undefined;
};

/** The story items a camp's own choices, or a shrine's blessings, hand out. */
const soldItems = (config: Partial<DungeonSetup>): string[] => {
  if (config.type === "encampment") {
    return (config.choices ?? []).flatMap((c) => (c.gives.kind === "item" ? [c.gives.item] : []));
  }
  if (config.type === "shrine") {
    return (config.altars ?? []).flatMap((a) =>
      a.blessing.kind === "item" ? [a.blessing.item] : [],
    );
  }
  return [];
};

/**
 * The quest's prize: its first item from that quest. A camp also sells side items by id, and one of
 * those listed first must not stand in for the prize. A shrine's blessing item is never its prize,
 * so a shrine with no other item has none.
 */
const itemFromQuest = (
  story: QuestPackData,
  questId: string,
  sold: readonly string[] = [],
  soldMayBePrize = true,
): string | null => {
  const ids = (story.items ?? [])
    .filter((item) => (item.from as { quest?: string } | undefined)?.quest === questId)
    .map((item) => item.id);
  return ids.find((id) => !sold.includes(id)) ?? (soldMayBePrize ? ids[0] : null) ?? null;
};

/** Cuts a label to a view field's length, on a whole character, so the frame can still be sent. */
export const fitName = (label: string, max: number): string => {
  if (label.length <= max) return label;
  let cut = "";
  for (const char of label) {
    if (cut.length + char.length >= max) break;
    cut += char;
  }
  return `${cut}…`;
};

/** A view's name fields hold 80 characters. */
const viewName = (label: string): string => fitName(label, 80);

/** The pack's name for an item in this game, else the table's; never the raw id. */
export const playItemName = (play: PlayState, id: string): string =>
  itemNameIn(tryQuests(play)?.itemNames, id);

/**
 * The quest defs and markers a loaded pack declares: each quest of a type with a dungeon loop, each
 * other quest with a plain scene, in its chapter, and each placed quest's space. A quest with
 * neither has no def. Lint has already
 * refused a scene id that is not declared; one that gets here anyway throws, so a broken pack is
 * never played as if the quest were missing.
 */
export const questsFromPack = (
  story: QuestPackData,
): {
  defs: QuestDef[];
  dungeonDefs: DungeonDef[];
  dungeonEffects: Record<string, DungeonEffects>;
  bySpace: Record<string, string>;
  markersByChapter: Record<number, Record<string, string>>;
  itemBonuses: Record<string, PackItemBonus>;
  itemBoons: Record<string, PackItemBoon>;
  itemNames: Record<string, string>;
  questNames: Record<string, string>;
  towerEnd?: PlainScene;
} => {
  const towerEnd = towerEndSceneFrom(story.scenes ?? []);
  const scenes = new Map((story.scenes ?? []).map((scene) => [scene.id, scene]));
  const itemBonuses = Object.fromEntries(
    (story.items ?? []).flatMap((item) => (item.bonus ? [[item.id, item.bonus] as const] : [])),
  );
  const itemBoons = Object.fromEntries(
    (story.items ?? []).flatMap((item) => (item.boon ? [[item.id, item.boon] as const] : [])),
  );
  const itemNames = Object.fromEntries(
    (story.items ?? []).flatMap(({ id, label }) =>
      // The Ruined Keep's pack words this one shorter than its screens always have.
      label && !(id === "oath-blade" && label === "The oath-blade")
        ? [[id, viewName(label)] as const]
        : [],
    ),
  );
  const questNames = Object.fromEntries(
    story.chapters.flatMap((chapter) =>
      chapter.quests.flatMap(({ id, label }) => (label ? [[id, viewName(label)] as const] : [])),
    ),
  );
  const defs: QuestDef[] = [];
  const dungeonDefs: DungeonDef[] = [];
  const dungeonEffects: Record<string, DungeonEffects> = {};
  const markersByChapter: Record<number, Record<string, string>> = {};
  for (const chapter of story.chapters) {
    const markers: Record<string, string> = {};
    markersByChapter[chapter.index] = markers;
    for (const quest of chapter.quests) {
      if (quest.place) markers[quest.place.space] = quest.id;
      const { effects, ...config } = quest.dungeon ?? { effects: undefined };
      if (effects) dungeonEffects[quest.id] = effects;
      const type = (quest.quest_type ?? quest.dungeon?.type) as DungeonType | undefined;
      const loop = type ? DUNGEON_LOOPS[type] : undefined;
      // A type that needs its block plays as its plain scene without one, as before it had a loop.
      if (type && loop && (quest.dungeon || !loop.needsConfig)) {
        dungeonDefs.push({
          id: quest.id,
          chapter: chapter.index,
          item: itemFromQuest(
            story,
            quest.id,
            soldItems(config as Partial<DungeonSetup>),
            type !== "shrine",
          ),
          type,
          ...(quest.dungeon ? { config: config as DungeonSetup } : {}),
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
    dungeonDefs,
    dungeonEffects,
    bySpace: { ...(markersByChapter[first] ?? {}) },
    markersByChapter,
    itemBonuses,
    itemBoons,
    itemNames,
    questNames,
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
  const ids = [...store.defs, ...(store.dungeonDefs ?? [])]
    .filter((d) => d.chapter === chapter)
    .map((d) => d.id);
  return { done: ids.filter((id) => store.done.includes(id)).length, total: ids.length };
};

/** Whether one of these heroes holds an item with this boon. */
export const holdsBoon = (
  play: PlayState,
  heroIds: readonly string[],
  boon: PackItemBoon,
): boolean => {
  const store = tryQuests(play);
  return heroIds.some((hero) =>
    (store?.items[hero] ?? []).some((item) => store?.itemBoons?.[item] === boon),
  );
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
  const restored = withTombViews(JSON.parse(saved) as QuestStore);
  stores.set(play, restored);
  return restored;
};
