import type { z } from "zod";
import { CAPTION_RULE, captionCapMessage } from "./assets.ts";
import { flagReadsInCondition, type PackCondition } from "./conditions.ts";
import { type DungeonConfig, dungeonFlagReads, dungeonFlagWrites } from "./dungeon.ts";

/** One lint finding: the rule (`P2-1`, `P2-3`, `A1-13`), a dotted path into the pack, and text. */
export interface PackIssue {
  rule: string;
  path: string;
  message: string;
}

/** What the lint reads of an effect. Other fields are allowed and ignored. */
export interface LintEffect {
  kind: string;
  flag?: string | undefined;
  [field: string]: unknown;
}

interface LintEntry {
  when?: PackCondition | undefined;
  effects: LintEffect[];
}

/**
 * The parts of a story the semantic lint reads. It is a structural type, so any story shape with
 * these fields (chapters, entry points, scenes, endings) can be linted.
 */
export interface LintStory {
  game: { start?: LintEntry | undefined; end?: LintEntry | undefined };
  chapters: Array<{
    start?: LintEntry | undefined;
    end?: LintEntry | undefined;
    timed_beats: Array<{ when?: PackCondition | undefined; effects: LintEffect[] }>;
    quests: Array<{
      id: string;
      quest_type?: string | undefined;
      scene?: string | undefined;
      place?: { space: string } | undefined;
      when?: PackCondition | undefined;
      dungeon?: DungeonConfig | undefined;
    }>;
  }>;
  scenes?: Array<{ options: Array<{ effects: LintEffect[] }> }> | undefined;
  endings?: { win: Array<{ when?: PackCondition | undefined }> } | undefined;
}

/**
 * Quest lint (P2-1): a quest without a type names a scene; a dungeon block is of the quest's type;
 * one quest per space.
 */
export function questShapeIssues(story: LintStory): PackIssue[] {
  const issues: PackIssue[] = [];
  const bySpace = new Map<string, string>();
  for (const [ci, chapter] of story.chapters.entries()) {
    for (const [qi, quest] of chapter.quests.entries()) {
      const path = `chapters.${ci}.quests.${qi}`;
      if (quest.dungeon && quest.quest_type && quest.dungeon.type !== quest.quest_type) {
        issues.push({
          rule: "P2-1",
          path: `${path}.dungeon.type`,
          message: `P2-1: quest ${quest.id} is a ${quest.quest_type} but its dungeon block is for a ${quest.dungeon.type}.`,
        });
      }
      if (
        quest.quest_type === undefined &&
        quest.scene === undefined &&
        quest.dungeon === undefined
      ) {
        issues.push({
          rule: "P2-1",
          path,
          message: `P2-1: quest ${quest.id} has no quest_type and no scene; a quest omits its type only when it names a scene.`,
        });
      }
      const space = quest.place?.space;
      if (space === undefined) continue;
      const other = bySpace.get(space);
      if (other !== undefined) {
        issues.push({
          rule: "P2-1",
          path: `${path}.place.space`,
          message: `P2-1: quests ${other} and ${quest.id} share space ${space}; a space holds one quest marker.`,
        });
      } else {
        bySpace.set(space, quest.id);
      }
    }
  }
  return issues;
}

/**
 * Semantic lint (P2-3): a flag read in a condition must be set or cleared somewhere in the story.
 * Includes the quest shape issues, as the pack-v2 lint did.
 */
export function flagCoverageIssues(story: LintStory): PackIssue[] {
  const reads: Array<{ flag: string; path: string }> = [];
  const writes = new Set<string>();

  const walk = (effects: LintEffect[], when: PackCondition | undefined, path: string): void => {
    if (when) {
      for (const flag of flagReadsInCondition(when)) reads.push({ flag, path: `${path}.when` });
    }
    for (const effect of effects) {
      if ((effect.kind === "set-flag" || effect.kind === "clear-flag") && effect.flag) {
        writes.add(effect.flag);
      }
    }
  };

  if (story.game.start) walk(story.game.start.effects, story.game.start.when, "game.start");
  if (story.game.end) walk(story.game.end.effects, story.game.end.when, "game.end");
  for (const [ci, chapter] of story.chapters.entries()) {
    const base = `chapters.${ci}`;
    if (chapter.start) walk(chapter.start.effects, chapter.start.when, `${base}.start`);
    if (chapter.end) walk(chapter.end.effects, chapter.end.when, `${base}.end`);
    for (const [bi, beat] of chapter.timed_beats.entries()) {
      walk(beat.effects, beat.when, `${base}.timed_beats.${bi}`);
    }
    for (const [qi, quest] of chapter.quests.entries()) {
      if (quest.dungeon) {
        for (const flag of dungeonFlagWrites(quest.dungeon)) writes.add(flag);
        for (const flag of dungeonFlagReads(quest.dungeon)) {
          reads.push({ flag, path: `${base}.quests.${qi}.dungeon` });
        }
      }
      if (!quest.when) continue;
      for (const flag of flagReadsInCondition(quest.when)) {
        reads.push({ flag, path: `${base}.quests.${qi}.when` });
      }
    }
  }
  for (const scene of story.scenes ?? []) {
    for (const option of scene.options) {
      for (const effect of option.effects) {
        if (effect.kind === "flag" && effect.flag) writes.add(effect.flag);
      }
    }
  }
  for (const [wi, line] of (story.endings?.win ?? []).entries()) {
    if (!line.when) continue;
    for (const flag of flagReadsInCondition(line.when)) {
      reads.push({ flag, path: `endings.win.${wi}.when` });
    }
  }

  const issues = questShapeIssues(story);
  for (const read of reads) {
    if (!writes.has(read.flag)) {
      issues.push({
        rule: "P2-3",
        path: read.path,
        message: `P2-3: flag ${read.flag} is read but never set or cleared in this story.`,
      });
    }
  }
  return issues;
}

/** What the A1 caption check reads of an asset. Other fields are allowed and ignored. */
export interface CaptionAsset {
  type: string;
  kind?: string | undefined;
  text?: string | undefined;
  [field: string]: unknown;
}

/**
 * A1-13 (DEC-576): a caption shows at most `CAPTION_MAX` code points once `[pause N]` markup is
 * removed (#962). Longer lines are split; malformed pause markup is an A1-13 issue too.
 */
export function captionIssues(assets: Record<string, CaptionAsset>): PackIssue[] {
  const issues: PackIssue[] = [];
  for (const [id, asset] of Object.entries(assets)) {
    if (asset.type !== "atomic" || asset.kind !== "caption" || asset.text === undefined) continue;
    const message = captionCapMessage(asset.text, `caption ${id}`);
    if (message !== undefined) {
      issues.push({ rule: CAPTION_RULE, path: `assets.${id}`, message });
    }
  }
  return issues;
}

const TAGGED = /^(?:P2|A1|TL|ST|EF|EN|TW)-\d+/;

/** The rule a schema message names (`P2-2: ...`, `A1-13: ...`), or `P2-1` when it names none. */
export function packIssueRule(message: string): string {
  return TAGGED.exec(message)?.[0] ?? "P2-1";
}

/** A Zod error as lint issues, each with a rule and a dotted path. */
export function packIssues(error: z.ZodError): PackIssue[] {
  return error.issues.map((item) => {
    const rule = packIssueRule(item.message);
    const message = TAGGED.test(item.message) ? item.message : `${rule}: ${item.message}`;
    return { rule, path: item.path.map(String).join("."), message };
  });
}
