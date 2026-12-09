import { z } from "zod";
import { idSchema } from "./ids.ts";
import type { PackIssue } from "./lint.ts";

/** DEC-645: what unlocks the Tower. A story names exactly one. */
export const towerUnlockSchema = z
  .strictObject({
    /** A chapter opens, by its index. */
    chapter_opens: z.number().int().positive().optional(),
    /** A chapter's quests are all done, by its index. */
    chapter_quests_done: z.number().int().positive().optional(),
    quest_done: idSchema.optional(),
    item_held: idSchema.optional(),
  })
  .superRefine((unlock, ctx) => {
    if (Object.values(unlock).filter((value) => value !== undefined).length !== 1) {
      ctx.addIssue({
        code: "custom",
        message: "P2-1: the Tower unlock names exactly one trigger (DEC-645).",
      });
    }
  });

/** The Tower (DEC-358): a playable story names what unlocks it, or it could not be won. */
export const towerSchema = z.strictObject({ unlock: towerUnlockSchema });

export type PackTowerUnlock = z.infer<typeof towerUnlockSchema>;
export type PackTower = z.infer<typeof towerSchema>;

/** The parts of a story the Tower unlock lint reads. */
export interface TowerLintStory {
  playable: boolean;
  tower?: PackTower | undefined;
  chapters: Array<{ index: number; quests: Array<{ id: string }> }>;
  items?: Array<{ id: string }> | undefined;
}

/**
 * DEC-645 lint: a playable story names the trigger that unlocks its Tower, or the Tower would never
 * open and the game could not be won (DEC-062). What the trigger names is declared by the story.
 */
export function towerUnlockIssues(story: TowerLintStory): PackIssue[] {
  const issue = (rule: string, message: string): PackIssue => ({
    rule,
    path: "tower.unlock",
    message: `${rule}: ${message}`,
  });
  const unlock = story.tower?.unlock;
  if (!unlock) {
    return story.playable
      ? [issue("P2-1", "the story names no Tower unlock, so its Tower would never open (DEC-645).")]
      : [];
  }
  const indexes = story.chapters.map((c) => c.index);
  const questIds = story.chapters.flatMap((c) => c.quests.map((q) => q.id));
  const itemIds = (story.items ?? []).map((item) => item.id);
  const missing = [
    ...[unlock.chapter_opens, unlock.chapter_quests_done].flatMap((index) =>
      index === undefined || indexes.includes(index) ? [] : [`chapter ${index}`],
    ),
    ...(unlock.quest_done === undefined || questIds.includes(unlock.quest_done)
      ? []
      : [`quest ${unlock.quest_done}`]),
    ...(unlock.item_held === undefined || itemIds.includes(unlock.item_held)
      ? []
      : [`item ${unlock.item_held}`]),
  ];
  return missing.map((name) =>
    issue("P2-2", `the Tower unlock names ${name}, which the story does not declare.`),
  );
}
