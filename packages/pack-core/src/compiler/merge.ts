import type { Pool, SourceAsset } from "../assets.ts";
import type { SourceBeatBinding } from "../beats/binding.ts";
import type { SourceCharacter } from "../character.ts";
import { applyOverride, type Override } from "../inherit.ts";
import type { Board, Quest } from "../quest.ts";
import type { SourceBasePack, SourceStoryPack } from "../source.ts";
import { type CompileIssue, issue } from "./issues.ts";

type BaseGameplay = Pick<
  SourceBasePack,
  "board" | "cover" | "building_types" | "quest_types" | "heroes" | "tuning" | "seal_boons"
>;
type StoryGameplay = Pick<
  SourceStoryPack,
  | "settings"
  | "tower"
  | "scenes"
  | "items"
  | "endings"
  | "rumours"
  | "route"
  | "playable"
  | "tagline"
  | "engine_min"
  | "players"
  | "day"
  | "start"
  | "setup"
  | "first_move"
  | "game"
  | "chapters"
  | "seals"
  | "objectives"
  | "pieces"
>;

/** Base and story merged into one flat source-shaped pack, not yet stripped or validated. */
export interface MergedPack extends BaseGameplay, StoryGameplay {
  id: string;
  version: string;
  name: string;
  kind: "base" | "story";
  /** The source packs merged, base first. */
  compiledFrom: string[];
  characters: Record<string, SourceCharacter>;
  assets: Record<string, SourceAsset>;
  quests: Record<string, Quest>;
  /** The source pack whose folder each asset's media file is read from. */
  assetOwner: Record<string, string>;
  /** The source pack whose folder the cover is read from. */
  coverOwner?: string | undefined;
  /** Beat bindings by layer, still with their authoring notes. */
  beats: { story: SourceBeatBinding[]; base: SourceBeatBinding[] };
}

const OVERRIDE_ERROR = "pack-override-no-base";

/**
 * Apply one collection's overrides. A failing override (an `extend` with no base entry) is a
 * compile error naming the entry id and its error code (decision 0003), never a throw.
 */
function applyOverrides<T extends object>(
  merged: Record<string, T>,
  base: Record<string, T>,
  overrides: Record<string, Override<T, Partial<T>>>,
  collection: string,
  pack: string,
  issues: CompileIssue[],
  onApplied: (id: string) => void,
): void {
  for (const [id, override] of Object.entries(overrides)) {
    const path = `overrides.${collection}.${id}`;
    const baseEntry = Object.hasOwn(base, id) ? base[id] : undefined;
    let next: T | undefined;
    try {
      next = applyOverride(baseEntry, override);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      issues.push(
        issue(
          "error",
          "P2-2",
          OVERRIDE_ERROR,
          pack,
          path,
          `${collection} override ${id} failed (${OVERRIDE_ERROR}): ${why}`,
        ),
      );
      continue;
    }
    if (next === undefined) {
      if (baseEntry === undefined) {
        issues.push(
          issue(
            "warning",
            "P2-2",
            "pack-override-unused",
            pack,
            path,
            `${collection} override ${id} suppresses an entry the base pack does not have.`,
          ),
        );
      }
      delete merged[id];
    } else {
      merged[id] = next;
    }
    onApplied(id);
  }
}

/** A story's own entries add to the base. Reusing a base id needs an override instead. */
function addOwn<T>(
  merged: Record<string, T>,
  own: Record<string, T>,
  collection: string,
  pack: string,
  issues: CompileIssue[],
): void {
  for (const [id, entry] of Object.entries(own)) {
    if (Object.hasOwn(merged, id)) {
      issues.push(
        issue(
          "error",
          "P2-1",
          "pack-duplicate-id",
          pack,
          `${collection}.${id}`,
          `${collection} ${id} is already in the base pack; change it with an override.`,
        ),
      );
      continue;
    }
    merged[id] = entry;
  }
}

/** A story pool over a base pool appends its refs unless it says `replace: true`. */
function mergePool(
  base: Pool,
  story: Pool,
  id: string,
  pack: string,
  issues: CompileIssue[],
): Pool {
  if (story.replace) return { ...story, replace: false };
  const merged: Pool = { ...story, refs: [...base.refs, ...story.refs], replace: false };
  if (base.weights && story.weights) {
    merged.weights = [...base.weights, ...story.weights];
  } else if (base.weights || story.weights) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "pool-weights",
        pack,
        `assets.${id}.weights`,
        `pool ${id} appends to its base pool, but only one of them has weights; give both or neither.`,
      ),
    );
    delete merged.weights;
  }
  return merged;
}

/**
 * A story board over its base board: story spaces add or replace base spaces by id, a story region
 * label replaces the base label with the same id, river crossings add, and the story's draft note
 * wins.
 */
function mergeBoard(base: Board | undefined, story: Board | undefined): Board | undefined {
  if (!base) return story;
  if (!story) return base;
  const storyRegions = new Set(story.region_labels.flatMap((label) => label.id ?? []));
  const draftNote = story.draft_note ?? base.draft_note;
  return {
    spaces: { ...base.spaces, ...story.spaces },
    region_labels: [
      ...base.region_labels.filter(
        (label) => label.id === undefined || !storyRegions.has(label.id),
      ),
      ...story.region_labels,
    ],
    river_crossings: [...base.river_crossings, ...story.river_crossings],
    ...(draftNote === undefined ? {} : { draft_note: draftNote }),
  };
}

/** Merge a base pack and, optionally, a story pack that extends it. */
export function mergePacks(
  base: SourceBasePack,
  story?: SourceStoryPack,
): { pack: MergedPack; issues: CompileIssue[] } {
  const issues: CompileIssue[] = [];
  const assetOwner: Record<string, string> = {};
  for (const id of Object.keys(base.assets)) assetOwner[id] = base.id;

  const shared = {
    board: base.board,
    cover: base.cover,
    building_types: base.building_types,
    quest_types: base.quest_types,
    heroes: base.heroes,
    tuning: base.tuning,
    seal_boons: base.seal_boons,
  };
  if (!story) {
    return {
      pack: {
        id: base.id,
        version: base.version,
        name: base.name,
        kind: "base",
        compiledFrom: [base.id],
        characters: { ...base.characters },
        assets: { ...base.assets },
        quests: { ...base.quests },
        ...shared,
        assetOwner,
        coverOwner: base.cover === undefined ? undefined : base.id,
        beats: { story: [], base: base.beats },
      },
      issues,
    };
  }

  const characters = { ...base.characters };
  addOwn(characters, story.characters, "characters", story.id, issues);
  applyOverrides(
    characters,
    base.characters,
    story.overrides.characters as Record<
      string,
      Override<SourceCharacter, Partial<SourceCharacter>>
    >,
    "characters",
    story.id,
    issues,
    () => {},
  );

  const quests = { ...base.quests };
  addOwn(quests, story.quests, "quests", story.id, issues);
  applyOverrides(
    quests,
    base.quests,
    story.overrides.quests as Record<string, Override<Quest, Partial<Quest>>>,
    "quests",
    story.id,
    issues,
    () => {},
  );

  const assets = { ...base.assets };
  for (const [id, entry] of Object.entries(story.assets)) {
    const baseEntry = Object.hasOwn(base.assets, id) ? base.assets[id] : undefined;
    if (baseEntry === undefined) {
      assets[id] = entry;
    } else if (baseEntry.type === "pool" && entry.type === "pool") {
      assets[id] = mergePool(baseEntry, entry, id, story.id, issues);
    } else {
      issues.push(
        issue(
          "error",
          "P2-1",
          "pack-duplicate-id",
          story.id,
          `assets.${id}`,
          `asset ${id} is already in the base pack; only a pool may extend it. Use overrides.assets to replace it.`,
        ),
      );
      continue;
    }
    assetOwner[id] = story.id;
  }
  applyOverrides(
    assets,
    base.assets,
    story.overrides.assets as Record<string, Override<SourceAsset, Partial<SourceAsset>>>,
    "assets",
    story.id,
    issues,
    (id) => {
      assetOwner[id] = story.id;
    },
  );
  for (const id of Object.keys(assetOwner)) {
    if (!Object.hasOwn(assets, id)) delete assetOwner[id];
  }

  const board = mergeBoard(base.board, story.board);
  return {
    pack: {
      id: story.id,
      version: story.version,
      name: story.name,
      kind: "story",
      compiledFrom: [base.id, story.id],
      characters,
      assets,
      quests,
      ...shared,
      board,
      cover: story.cover ?? base.cover,
      settings: story.settings,
      tower: story.tower,
      scenes: story.scenes,
      items: story.items,
      endings: story.endings,
      rumours: story.rumours,
      route: story.route,
      playable: story.playable,
      tagline: story.tagline,
      engine_min: story.engine_min,
      players: story.players,
      day: story.day,
      start: story.start,
      setup: story.setup,
      first_move: story.first_move,
      game: story.game,
      chapters: story.chapters,
      seals: story.seals,
      objectives: story.objectives,
      pieces: story.pieces,
      beats: { story: story.beats, base: base.beats },
      assetOwner,
      coverOwner:
        story.cover !== undefined ? story.id : base.cover !== undefined ? base.id : undefined,
    },
    issues,
  };
}
