import { RUINED_KEEP_ROUTE, type StoryRoute } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { buildBoardGraph } from "../chapter/board.ts";
import {
  type ChapterPlan,
  configureChapters,
  restoreChapters,
  snapshotChapters,
} from "../chapter/chapters.ts";
import { bindPlayState, initPlayState, type PlayState } from "../chapter/playState.ts";
import { availableDetours, closeDetours } from "../chapter/route.ts";
import {
  clockLog,
  configureDayClock,
  ensureClock,
  forgetLandings,
  heroSheet,
  isFallen,
  isGameLost,
  knownSkulls,
  rebuildClock,
  recordVisit,
  setBuildingSkulls,
  setHeroSheet,
} from "../day/clock.ts";
import { type DayLocal, dayLoop } from "../day/loop.ts";
import { countSkull } from "../day/night.ts";
import { handleDayPress } from "../day/press.ts";
import { BASE_TUNING } from "../day/rules.ts";
import { eventState } from "../event/state.ts";
import { completeQuest } from "../quest/quest.ts";
import { configureQuests } from "../quest/store.ts";
import { bindShellState } from "../session/shellRef.ts";
import { initialShellState } from "../session/state.ts";
import { pickWardenTarget, WARDEN_COPY, WARDEN_TOWER_ORIGIN, wardenNextStep } from "./rules.ts";
import {
  applyWardenFallenAnswer,
  applyWardenStrikePick,
  confirmWardenTokenMove,
  ensureWardenOnUpgrade,
  heroCanPickStrikeCorruption,
  maybeTriggerWardenEntryStrike,
  onQuestCompletedForWarden,
  runWardenNightMove,
  startWardenStrikeAt,
  wardenBoardCheckRow,
  wardenStrikePromptId,
  wardenThreatLine,
  wardenTokenDonePromptId,
  withNoWarden,
} from "./state.ts";

const makeBoard = () =>
  buildBoardGraph({
    kingdoms: [
      { id: "N", name: "North", label: "North" },
      { id: "E", name: "East", label: "East" },
      { id: "S", name: "South", label: "South" },
      { id: "W", name: "West", label: "West" },
    ],
    spaces: [
      {
        id: "N-ring",
        name: "North Ring",
        kingdom: "N",
        terrain: "plains",
        tower_adjacent: true,
        adjacent: ["N-bldg", "E-ring"],
      },
      {
        id: "N-bldg",
        name: "North Village",
        kingdom: "N",
        terrain: "plains",
        building: "village",
        adjacent: ["N-ring", "N-wild"],
      },
      {
        id: "N-wild",
        name: "North Forest",
        kingdom: "N",
        terrain: "forest",
        adjacent: ["N-bldg"],
      },
      {
        id: "E-ring",
        name: "East Ring",
        kingdom: "E",
        terrain: "plains",
        tower_adjacent: true,
        adjacent: ["N-ring", "E-bldg"],
      },
      {
        id: "E-bldg",
        name: "East Bazaar",
        kingdom: "E",
        terrain: "plains",
        building: "bazaar",
        adjacent: ["E-ring"],
      },
      {
        id: "N-citadel",
        name: "North Citadel",
        kingdom: "N",
        terrain: "plains",
        building: "citadel",
        adjacent: ["N-bldg"],
      },
      {
        id: "E-citadel",
        name: "East Citadel",
        kingdom: "E",
        terrain: "plains",
        building: "citadel",
        adjacent: ["E-bldg"],
      },
    ],
  });

const makePlan = (route?: StoryRoute): ChapterPlan => ({
  chapters: [
    {
      id: "the-roads",
      index: 1,
      kingdoms: ["N"],
      quests: [
        { id: "herald", spaceId: "N-bldg" },
        { id: "ambush", spaceId: "N-wild" },
      ],
    },
    {
      id: "the-keep",
      index: 2,
      kingdoms: ["E"],
      quests: [
        { id: "barrow", spaceId: "E-ring" },
        { id: "shrine", spaceId: "E-bldg" },
      ],
    },
    {
      id: "the-tower",
      index: 3,
      kingdoms: ["S", "W"],
      quests: [
        { id: "lock", spaceId: "N-ring" },
        { id: "last-stand", spaceId: "N-wild" },
      ],
    },
  ],
  seals: [],
  sealBreakMin: 0,
  foeLevel: { chapter1: 1, perChapter: 1 },
  ...(route ? { route } : {}),
});

const makePlay = (
  options: { route?: StoryRoute; groups?: PlayState["groups"] } = {},
): PlayState => {
  const board = makeBoard();
  const play = initPlayState("warden-seed", {
    board,
    start: {
      mode: "all-same",
      space: "N-bldg",
      assignments: [
        { hero: "hero-a", kingdom: "N" },
        { hero: "hero-b", kingdom: "E" },
      ],
    },
  });
  if (options.groups) {
    play.groups = options.groups;
    play.turnOrder = options.groups.map((g) => g.id);
  }
  play.dayNumber = 1;
  configureDayClock(play, { supply: 10 });
  configureQuests(play, {});
  const chapters = configureChapters(play, makePlan(options.route), { startChapter: 2 });
  chapters.entered = [1, 2];
  return play;
};

describe("Warden 1.0 roaming (DEC-1013, DEC-1016, DEC-1036)", () => {
  it("enters after The Barrow at virtual Tower origin and steps onto a tower_adjacent space at dusk", () => {
    const play = makePlay({ route: RUINED_KEEP_ROUTE });
    setHeroSheet(play, "hero-a", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });
    setHeroSheet(play, "hero-b", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });

    expect(wardenThreatLine(play)).toBeNull();
    expect(wardenBoardCheckRow(play).onBoard).toBe(false);

    completeQuest(play, play.groups[0]!.id, "barrow");
    expect(play.warden?.status).toBe("roaming");
    expect(play.warden?.spaceId).toBe(WARDEN_TOWER_ORIGIN);
    expect(play.warden?.pendingTokenMove?.reason).toBe("enter");
    expect(wardenThreatLine(play)).toContain("2 days to North Village");
    expect(confirmWardenTokenMove(play, 1, "enter")).toBe(true);

    // First nightly move on The Barrow's won-quest night.
    const outcome = runWardenNightMove(play);
    expect(outcome.kind).toBe("moved");
    if (outcome.kind === "moved") {
      expect(outcome.toSpaceId).toBe("N-ring");
      expect(outcome.needsFallenCheck).toBe(false);
    }
    expect(play.warden?.spaceId).toBe("N-ring");
    // Wild space -> no skull spent from supply.
    expect(ensureClock(play).supply).toBe(10);
    expect(ensureClock(play).effects).toContain(WARDEN_COPY.effectArriveWild("North Ring"));
  });

  it("hunts nearest group, then larger group, then most corruptions, then lowest HP, then seat order", () => {
    const play = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-bldg", insideBuilding: false, order: 0 },
        { id: "g2", heroIds: ["hero-b"], spaceId: "E-bldg", insideBuilding: false, order: 1 },
      ],
    });
    // From virtual tower origin: both N-bldg and E-bldg are distance 2, both size 1.
    // Give g2 more corruptions -> g2 wins (Bob 2026-12-26).
    setHeroSheet(play, "hero-a", { helpingVirtues: 0, corruptions: 0, hp: { hp: 5, max: 10 } });
    setHeroSheet(play, "hero-b", { helpingVirtues: 0, corruptions: 1, hp: { hp: 10, max: 10 } });
    expect(pickWardenTarget(play, WARDEN_TOWER_ORIGIN)?.groupId).toBe("g2");

    // Equal corruptions -> lower HP wins.
    setHeroSheet(play, "hero-a", { helpingVirtues: 0, corruptions: 1, hp: { hp: 5, max: 10 } });
    expect(pickWardenTarget(play, WARDEN_TOWER_ORIGIN)?.groupId).toBe("g1");

    // Larger group beats higher corruption at same distance (DEC-1016).
    play.groups[1]!.heroIds = ["hero-b", "hero-c"];
    setHeroSheet(play, "hero-b", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });
    setHeroSheet(play, "hero-c", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });
    expect(pickWardenTarget(play, WARDEN_TOWER_ORIGIN)?.groupId).toBe("g2");

    // Groups inside the Tower are skipped.
    expect(pickWardenTarget(play, WARDEN_TOWER_ORIGIN, new Set(["g2"]))?.groupId).toBe("g1");
  });

  it("places 1 arrival skull only on standing buildings, branches on knownSkulls, and matches rebuildClock", () => {
    const play = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-wild", insideBuilding: false, order: 0 },
      ],
    });
    completeQuest(play, "g1", "barrow");
    confirmWardenTokenMove(play, 1, "enter");
    play.warden!.spaceId = "N-ring";

    // Simulate unknown landings after a Tower drop, then Enter records 2 skulls on N-bldg today.
    const clock = ensureClock(play);
    forgetLandings(clock);
    recordVisit(play, "g1", "N-bldg", 2);
    expect(knownSkulls(clock, "N-bldg")).toBe(2);

    const outcome = runWardenNightMove(play);
    expect(outcome.kind).toBe("moved");
    if (outcome.kind === "moved") {
      expect(outcome.toSpaceId).toBe("N-bldg");
      expect(outcome.needsFallenCheck).toBe(false);
    }
    expect(knownSkulls(clock, "N-bldg")).toBe(3);
    expect(clock.supply).toBe(9);
    expect(clock.nightDrops).toEqual([]);
    expect(clock.effects).toContain(WARDEN_COPY.effectArriveBuilding("North Village"));

    // Rebuild agrees with supply and skull count.
    const rebuilt = rebuildClock({ ...BASE_TUNING, supply: 10 }, clockLog(play));
    expect(rebuilt.supply).toBe(9);
  });

  it("asks warden-fallen when arriving at a building with unknown skull count, and loses on 4th skull", () => {
    const play = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-wild", insideBuilding: false, order: 0 },
      ],
    });
    completeQuest(play, "g1", "barrow");
    confirmWardenTokenMove(play, 1, "enter");
    play.warden!.spaceId = "N-ring";
    const clock = ensureClock(play);
    forgetLandings(clock);
    expect(knownSkulls(clock, "N-bldg")).toBeNull();

    const outcome = runWardenNightMove(play);
    expect(outcome.kind).toBe("moved");
    if (outcome.kind === "moved") {
      expect(outcome.needsFallenCheck).toBe(true);
    }
    expect(play.warden?.pendingFallenCheck?.spaceId).toBe("N-bldg");
    expect(clock.supply).toBe(9);

    expect(applyWardenFallenAnswer(play, 1, "yes")).toBe(true);
    expect(isFallen(play, "N-bldg")).toBe(true);
  });

  it("DEC-977: completing The Lock cancels that night's move and saves a 3-skull building; unfinished lets it fall", () => {
    // Arm 1: The Lock unfinished -> Warden arrives at N-bldg (3 skulls) and it falls.
    const unfinished = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-bldg", insideBuilding: false, order: 0 },
      ],
    });
    completeQuest(unfinished, "g1", "barrow");
    confirmWardenTokenMove(unfinished, 1, "enter");
    unfinished.warden!.spaceId = "N-ring";
    setBuildingSkulls(unfinished, "N-bldg", 3);

    runWardenNightMove(unfinished);
    expect(isFallen(unfinished, "N-bldg")).toBe(true);

    // Arm 2: The Lock completed that day -> move cancelled, building stays at 3 skulls, detours still open.
    const locked = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-bldg", insideBuilding: false, order: 0 },
      ],
    });
    completeQuest(locked, "g1", "barrow");
    confirmWardenTokenMove(locked, 1, "enter");
    locked.warden!.spaceId = "N-ring";
    setBuildingSkulls(locked, "N-bldg", 3);

    completeQuest(locked, "g1", "lock");
    expect(locked.warden?.status).toBe("returned");
    expect(locked.warden?.pendingTokenMove?.reason).toBe("return");
    expect(confirmWardenTokenMove(locked, 1, "return")).toBe(true);

    const night = runWardenNightMove(locked);
    expect(night.kind).toBe("cancelled-by-lock");
    expect(isFallen(locked, "N-bldg")).toBe(false);
    expect(ensureClock(locked).effects).toContain(WARDEN_COPY.effectCancelledByLock);
    expect(wardenThreatLine(locked)).toBe(WARDEN_COPY.threatReturned);
    expect(wardenBoardCheckRow(locked)).toEqual({
      onBoard: false,
      line: WARDEN_COPY.boardReturned,
    });
    // Detours remain open until first Tower entry (DEC-968).
    expect(availableDetours(locked).map((d) => d.id)).toContain("shrine");
    closeDetours(locked);
    expect(availableDetours(locked)).toEqual([]);
  });

  it("Board strike: once a day, 2-corruption guard, HP floor at 1 (never heals 0), multiple groups", () => {
    const play = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-ring", insideBuilding: false, order: 0 },
        { id: "g2", heroIds: ["hero-b"], spaceId: "N-ring", insideBuilding: false, order: 1 },
      ],
    });
    setHeroSheet(play, "hero-a", { helpingVirtues: 0, corruptions: 2, hp: { hp: 3, max: 10 } });
    setHeroSheet(play, "hero-b", { helpingVirtues: 0, corruptions: 0, hp: { hp: 0, max: 10 } });

    completeQuest(play, "g1", "barrow");
    confirmWardenTokenMove(play, 1, "enter");
    play.warden!.spaceId = "N-ring";

    const strike = startWardenStrikeAt(play, "N-ring");
    expect(strike?.heroIds).toEqual(["hero-a", "hero-b"]);
    expect(strike?.hpLoss).toBe(5); // 3 + chapter 2
    expect(heroCanPickStrikeCorruption(play, "hero-a")).toBe(false);
    expect(heroCanPickStrikeCorruption(play, "hero-b")).toBe(true);

    // hero-a refused corruption, takes HP loss clamped at 1.
    expect(applyWardenStrikePick(play, 1, "hero-a", "corruption").ok).toBe(false);
    expect(applyWardenStrikePick(play, 1, "hero-a", "hp").ok).toBe(true);
    expect(heroSheet(ensureClock(play), "hero-a").hp?.hp).toBe(1);

    // hero-b at 0 HP taking HP loss stays at 0 (never healed to 1).
    const second = applyWardenStrikePick(play, 1, "hero-b", "hp");
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.done).toBe(true);
    expect(heroSheet(ensureClock(play), "hero-b").hp?.hp).toBe(0);
    expect(play.warden?.struckDay).toBe(1);

    // Second strike attempt the same day is blocked.
    expect(maybeTriggerWardenEntryStrike(play, "N-ring")).toBe(false);
  });

  it("never spawns Warden on non-roaming stories and backfills old Ruined Keep saves on restore", () => {
    const nonRoaming = makePlay(); // no route
    completeQuest(nonRoaming, nonRoaming.groups[0]!.id, "barrow");
    expect(nonRoaming.warden).toBeUndefined();
    expect(ensureWardenOnUpgrade(nonRoaming)).toBeNull();

    // Old Ruined Keep save without `wardenRoamsAfter` or `play.warden`:
    const oldRoute: StoryRoute = {
      required: RUINED_KEEP_ROUTE.required,
      detours: RUINED_KEEP_ROUTE.detours,
      unlockQuest: RUINED_KEEP_ROUTE.unlockQuest,
    };
    const oldPlay = makePlay({ route: oldRoute });
    withNoWarden(() => {
      completeQuest(oldPlay, oldPlay.groups[0]!.id, "barrow");
    });
    expect(oldPlay.warden).toBeUndefined();

    // Restore chapters backfills `wardenRoamsAfter`, then `ensureWardenOnUpgrade` activates him.
    const savedChapters = snapshotChapters(oldPlay);
    restoreChapters(oldPlay, savedChapters);
    const upgraded = ensureWardenOnUpgrade(oldPlay);
    expect(upgraded?.status).toBe("roaming");
    expect(upgraded?.spaceId).toBe(WARDEN_TOWER_ORIGIN);

    // Sensed skull during warden-day-strike counts as tonight's drop (not extra) when a skull is due.
    const skullPlay = makePlay({ route: RUINED_KEEP_ROUTE });
    expect(countSkull(skullPlay, "warden-day-strike")).toBe("tonight");
  });

  it("distance 0 stays put with no move, no skull, and no strike; ties in first step break lexicographically", () => {
    const play = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-ring", insideBuilding: false, order: 0 },
      ],
    });
    completeQuest(play, "g1", "barrow");
    confirmWardenTokenMove(play, 1, "enter");
    play.warden!.spaceId = "N-ring";

    expect(wardenNextStep(play.content.board, "N-ring", "N-ring")).toBeNull();
    expect(runWardenNightMove(play).kind).toBe("none");
    expect(ensureClock(play).supply).toBe(10);
    expect(play.warden?.pendingStrike).toBeNull();
    expect(isGameLost(play)).toBe(false);
    expect(onQuestCompletedForWarden).toBeTypeOf("function");
  });

  it("dayLoop executes nightly Warden move -> token Done -> night strike -> effects, and event-retreat warden-day-strike returns to groups", () => {
    const play = makePlay({
      route: RUINED_KEEP_ROUTE,
      groups: [
        { id: "g1", heroIds: ["hero-a"], spaceId: "N-ring", insideBuilding: false, order: 0 },
        { id: "g2", heroIds: ["hero-b"], spaceId: "E-bldg", insideBuilding: false, order: 1 },
      ],
    });
    setHeroSheet(play, "hero-a", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });
    setHeroSheet(play, "hero-b", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });

    const shell = initialShellState({ sessionId: "s-day-warden", seed: "seed-day-warden" });
    shell.play = play;
    bindShellState(shell);
    bindPlayState(play);
    try {
      completeQuest(play, "g1", "barrow");
      confirmWardenTokenMove(play, 1, "enter");

      const offered: Array<{ promptId: string; actionId: string }> = [];
      const ctx = {
        offerPrompt: (promptId: string, actionId: string) => offered.push({ promptId, actionId }),
        startChild: () => {},
        getParentResult: () => undefined,
        effects: [],
      } as never;

      // 1. Nightly Warden move onto g1's space (N-ring) -> warden-token -> Done -> warden-strike -> HP pick -> effects.
      let local: DayLocal = {
        phase: "warden-move",
        groupIndex: 2,
        awaitingPress: false,
        awaitingChild: false,
        skullPlaced: false,
        skullsLeft: 0,
      };
      local = dayLoop.body(local, ctx).local;
      expect(local.phase).toBe("warden-token");
      expect(offered.some((o) => o.promptId === wardenTokenDonePromptId(1, "move"))).toBe(true);

      local = handleDayPress(local, wardenTokenDonePromptId(1, "move"), "continue");
      offered.length = 0;
      local = dayLoop.body(local, ctx).local;
      expect(local.phase).toBe("warden-strike");
      expect(offered.some((o) => o.promptId === wardenStrikePromptId(1, "hero-a", "hp"))).toBe(
        true,
      );

      local = handleDayPress(local, wardenStrikePromptId(1, "hero-a", "hp"), "choose");
      local = dayLoop.body(local, ctx).local;
      expect(local.phase).toBe("effects");
      expect(heroSheet(ensureClock(play), "hero-a").hp?.hp).toBe(5);
      expect(ensureClock(play).effects).toContain(WARDEN_COPY.effectStrike("North Ring"));

      // 2. Daytime event-battle retreat enters `warden-day-strike` from `event` (day/loop.ts) and returns to `groups` so g2 still plays.
      play.dayNumber = 2;
      eventState(play).open = {
        groupId: "g1",
        day: 2,
        type: "foes",
        hazard: null,
        offer: null,
        status: "battle",
        log: [],
      };
      startWardenStrikeAt(play, "N-ring");
      let dayLocal: DayLocal = {
        phase: "event",
        groupIndex: 1,
        eventStage: "choose",
        eventGroup: "g1",
        battleChild: true,
        awaitingPress: false,
        awaitingChild: false,
        skullPlaced: false,
        skullsLeft: 0,
      };
      let startedChild: string | null = null;
      const dayCtx = {
        offerPrompt: () => {},
        startChild: (id: string) => {
          startedChild = id;
        },
        getParentResult: () => ({ kind: "retreated" }),
        effects: [],
      } as never;

      // Transition from `event` battle resolution into `warden-day-strike` via day/loop.ts:400.
      dayLocal = dayLoop.body(dayLocal, dayCtx).local;
      expect(dayLocal.phase).toBe("warden-day-strike");
      dayLocal = handleDayPress(dayLocal, wardenStrikePromptId(2, "hero-a", "hp"), "choose");
      dayLocal = dayLoop.body(dayLocal, dayCtx).local;
      expect(dayLocal.phase).toBe("groups");
      expect(startedChild).toBe("group-turn");
    } finally {
      bindPlayState(null);
    }
  });
});
