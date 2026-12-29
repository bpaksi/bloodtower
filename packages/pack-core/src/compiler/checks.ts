import { refsOf, type SourceAsset } from "../assets.ts";
import { INTRO_BEAT, isBaseOnlyBeat } from "../beats/background.ts";
import { campaignTowerUnlockIssues } from "../campaign.ts";
import { flagCoverageIssues, type LintStory, type PackIssue, questShapeIssues } from "../lint.ts";
import type { Quest } from "../quest.ts";
import { sceneDataIssues } from "../scenes.ts";
import type { SourceBasePack, SourcePack } from "../source.ts";
import { NARRATOR_ID, partProblems } from "../talk.ts";
import {
  endingRingIssues,
  nestedTimelineIssues,
  type TimelineIssue,
  timelineIssues,
  timelineWarnings,
} from "../timeline.ts";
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
    dungeon: quest.dungeon,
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
        dungeon: entry.dungeon ?? resolved.dungeon,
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

/** The rules of decisions 0006 and 0007 on every timeline: how its clips fit, and where it goes. */
export function timelineCheckIssues(pack: MergedPack): CompileIssue[] {
  const lookup = (id: string) => (Object.hasOwn(pack.assets, id) ? pack.assets[id] : undefined);
  const each = (check: typeof timelineIssues) =>
    Object.entries(pack.assets).flatMap(([id, asset]) =>
      asset.type === "timeline" ? check(asset, lookup).map((item) => ({ id, issue: item })) : [],
    );
  const report =
    (severity: "error" | "warning") =>
    ({ id, issue: item }: { id: string; issue: TimelineIssue }) =>
      issue(
        severity,
        item.rule,
        item.code,
        pack.assetOwner[id] ?? pack.id,
        item.path === "" ? `assets.${id}` : `assets.${id}.${item.path}`,
        `${item.message.slice(0, item.rule.length + 2)}${id}: ${item.message.slice(item.rule.length + 2)}`,
      );
  return [
    ...[
      ...each(timelineIssues),
      ...nestedTimelineIssues(pack.assets),
      ...endingRingIssues(pack.assets),
    ].map(report("error")),
    ...each(timelineWarnings).map(report("warning")),
  ];
}

/**
 * EF-4 on the masks themselves: a mask is for one picture of this pack, and a story that replaced a
 * base painting cannot light it with the base's mask, which was cut from the other one.
 */
export function maskIssues(pack: MergedPack): CompileIssue[] {
  const own = (id: string) => (Object.hasOwn(pack.assets, id) ? pack.assets[id] : undefined);
  return Object.entries(pack.assets).flatMap(([id, asset]) => {
    if (asset.type !== "atomic" || asset.mask_of === undefined) return [];
    const painting = own(asset.mask_of);
    const owner = pack.assetOwner[id] ?? pack.id;
    const add = (path: string, text: string) =>
      issue("error", "EF-4", "timeline-effect", owner, path, `EF-4: ${text}`);
    if (painting?.type !== "atomic" || !["image", "portrait"].includes(painting.kind)) {
      return [add(`assets.${id}.mask_of`, `mask ${id} is for ${asset.mask_of}, not a picture.`)];
    }
    if (owner === pack.id || pack.assetOwner[asset.mask_of] !== pack.id) return [];
    const used = Object.entries(pack.assets).filter(
      ([, node]) =>
        node.type === "timeline" &&
        node.clips.some((clip) => clip.track === "visual" && clip.mask === id),
    );
    return used.map(([beat]) =>
      add(
        `assets.${beat}`,
        `${beat}: uses mask ${id} of ${owner}, and ${pack.id} replaced its painting ${asset.mask_of}. Give the story its own mask.`,
      ),
    );
  });
}

/**
 * Talking pictures (decision 0006). TK-1: a recording's parts fit together and name people of the
 * pack. TK-3: a mouth on a picture names a character, a set of mouths, and on a stack the image it
 * moves with.
 */
export function talkIssues(pack: MergedPack): CompileIssue[] {
  return Object.entries(pack.assets).flatMap(([id, asset]) => {
    if (asset.type !== "atomic") return [];
    const owner = pack.assetOwner[id] ?? pack.id;
    const add = (rule: string, code: string, path: string, text: string) =>
      issue("error", rule, code, owner, `assets.${id}.${path}`, `${rule}: ${id}: ${text}`);
    const unknown = (who: string) => who !== NARRATOR_ID && !Object.hasOwn(pack.characters, who);
    const parts = asset.parts ?? [];
    return [
      ...partProblems(parts).map((text) => add("TK-1", "talk-parts", "parts", text)),
      ...parts.flatMap(({ who }, index) =>
        unknown(who)
          ? [add("TK-1", "talk-parts", `parts.${index}`, `${who} is nobody in this pack.`)]
          : [],
      ),
      ...Object.entries(asset.talks ?? {}).flatMap(([who, talk]) => {
        const wrong = (text: string) => add("TK-3", "talk-place", `talks.${who}`, text);
        const found = [];
        if (!Object.hasOwn(pack.characters, who)) {
          found.push(wrong(`${who} talks here, and is nobody in this pack.`));
        }
        const { mouths, image } = talk;
        const set =
          mouths !== undefined && Object.hasOwn(pack.assets, mouths)
            ? pack.assets[mouths]
            : undefined;
        // A missing one is reported with the pack's other references.
        if (set !== undefined && (set.type !== "atomic" || set.kind !== "mouth_set")) {
          const kind = set.type === "atomic" ? set.kind : set.type;
          found.push(
            wrong(`${who}'s mouths are ${mouths}, which is a ${kind} and not a mouth set.`),
          );
        }
        const images = asset.stack?.length;
        if (images !== undefined && image === undefined && !talk.check && !talk.off) {
          found.push(wrong(`${who}'s mouth does not say which image of the stack it moves with.`));
        } else if (image !== undefined && image >= (images ?? 0)) {
          found.push(
            wrong(
              images === undefined
                ? `${who}'s mouth is on image ${image}, and this is one flat picture.`
                : `${who}'s mouth is on image ${image}, and the stack has ${images}, counted from 0.`,
            ),
          );
        }
        return found;
      }),
    ];
  });
}

/** Every asset these reach, themselves included: pictures, masks, art, and where endings go. */
function reachedFrom(assets: Record<string, SourceAsset>, refs: readonly string[]): Set<string> {
  const reached = new Set<string>();
  const open = [...refs];
  for (let id = open.pop(); id !== undefined; id = open.pop()) {
    if (reached.has(id) || !Object.hasOwn(assets, id)) continue;
    reached.add(id);
    const asset = assets[id];
    if (asset === undefined) continue;
    open.push(...refsOf(asset));
    if (asset.type === "timeline" && asset.ending?.kind === "go-to") open.push(asset.ending.beat);
  }
  return reached;
}

const BACKGROUND_TRACKS = ["picture", "camera", "visual"];

/**
 * The backgrounds of the game's own pages (decision 0007). BG-1: a story leaves them and all they
 * show alone, so it is judged by the story's own source and not by the merged pack. BG-2: each has
 * one binding to one timeline of pictures and effects, so none can speak or reach the Tower.
 */
export function backgroundIssues(
  source: SourcePack,
  base: SourceBasePack | undefined,
): CompileIssue[] {
  const add = (rule: string, path: string, text: string) =>
    issue("error", rule, "beat-background", source.id, path, `${rule}: ${text}`);
  if (source.kind === "story") {
    const shown = reachedFrom(
      base?.assets ?? {},
      (base?.beats ?? []).flatMap((one) => (isBaseOnlyBeat(one.beat) ? one.pool.refs : [])),
    );
    const touched = (where: string, entries: object, does: string) =>
      Object.keys(entries).flatMap((id) =>
        shown.has(id)
          ? [add("BG-1", `${where}.${id}`, `a story ${does} ${id}, a base-only beat of the game.`)]
          : [],
      );
    return [
      ...source.beats.flatMap(({ id, beat }, index) =>
        isBaseOnlyBeat(beat)
          ? [add("BG-1", `beats.${index}`, `${id}: only the base pack binds ${beat}.`)]
          : [],
      ),
      ...touched("overrides.assets", source.overrides.assets, "cannot change"),
      ...touched("assets", source.assets, "cannot add to"),
    ];
  }
  const { assets } = source;
  const seen = new Set<string>();
  const landingRef = source.beats.find((one) => one.beat === "shell.landing")?.pool.refs[0];
  return source.beats.flatMap(({ id, beat, guard, pool }, index) => {
    if (!isBaseOnlyBeat(beat)) return [];
    const isIntro = beat === INTRO_BEAT;
    const wrong = (text: string) => add("BG-2", `beats.${index}`, `${id}: ${text}`);
    const found: CompileIssue[] = [];
    if (seen.has(beat)) found.push(wrong(`${beat} is bound twice, and it has one beat.`));
    seen.add(beat);
    // The format itself refuses the other guards.
    if (guard?.flag !== undefined) found.push(wrong(`${beat} plays before a game has flags.`));
    const [ref] = pool.refs;
    if (pool.refs.length !== 1 || ref === undefined) {
      found.push(wrong(`${beat} plays one beat, and this names ${pool.refs.length}.`));
    }
    // A name the pack does not have is reported with its other references.
    const first = ref !== undefined && Object.hasOwn(assets, ref) ? assets[ref] : undefined;
    if (first !== undefined && first.type !== "timeline") {
      found.push(wrong(`${ref} is no timeline.`));
    }
    if (first?.type === "timeline" && !first.clips.some((clip) => clip.track === "picture")) {
      found.push(wrong(`${ref} has no picture.`));
    }
    if (isIntro) {
      const stopAt = landingRef !== undefined && landingRef !== ref ? landingRef : undefined;
      const reached = new Set<string>();
      const open = [...pool.refs];
      for (let cur = open.pop(); cur !== undefined; cur = open.pop()) {
        if (reached.has(cur) || !Object.hasOwn(assets, cur)) continue;
        reached.add(cur);
        const asset = assets[cur];
        if (asset === undefined) continue;
        open.push(...refsOf(asset));
        if (
          asset.type === "timeline" &&
          asset.ending?.kind === "go-to" &&
          asset.ending.beat !== stopAt
        ) {
          open.push(asset.ending.beat);
        }
      }
      for (const reachedId of reached) {
        const asset = Object.hasOwn(assets, reachedId) ? assets[reachedId] : undefined;
        if (asset?.type !== "timeline") continue;
        for (const clip of asset.clips) {
          if (clip.track === "tower") {
            found.push(wrong(`${reachedId} has a tower clip. ${beat} cannot drive the Tower.`));
          }
        }
      }
      if (ref !== undefined && first?.type === "timeline") {
        const visited = new Set<string>();
        let cur: string | undefined = ref;
        while (cur !== undefined) {
          if (visited.has(cur)) {
            found.push(
              wrong(
                `${beat} loops through ${cur} and never ends. End with hold or go-to shell.landing.`,
              ),
            );
            break;
          }
          visited.add(cur);
          const tl: SourceAsset | undefined = Object.hasOwn(assets, cur) ? assets[cur] : undefined;
          if (tl?.type !== "timeline") break;
          if (tl.ending === undefined || tl.ending.kind === "hold") break;
          if (tl.ending.kind === "loop") {
            found.push(wrong(`${cur} loops. ${beat} must end with hold or go-to shell.landing.`));
            break;
          }
          if (stopAt !== undefined && tl.ending.beat === stopAt) break;
          cur = tl.ending.beat;
        }
      }
      return found;
    }
    for (const reached of reachedFrom(assets, pool.refs)) {
      const asset = Object.hasOwn(assets, reached) ? assets[reached] : undefined;
      if (asset?.type === "pool") {
        found.push(wrong(`${reached} is a pool, and a background shows one picture.`));
      }
      if (asset?.type !== "timeline") continue;
      for (const clip of asset.clips) {
        if (BACKGROUND_TRACKS.includes(clip.track)) continue;
        found.push(
          wrong(`${reached} has a ${clip.track} clip. A background has pictures and effects only.`),
        );
      }
    }
    return found;
  });
}

/**
 * EF-7: a mask with no picture yet, such as after its painting was replaced. A release refuses it.
 * One that names a file which is not there (`missing`) is the same. A dev compile leaves the mask and its effects out, so the new painting still plays.
 */
export function withoutEmptyMasks(
  pack: MergedPack,
  mode: CompileMode,
  missing: ReadonlySet<string>,
): { pack: MergedPack; issues: CompileIssue[] } {
  const empty = new Set(
    Object.entries(pack.assets).flatMap(([id, asset]) =>
      asset.type === "atomic" &&
      asset.mask_of !== undefined &&
      (asset.file === undefined || missing.has(id))
        ? [id]
        : [],
    ),
  );
  if (empty.size === 0) return { pack, issues: [] };
  const issues = [...empty].map((id) =>
    issue(
      mode === "release" ? "error" : "warning",
      "EF-7",
      "mask-missing",
      pack.assetOwner[id] ?? pack.id,
      `assets.${id}`,
      `EF-7: mask ${id} has no picture yet, so its effects are left out.`,
    ),
  );
  const assets: MergedPack["assets"] = {};
  for (const [id, asset] of Object.entries(pack.assets)) {
    if (empty.has(id)) continue;
    assets[id] =
      asset.type === "timeline"
        ? {
            ...asset,
            clips: asset.clips.filter(
              (clip) => clip.track !== "visual" || clip.mask === undefined || !empty.has(clip.mask),
            ),
          }
        : asset;
  }
  return { pack: { ...pack, assets }, issues };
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
