import { flagCoverageIssues, type LintStory, type PackIssue, questShapeIssues } from "../lint.ts";
import { sceneDataIssues } from "../scenes.ts";
import { towerUnlockIssues } from "../tower.ts";
import { assetCycles } from "./cycles.ts";
import { type CompileIssue, issue } from "./issues.ts";
import type { MergedPack } from "./merge.ts";

export type CompileMode = "release" | "dev";

/**
 * The story shape the P2 lints read. A pack-v3 pack has no chapter list yet, so its quests sit in
 * one chapter. Index 0 is never a real chapter number (they start at 1), so a Tower unlock that
 * names a chapter is reported as undeclared.
 */
function lintStoryOf(pack: MergedPack) {
  const questIds = Object.keys(pack.quests);
  const plainScenes = new Set((pack.scenes ?? []).map((scene) => scene.id));
  const quests = Object.entries(pack.quests).map(([id, quest]) => ({
    id,
    quest_type: quest.type,
    // A quest's `scene` is a presentation asset; it is also a plain scene when one has that id.
    scene: quest.scene !== undefined && plainScenes.has(quest.scene) ? quest.scene : undefined,
    place: quest.place.space === "random" ? undefined : { space: quest.place.space },
  }));
  const story: LintStory = {
    game: {},
    chapters: [{ timed_beats: [], quests }],
    scenes: pack.scenes,
    endings: pack.endings,
  };
  return { story, quests, questIds };
}

/** `chapters.0.quests.3` reads as `quests.<id>` in a pack-v3 pack. */
const questPath = (path: string, questIds: string[]): string =>
  path.replace(/^chapters\.0\.quests\.(\d+)/, (whole, index: string) => {
    const id = questIds[Number(index)];
    return id === undefined ? whole : `quests.${id}`;
  });

const asErrors = (found: PackIssue[], pack: string, code: string, questIds: string[]) =>
  found.map((item) =>
    issue("error", item.rule, code, pack, questPath(item.path, questIds), item.message),
  );

/** P2-1 quest shape, P2-3 flag coverage, the DEC-645 Tower unlock and scene data cross-refs. */
export function storyIssues(pack: MergedPack): CompileIssue[] {
  const { story, quests, questIds } = lintStoryOf(pack);
  if (pack.kind === "base")
    return asErrors(questShapeIssues(story), pack.id, "pack-lint", questIds);
  return [
    ...asErrors(flagCoverageIssues(story), pack.id, "pack-lint", questIds),
    ...asErrors(
      towerUnlockIssues({
        playable: true,
        tower: pack.tower,
        chapters: [{ index: 0, quests }],
        items: pack.items,
      }),
      pack.id,
      "pack-lint",
      questIds,
    ),
    ...asErrors(
      sceneDataIssues({
        chapters: [{ quests }],
        scenes: pack.scenes,
        items: pack.items,
        endings: pack.endings,
      }),
      pack.id,
      "pack-lint",
      questIds,
    ),
  ];
}

/** Cycles in `pool`, `composite` and `chain` refs: the runtime would loop forever. */
export function cycleIssues(pack: MergedPack): CompileIssue[] {
  return assetCycles(pack.assets).map((cycle) =>
    issue(
      "error",
      "P2-2",
      "asset-cycle",
      pack.id,
      `assets.${cycle[0]}`,
      `assets form a cycle: ${cycle.join(" → ")}.`,
    ),
  );
}

/** A1-20 (R-AST-ORG-7): a release ships only final assets. A dev compile only warns. */
export function draftIssues(pack: MergedPack, mode: CompileMode): CompileIssue[] {
  const severity = mode === "release" ? "error" : "warning";
  return Object.entries(pack.assets).flatMap(([id, asset]) =>
    asset.type === "atomic" && asset.status === "draft"
      ? [
          issue(
            severity,
            "A1-20",
            "asset-draft",
            pack.assetOwner[id] ?? pack.id,
            `assets.${id}`,
            `asset ${id} is a draft. A release ships only final assets (R-AST-ORG-7).`,
          ),
        ]
      : [],
  );
}

/** An empty pool plays nothing. Allowed (a slot may be empty), so only a warning. */
export function emptyPoolIssues(pack: MergedPack): CompileIssue[] {
  return Object.entries(pack.assets).flatMap(([id, asset]) =>
    asset.type === "pool" && asset.refs.length === 0
      ? [
          issue(
            "warning",
            "P2-2",
            "pool-empty",
            pack.assetOwner[id] ?? pack.id,
            `assets.${id}`,
            `pool ${id} has no variants, so it plays nothing.`,
          ),
        ]
      : [],
  );
}
