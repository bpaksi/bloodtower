import { type ChapterPlan, configureChapters } from "../chapter/chapters.ts";
import type { PackNarration, PlayState } from "../chapter/playState.ts";
import {
  configureQuests,
  configureQuestsFromPack,
  type QuestPackData,
  questGoldFromTuning,
} from "../quest/store.ts";

/**
 * What a loaded story pack gives a real game (F1/03, DEC-949): its quests and scenes, and the
 * chapter plan. `chapters` is null when the base pack has no tuning; quests still load.
 */
export type StoryPlayData = {
  quests: QuestPackData;
  chapters: ChapterPlan | null;
  /** The base tuning, as the pack gave it: the battle's numbers and the event's Fight switch (C4/02). */
  tuning?: unknown;
  narration?: PackNarration;
};

/** At the start of a new play: chapter 1's quests are open and the chapter loop has its plan. */
export const configureStoryPlay = (play: PlayState, data: StoryPlayData | undefined): void => {
  if (!data) return;
  if (data.narration) play.content = { ...play.content, narration: data.narration };
  if (data.tuning !== undefined) {
    play.content = { ...play.content, tuning: data.tuning };
    configureQuests(play, { tuning: { questGold: questGoldFromTuning(data.tuning) } });
  }
  configureQuestsFromPack(play, data.quests, 1);
  if (data.chapters) configureChapters(play, data.chapters);
};
