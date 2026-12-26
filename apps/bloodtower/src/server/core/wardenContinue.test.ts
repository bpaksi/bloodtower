import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUINED_KEEP_ROUTE, type StoryRoute } from "@dark-tower/pack-core";
import { afterEach, describe, expect, it } from "vitest";
import { buildBoardGraph } from "../../engine/loops/chapter/board.ts";
import { type ChapterPlan, configureChapters } from "../../engine/loops/chapter/chapters.ts";
import { bindPlayState, initPlayState } from "../../engine/loops/chapter/playState.ts";
import {
  configureDayClock,
  ensureClock,
  heroSheet,
  setHeroSheet,
} from "../../engine/loops/day/clock.ts";
import { completeQuest } from "../../engine/loops/quest/quest.ts";
import { configureQuests } from "../../engine/loops/quest/store.ts";
import { initialShellState, SHELL_ENGINE_VERSION } from "../../engine/loops/session/state.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { WARDEN_TOWER_ORIGIN } from "../../engine/loops/warden/rules.ts";
import {
  applyWardenStrikePick,
  confirmWardenTokenMove,
  startWardenStrikeAt,
  wardenStrikePromptId,
  withNoWarden,
} from "../../engine/loops/warden/state.ts";
import { openDatabase } from "../db/client.ts";
import { createEventStore } from "../events/store.ts";
import { serializeShellState } from "./serialize.ts";
import { continueShellFromCheckpoint } from "./shellContinue.ts";

const dirs: string[] = [];
const closers: Array<() => void> = [];

afterEach(() => {
  bindPlayState(null);
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const makeBoard = () =>
  buildBoardGraph({
    kingdoms: [
      { id: "N", name: "North", label: "North" },
      { id: "E", name: "East", label: "East" },
    ],
    spaces: [
      {
        id: "N-ring",
        name: "North Ring",
        kingdom: "N",
        terrain: "plains",
        tower_adjacent: true,
        adjacent: ["N-citadel"],
      },
      {
        id: "N-citadel",
        name: "North Citadel",
        kingdom: "N",
        terrain: "plains",
        building: "citadel",
        adjacent: ["N-ring"],
      },
      {
        id: "E-citadel",
        name: "East Citadel",
        kingdom: "E",
        terrain: "plains",
        building: "citadel",
        adjacent: ["N-ring"],
      },
    ],
  });

const makePlan = (route: StoryRoute): ChapterPlan => ({
  chapters: [
    {
      id: "the-roads",
      index: 1,
      kingdoms: ["N"],
      quests: [
        { id: "herald", spaceId: "N-citadel" },
        { id: "ambush", spaceId: "N-ring" },
      ],
    },
    {
      id: "the-keep",
      index: 2,
      kingdoms: ["E"],
      quests: [
        { id: "barrow", spaceId: "N-ring" },
        { id: "shrine", spaceId: "E-citadel" },
      ],
    },
    {
      id: "the-tower",
      index: 3,
      kingdoms: ["N"],
      quests: [
        { id: "lock", spaceId: "N-ring" },
        { id: "last-stand", spaceId: "N-citadel" },
      ],
    },
  ],
  seals: [],
  sealBreakMin: 0,
  foeLevel: { chapter1: 1, perChapter: 1 },
  route,
});

const makeStore = () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-warden-continue-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  return createEventStore(opened.db);
};

describe("Warden Continue and old-save upgrade (#1161, #1164)", () => {
  it("Continue mid-strike preserves remaining pending hero picks and completes the strike", () => {
    const store = makeStore();
    const state = initialShellState({ sessionId: "s-mid", seed: "seed-mid" });
    state.screen = "play";
    state.stage = "playing";
    state.activeGameId = "g-mid";
    const play = initPlayState("seed-mid", {
      board: makeBoard(),
      start: {
        mode: "all-same",
        space: "N-ring",
        assignments: [
          { hero: "hero-a", kingdom: "N" },
          { hero: "hero-b", kingdom: "E" },
        ],
      },
    });
    play.dayNumber = 2;
    configureDayClock(play, { supply: 10 });
    configureQuests(play, {});
    configureChapters(play, makePlan(RUINED_KEEP_ROUTE), { startChapter: 2 });
    setHeroSheet(play, "hero-a", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });
    setHeroSheet(play, "hero-b", { helpingVirtues: 0, corruptions: 0, hp: { hp: 10, max: 10 } });
    completeQuest(play, play.groups[0]!.id, "barrow");
    confirmWardenTokenMove(play, 2, "enter");
    play.warden!.spaceId = "N-ring";
    startWardenStrikeAt(play, "N-ring");
    // Hero A picks HP loss; Hero B is still pending at checkpoint time.
    expect(applyWardenStrikePick(play, 2, "hero-a", "hp").ok).toBe(true);
    state.play = play;

    store.writeCheckpoint({
      gameId: "g-mid",
      seed: "seed-mid",
      afterEventSeq: 0,
      day: 2,
      packVersion: "0.0.1",
      engineVersion: SHELL_ENGINE_VERSION,
      stateJson: JSON.stringify(serializeShellState(state)),
      atMonoMs: 100,
      atWall: "2026-12-26T12:00:00.000Z",
    });

    const resumed = continueShellFromCheckpoint(store, {
      gameId: "g-mid",
      packVersion: "0.0.1",
      engineVersion: SHELL_ENGINE_VERSION,
      meta: {
        seed: "seed-mid",
        packVersion: "0.0.1",
        engineVersion: SHELL_ENGINE_VERSION,
      },
      atMonoMs: 1000,
      atWall: "2026-12-26T12:01:00.000Z",
    });

    const resumedPlay = resumed.state.play!;
    expect(resumedPlay.warden?.pendingStrike?.pendingHeroIds).toEqual(["hero-b"]);
    expect(resumedPlay.warden?.pendingStrike?.choices).toEqual({ "hero-a": "hp" });
    expect(heroSheet(ensureClock(resumedPlay), "hero-a").hp?.hp).toBe(5);
    expect(wardenStrikePromptId(2, "hero-b", "hp")).toBe("warden-strike--2--hero-b--hp");

    // After host restart + Continue (no `stage` beat replayed), projected board view still carries `packId` for `por.warden`.
    const view = projectShellView(resumed.state);
    expect(view.table?.wardenStrike?.packId).toBe(resumed.state.boundStoryId);

    const done = applyWardenStrikePick(resumedPlay, 2, "hero-b", "hp");
    expect(done.ok).toBe(true);
    if (done.ok) expect(done.done).toBe(true);
    expect(resumedPlay.warden?.pendingStrike).toBeNull();
    expect(resumedPlay.warden?.struckDay).toBe(2);
  });

  it("upgrades 0.0.0-skull-drops saves on 0-event live Continue (before Barrow, after Barrow, after Lock) and survives a second Continue", () => {
    const oldRoute: StoryRoute = {
      required: RUINED_KEEP_ROUTE.required,
      detours: RUINED_KEEP_ROUTE.detours,
      unlockQuest: RUINED_KEEP_ROUTE.unlockQuest,
    };

    const runOldSave = (completed: string[]) => {
      const store = makeStore();
      const state = initialShellState({ sessionId: "s-old", seed: "seed-old" });
      state.screen = "play";
      state.stage = "playing";
      state.activeGameId = "g-old";
      const play = initPlayState("seed-old", {
        board: makeBoard(),
        start: {
          mode: "all-same",
          space: "N-ring",
          assignments: [{ hero: "hero-a", kingdom: "N" }],
        },
      });
      play.dayNumber = 1;
      configureDayClock(play, { supply: 10 });
      configureQuests(play, {});
      configureChapters(play, makePlan(oldRoute), { startChapter: 2 });
      withNoWarden(() => {
        for (const q of completed) completeQuest(play, play.groups[0]!.id, q);
      });
      expect(play.warden).toBeUndefined();
      state.play = play;

      const serialized = serializeShellState(state);
      (serialized as { version: string }).version = "0.0.0-skull-drops";
      store.writeCheckpoint({
        gameId: "g-old",
        seed: "seed-old",
        afterEventSeq: 0,
        day: 1,
        packVersion: "0.0.1",
        engineVersion: "0.0.0-skull-drops",
        stateJson: JSON.stringify(serialized),
        atMonoMs: 100,
        atWall: "2026-12-26T12:00:00.000Z",
      });

      const input = {
        gameId: "g-old",
        packVersion: "0.0.1",
        engineVersion: SHELL_ENGINE_VERSION,
        meta: {
          seed: "seed-old",
          packVersion: "0.0.1",
          engineVersion: "0.0.0-skull-drops",
        },
        atMonoMs: 1000,
        atWall: "2026-12-26T12:01:00.000Z",
      };

      // First Continue (0 trailing events).
      const first = continueShellFromCheckpoint(store, input);
      // Second Continue (replays from the same old checkpoint).
      const second = continueShellFromCheckpoint(store, { ...input, atMonoMs: 2000 });
      return { first: first.state.play!.warden, second: second.state.play!.warden };
    };

    const beforeBarrow = runOldSave([]);
    expect(beforeBarrow.first?.status).toBe("unborn");
    expect(beforeBarrow.second?.status).toBe("unborn");

    const afterBarrow = runOldSave(["barrow"]);
    expect(afterBarrow.first?.status).toBe("roaming");
    expect(afterBarrow.first?.spaceId).toBe(WARDEN_TOWER_ORIGIN);
    expect(afterBarrow.second?.status).toBe("roaming");
    expect(afterBarrow.second?.spaceId).toBe(WARDEN_TOWER_ORIGIN);

    const afterLock = runOldSave(["barrow", "lock"]);
    expect(afterLock.first?.status).toBe("returned");
    expect(afterLock.second?.status).toBe("returned");
  });
});
