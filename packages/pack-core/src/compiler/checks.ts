import { campaignTowerUnlockIssues } from "../campaign.ts";
import { flagCoverageIssues, type LintStory, type PackIssue, questShapeIssues } from "../lint.ts";
import type { Quest } from "../quest.ts";
import { sceneDataIssues } from "../scenes.ts";
import { nestedTimelineIssues, timelineIssues } from "../timeline.ts";
import { assetCycles } from "./cycles.ts";
import { type CompileIssue, issue } from "./issues.ts";
import type { MergedPack } from "./merge.ts";

export type CompileMode = "release" | "dev";

/**
 * The story shape the P2 lints read. The pack's own chapters come first, then one more chapter
 * holding the top-level pack-v3 quests that no chapter lists. A chapter quest with a top-level
 * quest's id is that quest: it is linted once, in its chapter, with the top-level quest's type,
 * scene and place filling any field the chapter entry leaves out.
 */
function lintStoryOf(pack: MergedPack) {
  const plainScenes = new Set((pack.scenes ?? []).map((scene) => scene.id));
  const lintQuest = (id: string, quest: Quest) => ({
    id,
    quest_type: quest.type,
    // A quest's `scene` is a presentation asset; it is also a plain scene when one has that id.
    scene: quest.scene !== undefined && plainScenes.has(quest.scene) ? quest.scene : undefined,
    place: quest.place.space === "random" ? undefined : { space: quest.place.space },
  });
  const chapters = (pack.chapters ?? []).map((chapter) => ({
    ...chapter,
    quests: chapter.quests.map((entry) => {
      const topLevel = Object.hasOwn(pack.quests, entry.id) ? pack.quests[entry.id] : undefined;
      if (topLevel === undefined) return entry;
      const resolved = lintQuest(entry.id, topLevel);
      return {
        ...entry,
        quest_type: entry.quest_type ?? resolved.quest_type,
        scene: entry.scene ?? resolved.scene,
        place: entry.place ?? resolved.place,
      };
    }),
  }));
  const listed = new Set(chapters.flatMap((chapter) => chapter.quests.map((quest) => quest.id)));
  const topLevel = Object.entries(pack.quests).filter(([id]) => !listed.has(id));
  const questIds = topLevel.map(([id]) => id);
  const quests = topLevel.map(([id, quest]) => lintQuest(id, quest));
  const story: LintStory = {
    game: pack.game ?? {},
    chapters: [...chapters, { timed_beats: [], quests }],
    scenes: pack.scenes,
    endings: pack.endings,
  };
  return { story, topLevelChapter: chapters.length, questIds };
}

/** `chapters.<n>.quests.3`, in the top-level quests' chapter, reads as `quests.<id>`. */
const questPath = (path: string, topLevelChapter: number, questIds: string[]): string =>
  path.replace(
    new RegExp(`^chapters\\.${topLevelChapter}\\.quests\\.(\\d+)`),
    (whole, index: string) => {
      const id = questIds[Number(index)];
      return id === undefined ? whole : `quests.${id}`;
    },
  );

/** P2-1 quest shape, P2-3 flag coverage, the DEC-645 Tower unlock and scene data cross-refs. */
export function storyIssues(pack: MergedPack): CompileIssue[] {
  const { story, topLevelChapter, questIds } = lintStoryOf(pack);
  const asErrors = (found: PackIssue[]) =>
    found.map((item) =>
      issue(
        "error",
        item.rule,
        "pack-lint",
        pack.id,
        questPath(item.path, topLevelChapter, questIds),
        item.message,
      ),
    );
  if (pack.kind === "base") return asErrors(questShapeIssues(story));
  return [
    ...asErrors(flagCoverageIssues(story)),
    ...asErrors(
      campaignTowerUnlockIssues({
        playable: pack.playable,
        tower: pack.tower,
        chapters: pack.chapters,
        quests: pack.quests,
        items: pack.items,
      }),
    ),
    ...asErrors(
      sceneDataIssues({
        chapters: story.chapters,
        scenes: pack.scenes,
        items: pack.items,
        endings: pack.endings,
      }),
    ),
  ];
}

/** The `TL-` rules (decision 0006): how a timeline's clips fit together, and where one may play. */
export function timelineCheckIssues(pack: MergedPack): CompileIssue[] {
  const lookup = (id: string) => (Object.hasOwn(pack.assets, id) ? pack.assets[id] : undefined);
  const found = Object.entries(pack.assets).flatMap(([id, asset]) =>
    asset.type === "timeline"
      ? timelineIssues(asset, lookup).map((item) => ({ id, issue: item }))
      : [],
  );
  return [...found, ...nestedTimelineIssues(pack.assets)].map(({ id, issue: item }) =>
    issue(
      "error",
      item.rule,
      item.code,
      pack.assetOwner[id] ?? pack.id,
      item.path === "" ? `assets.${id}` : `assets.${id}.${item.path}`,
      `${item.message.slice(0, item.rule.length + 2)}${id}: ${item.message.slice(item.rule.length + 2)}`,
    ),
  );
}

/** Cycles in `pool`, `composite`, `chain` and `timeline` refs: the runtime would loop forever. */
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
