import { RUINED_KEEP_ROUTE } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { buildBoardGraph } from "../chapter/board.ts";
import { type ChapterPlan, configureChapters } from "../chapter/chapters.ts";
import { initPlayState } from "../chapter/playState.ts";
import { closeDetours } from "../chapter/route.ts";
import { configureDayClock } from "../day/clock.ts";
import { completeQuest } from "../quest/quest.ts";
import { configureQuests } from "../quest/store.ts";
import { configureStoryPlay } from "../session/storyPlay.ts";
import { forceEvent } from "./ledger.ts";
import { DEFAULT_RUINED_KEEP_RUMOURS, settleEvent } from "./resolve.ts";
import { eventTuningFrom } from "./rules.ts";
import { eventForGroup } from "./state.ts";

const makeRumourPlay = (chapterEntered: number[]) => {
  const board = buildBoardGraph({
    kingdoms: [{ id: "N", name: "North", label: "North" }],
    spaces: [
      {
        id: "N-wild",
        name: "North Wild",
        kingdom: "N",
        terrain: "plains",
        adjacent: ["N-citadel"],
      },
      {
        id: "N-citadel",
        name: "North Citadel",
        kingdom: "N",
        terrain: "plains",
        building: "citadel",
        adjacent: ["N-wild"],
      },
    ],
  });
  const play = initPlayState("rumour-seed", {
    board,
    start: {
      mode: "all-same",
      space: "N-wild",
      assignments: [{ hero: "hero-a", kingdom: "N" }],
    },
  });
  play.dayNumber = 2;
  configureDayClock(play, { supply: 10 });
  configureQuests(play, {});
  const plan: ChapterPlan = {
    chapters: [
      {
        id: "the-roads",
        index: 1,
        kingdoms: ["N"],
        quests: [
          { id: "herald", spaceId: "N-wild" },
          { id: "ambush", spaceId: "N-wild" },
        ],
      },
      {
        id: "the-keep",
        index: 2,
        kingdoms: ["N"],
        quests: [
          { id: "barrow", spaceId: "N-wild" },
          { id: "shrine", spaceId: "N-wild" },
        ],
      },
      {
        id: "the-tower",
        index: 3,
        kingdoms: ["N"],
        quests: [
          { id: "lock", spaceId: "N-wild" },
          { id: "last-stand", spaceId: "N-wild" },
        ],
      },
    ],
    seals: [],
    sealBreakMin: 0,
    foeLevel: { chapter1: 1, perChapter: 1 },
    route: RUINED_KEEP_ROUTE,
  };
  const chapters = configureChapters(play, plan, { startChapter: chapterEntered.at(-1) ?? 1 });
  chapters.entered = [...chapterEntered];
  return play;
};

describe("1.0 Ruined Keep detour rumours (#1147, DEC-974)", () => {
  it("points only to open detours (both, one, none after completion or Tower entry) without touching nextPlayRng", () => {
    const play = makeRumourPlay([1, 2, 3]);
    const groupId = play.groups[0]!.id;
    const rngBefore = play.rngSeq;

    // Both detours open -> picks shrine or last-stand.
    forceEvent(play, "people-rumour");
    eventForGroup(play, "seed-rumour", groupId, eventTuningFrom());
    const both = settleEvent(play, eventTuningFrom());
    expect(both.result?.kind).toBe("rumour");
    if (both.result?.kind === "rumour") {
      expect(["shrine", "last-stand"]).toContain(both.result.detourId);
      expect(both.result.line).toBe(DEFAULT_RUINED_KEEP_RUMOURS.detours[both.result.detourId!]);
    }
    expect(play.rngSeq).toBe(rngBefore);

    // Complete shrine -> only last-stand remains open.
    completeQuest(play, groupId, "shrine");
    forceEvent(play, "people-rumour");
    eventForGroup(play, "seed-rumour", groupId, eventTuningFrom());
    const one = settleEvent(play, eventTuningFrom());
    expect(one.result).toEqual({
      kind: "rumour",
      detourId: "last-stand",
      line: DEFAULT_RUINED_KEEP_RUMOURS.detours["last-stand"],
    });

    // First Tower entry closes remaining detour -> fallback line, no expired detour named.
    closeDetours(play);
    forceEvent(play, "people-rumour");
    eventForGroup(play, "seed-rumour", groupId, eventTuningFrom());
    const none = settleEvent(play, eventTuningFrom());
    expect(none.result).toEqual({
      kind: "rumour",
      detourId: null,
      line: DEFAULT_RUINED_KEEP_RUMOURS.fallback,
    });
  });

  it("uses pack-provided rumours forwarded by configureStoryPlay over built-in defaults", () => {
    const play = makeRumourPlay([1, 2]);
    const groupId = play.groups[0]!.id;
    configureStoryPlay(play, {
      quests: { chapters: [] },
      chapters: null,
      rumours: {
        detours: { shrine: "Custom pack shrine rumour." },
        fallback: "Custom pack fallback rumour.",
      },
    });
    forceEvent(play, "people-rumour");
    eventForGroup(play, "seed-rumour", groupId, eventTuningFrom());
    const res = settleEvent(play, eventTuningFrom());
    expect(res.result).toEqual({
      kind: "rumour",
      detourId: "shrine",
      line: "Custom pack shrine rumour.",
    });
  });
});
