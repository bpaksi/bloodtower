import { untimedRoute } from "@dark-tower/pack-core";
import type { StoryOpening } from "../../../protocols/opening.ts";
import { type ChapterPlan, configureChapters } from "../chapter/chapters.ts";
import type {
  FirstMove,
  PackNarration,
  PlayRumours,
  PlayState,
  StoryStart,
} from "../chapter/playState.ts";
import { BASE_TUNING } from "../day/rules.ts";
import {
  configureQuests,
  configureQuestsFromPack,
  type QuestPackData,
  questGoldFromTuning,
} from "../quest/store.ts";
import { placeQuests, type RandomPlacement } from "./placement.ts";
import type { ShellState } from "./state.ts";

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
  /** Quests the pack places at random (pack-v3): drawn from the game seed when play begins. */
  placements?: RandomPlacement[];
  /** Quest id → the character the pack names as that quest's boss (pack-v3). */
  bosses?: Record<string, string>;
  /** Where the pack's heroes start (DEC-112, DEC-1009). Absent: the table's own start. */
  start?: StoryStart;
  /** The pack's first-move line (DEC-963), and its TV wording for one hero. */
  firstMove?: FirstMove & { solo?: string };
  /** Optional detour rumour lines from the story pack (#1147, DEC-974). */
  rumours?: PlayRumours;
  /** What plays before the first move (DEC-1038). Absent: the stair. */
  opening?: StoryOpening;
};

/** Where a story started, its first-move line, its opening and the rest, kept as it was started. */
export type StartedPlay = {
  start: StoryStart;
  firstMove: (FirstMove & { solo?: string }) | null;
  /** Absent in a save from before it was kept: that save was left inside the stair. */
  opening?: StoryOpening;
  /**
   * The whole story, until the opening ends and the game is built from it (#1386), so a pack changed
   * in between cannot give it half a timer. Null: it had none. Absent once the game is built, and in
   * a save from before it was kept.
   */
  story?: StoryPlayData | null;
};

/** Kept as the story starts, so a pack changed during the opening does not move the heroes. */
export const startedPlayFor = (
  story: StoryPlayData | undefined,
  fallback: StoryStart,
): StartedPlay => ({
  start: story?.start ?? fallback,
  firstMove: story?.firstMove ?? null,
  opening: story?.opening ?? "stair",
  story: story ? structuredClone(story) : null,
});

/**
 * The story to build the game from: the one it started with. A save that kept none, or whose story
 * had no numbers to play on, takes the pack as it is now, without the side jobs' timers and costs,
 * which that game never had.
 */
export const storyToBuild = (
  started: StartedPlay | null | undefined,
  live: StoryPlayData | undefined,
): StoryPlayData | undefined => {
  const kept = started?.story;
  const gained = kept?.tuning === undefined && live?.tuning !== undefined;
  if (kept !== undefined && !gained) return kept ?? undefined;
  const route = live?.chapters?.route;
  return live?.chapters && route
    ? { ...live, chapters: { ...live.chapters, route: untimedRoute(route) } }
    : live;
};

/**
 * Puts each randomly placed quest on its drawn space: a chapter quest with that id and no space of
 * its own gets it, as a marker and in the chapter plan. A quest no chapter lists is only placed.
 */
const withPlacements = (
  data: StoryPlayData,
  placed: Record<string, string>,
): Pick<StoryPlayData, "quests" | "chapters"> => {
  const at = (id: string) => (Object.hasOwn(placed, id) ? placed[id] : undefined);
  return {
    quests: {
      ...data.quests,
      chapters: data.quests.chapters.map((chapter) => ({
        ...chapter,
        quests: chapter.quests.map((quest) => {
          const space = quest.place ? undefined : at(quest.id);
          return space ? { ...quest, place: { space } } : quest;
        }),
      })),
    },
    chapters: data.chapters
      ? {
          ...data.chapters,
          chapters: data.chapters.chapters.map((chapter) => {
            const listed = new Set(chapter.quests.map((quest) => quest.id));
            const packChapter = data.quests.chapters.find((row) => row.index === chapter.index);
            const added = (packChapter?.quests ?? []).flatMap((quest) => {
              const space = quest.place || listed.has(quest.id) ? undefined : at(quest.id);
              return space ? [{ id: quest.id, spaceId: space }] : [];
            });
            return added.length > 0
              ? { ...chapter, quests: [...chapter.quests, ...added] }
              : chapter;
          }),
        }
      : null,
  };
};

/** What the game's story plays before its first move, as its pack has it now. */
export const storyOpeningNow = (state: ShellState): StoryOpening => {
  const id = state.chosenStoryId ?? state.boundStoryId;
  return state.stories.find((story) => story.card.id === id)?.play?.opening ?? "stair";
};

/**
 * The opening this game plays: the one kept as it started. A save from before it was kept was left
 * inside the stair. A story that has since replaced the stair plays no opening for that save, so no
 * new words are read over heroes who started somewhere else.
 */
export const openingOf = (state: ShellState): StoryOpening =>
  state.startedPlay?.opening ?? (storyOpeningNow(state) === "stair" ? "stair" : "none");

type StartTuning = { gold?: unknown; skulls?: Record<string, unknown> };

/** What a story starts on (#1219): its pack's tuning or, for a pack with none, only the supply. */
export const startTuningFor = (story: StoryPlayData | undefined): unknown =>
  story?.tuning ?? { skulls: { supply: BASE_TUNING.supply } };

/**
 * The story to play when its opening ends, on the tuning it started on, though the pack may have
 * changed since. A story that started with only a supply keeps that and takes the pack's other
 * numbers, if it has them now: a battle cannot be played without them.
 */
export const storyAsStarted = (
  story: StoryPlayData | undefined,
  startTuning: unknown,
): { tuning: unknown; story: StoryPlayData | undefined } => {
  const start = startTuning as StartTuning | null;
  const live = story?.tuning as StartTuning | undefined;
  if (start === null || (start.gold === undefined && live === undefined)) {
    return { tuning: start ?? live, story };
  }
  const tuning =
    start.gold === undefined
      ? { ...live, skulls: { ...live?.skulls, ...start.skulls } }
      : startTuning;
  return { tuning, story: story && { ...story, tuning } };
};

/**
 * At the start of a new play: chapter 1's quests are open and the chapter loop has its plan.
 * `seed` is the game seed; random placements are drawn from it (ADR 0005).
 */
export const configureStoryPlay = (
  play: PlayState,
  data: StoryPlayData | undefined,
  seed = "",
): void => {
  if (!data) return;
  if (data.narration) play.content = { ...play.content, narration: data.narration };
  if (data.rumours) play.content = { ...play.content, rumours: data.rumours };
  if (data.tuning !== undefined) {
    play.content = { ...play.content, tuning: data.tuning };
    configureQuests(play, { tuning: { questGold: questGoldFromTuning(data.tuning) } });
  }
  let resolved: Pick<StoryPlayData, "quests" | "chapters"> = data;
  if (data.placements && data.placements.length > 0) {
    // Fixed quest spaces are never drawn for a random one.
    const fixed = new Set(
      data.quests.chapters.flatMap((chapter) =>
        chapter.quests.flatMap((quest) => (quest.place ? [quest.place.space] : [])),
      ),
    );
    const { placed, unplaced } = placeQuests(play.content.board, data.placements, seed, fixed);
    play.placed = placed;
    if (unplaced.length > 0) play.unplaced = unplaced;
    resolved = withPlacements(data, placed);
  }
  if (data.bosses && Object.keys(data.bosses).length > 0) play.bosses = { ...data.bosses };
  configureQuestsFromPack(play, resolved.quests, 1);
  if (resolved.chapters) configureChapters(play, resolved.chapters);
};
