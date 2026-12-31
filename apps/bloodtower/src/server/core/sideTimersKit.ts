// TEST ONLY: #1386's side jobs on a live host, with the timed test story and every press a real one.
import { expect } from "vitest";
import { ensureChapters } from "../../engine/loops/chapter/chapters.ts";
import { TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { type DayClock, ensureClock } from "../../engine/loops/day/clock.ts";
import type { GroupTurnLocal } from "../../engine/loops/group-turn/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { SHELL_ENGINE_VERSION, type ShellState } from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore } from "../../engine/loops/session/stepShell.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import type { StoredCheckpoint } from "../events/store.ts";
import type { loadStoryCatalog } from "./loadStories.ts";
import type { CoreSession } from "./session.ts";
import { shellCheckpointFromState } from "./shellCheckpoint.ts";
import {
  boardOf,
  continued,
  dayPhaseOf,
  enter,
  goOn,
  type PieceChecks,
  playOf,
  type Seat,
  sit,
  startDayOne,
  table,
  toOpening,
} from "./tableKit.ts";

export const EGANS_END = "N-egans-end";
export const TOMBSTONES = "E-greater-tombstones";
export type Catalog = ReturnType<typeof loadStoryCatalog>;

export const clockOf = (state: ShellState): DayClock => ensureClock(playOf(state));

export type Setup = {
  tower?: boolean;
  /** Days left on each open side job. A job that is not named is done. */
  days?: Partial<Record<"grain-cache" | "shrine" | "last-stand", number>>;
  /** Skulls in the reserve. */
  reserve?: number;
  /** The counts the app has, or null when the Board alone knows. */
  known?: Record<string, number> | null;
  /** The schedule asks for no skull tonight, nor any second night after. Else it asks for 1. */
  quiet?: boolean;
  /** A quest was won today, so tonight asks for no skull. */
  questWon?: boolean;
  /** Beside the Tower, which is open. */
  atTower?: boolean;
};

/** Everything the timers and what they cost can change. A replay has to end on the same. */
export const settled = (state: ShellState) => {
  const { supply, skulls, landingsUnknown, night, nightsCounted, outcome } = clockOf(state);
  const store = ensureChapters(playOf(state));
  const { serial: _serial, last: _last, ...counts } = night;
  return structuredClone({
    day: playOf(state).dayNumber,
    supply,
    skulls,
    landingsUnknown: landingsUnknown === true,
    night: counts,
    nightsCounted,
    outcome,
    days: store.sideJobDays,
    closed: store.detoursClosed,
    tasks: store.pieceTasks,
    tally: state.tally.skulls,
  });
};

/** `options` lets the caller turn on the live test seed, which only a test may name (C3/20). */
export const jobsTable = (installed: Catalog, options: Parameters<typeof table>[0] = {}) => {
  let catalog = installed;
  const host: NonNullable<Parameters<typeof table>[0]> = {
    ...options,
    seed: `timers${TEST_SEAT_TOGETHER}~test-event:none`,
  };
  const t = table(host);
  const boot = () => {
    if (!catalog.defaultPlay) throw new Error("no story to play");
    host.playContent = catalog.defaultPlay;
    return t.boot(catalog.stories);
  };
  let session!: CoreSession;
  let seat!: Seat;
  let saved!: StoredCheckpoint;
  const state = () => session.state();
  const offers = () =>
    state()
      .offered.filter((row) => row.open && !row.promptId.startsWith("menu-"))
      .map((row) => row.promptId);
  const find = (part: string) => {
    const row = state().offered.find((found) => found.open && found.promptId.includes(part));
    if (!row) throw new Error(`No ${part}: ${offers()} (${dayPhaseOf(session)})`);
    return row;
  };
  const has = (part: string) => offers().some((id) => id.includes(part));
  const c = {
    t,
    get session() {
      return session;
    },
    get seat() {
      return seat;
    },
    state,
    offers,
    find,
    has,
    play: () => playOf(state()),
    clock: () => clockOf(state()),
    night: () => clockOf(state()).night,
    store: () => ensureChapters(playOf(state())),
    phase: () => dayPhaseOf(session),
    top: () => state().loops.stack.at(-1)?.loopId,
    table: () => boardOf(session).table,
    task: () => boardOf(session).table?.pieceTask?.lines,
    cue: () => boardOf(session).table?.skullCue?.state ?? null,
    skulls: () => state().tally.skulls ?? 0,
    async press(part: string, by: Seat = seat) {
      const row = find(part);
      await by.act(row.promptId, row.actionId);
    },
    drop: (skulls = 1) => t.dropSkull(session, skulls),
    /** The test changed the game by hand: the presses are offered again, and replays start here. */
    saveHere() {
      refreshOffersAfterRestore(state());
      const gameId = state().activeGameId ?? "";
      saved = t.store.writeCheckpoint({
        gameId,
        day: c.play().dayNumber,
        afterEventSeq: t.store.nextSeq(gameId) - 1,
        stateJson: JSON.stringify(shellCheckpointFromState(state())),
        atMonoMs: 0,
        atWall: "2026-12-22T00:00:00.000Z",
        seed: state().seed,
        packVersion: "0.1.0",
        engineVersion: SHELL_ENGINE_VERSION,
      });
    },
    async start(tower = false) {
      session = await boot();
      seat = await startDayOne(session, tower);
      await c.waits();
      return c;
    },
    /** The story has started, and its opening still plays. */
    async toOpening() {
      session = await boot();
      seat = await sit(session);
      await enter(seat, false);
      await toOpening(session, seat);
      return c;
    },
    async skipOpening() {
      await seat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
      await c.waits();
    },
    /** Another version of the pack is installed. The next host loads it. */
    install(next: Catalog) {
      catalog = next;
    },
    /** Plays to the first turn of a chapter, whatever its close asks on the way. */
    async toChapter(chapter: number) {
      for (let guard = 0; guard < 60; guard += 1) {
        if (c.store().current === chapter && c.phase() === "groups") return;
        if (await c.tick()) continue;
        const next = ["table-done--", "skull-sim-day-", "end-turn--"].find(has);
        if (!next) throw new Error(`Stuck before chapter ${chapter}: ${offers()}`);
        await c.press(next);
      }
      throw new Error(`Chapter ${chapter} never came.`);
    },
    /** Chapter 3, on the party's turn, with these side jobs open. */
    async arrive(setup: Setup = {}) {
      const { tower = false, days = {}, reserve, known = null, quiet = false } = setup;
      await c.start(tower);
      const play = c.play();
      const store = c.store();
      const quests = ensureQuests(play);
      store.current = 3;
      store.stage = "days";
      store.entered = [1, 2, 3];
      const chapter = state().loops.stack.find((frame) => frame.loopId === "chapter");
      if (chapter) chapter.local = { ...(chapter.local as object), chapter: 3 };
      const jobs = store.plan.route?.detours ?? [];
      const shut = jobs.map(({ id }) => id).filter((id) => !(id in days));
      quests.done.push("herald", "ambush", "barrow", ...shut);
      store.sideJobDays = { ...days };
      store.tokens = Object.fromEntries(
        store.plan.chapters
          .flatMap((row) => row.quests)
          .filter(({ id }) => !quests.done.includes(id))
          .map(({ id, spaceId }) => [spaceId, id]),
      );
      quests.bySpace = { ...store.tokens };
      // One group, and no Warden walking about: every skull is the night's or a side job's.
      const turn = state().loops.stack.at(-1)?.local as GroupTurnLocal;
      const group = play.groups.find((row) => row.id === turn.groupId);
      if (!group) throw new Error("no group");
      group.heroIds = play.groups.flatMap((row) => row.heroIds);
      play.groups = [group];
      play.turnOrder = [group.id];
      if (store.plan.route) store.plan.route.wardenRoamsAfter = null;
      const clock = c.clock();
      if (reserve !== undefined) clock.supply = reserve;
      clock.skulls = { ...known };
      if (known) delete clock.landingsUnknown;
      else clock.landingsUnknown = true;
      clock.held = 0;
      clock.nightsCounted = quiet ? 3 : 0;
      clock.tuning = { ...clock.tuning, dropThreeOrFourOther: quiet ? 0 : 1 };
      if (setup.questWon) clock.questsWon = 1;
      if (setup.atTower) {
        store.towerUnlocked = true;
        group.spaceId = play.content.board.spaces.find((row) => row.tower_adjacent)?.id ?? "";
      } else {
        // Nothing to enter, so End turn or the Tower ends the turn.
        group.spaceId = play.content.board.spaces.find((row) => !row.building)?.id ?? "";
      }
      c.saveHere();
      return c;
    },
    /** Ends one wait of the TV's, whichever loop's it is. */
    async tick(): Promise<boolean> {
      const timer = [...t.timers].find((row) => !row.waitId.startsWith("hint"));
      if (!timer) return false;
      t.timers.delete(timer);
      timer.fire();
      await session.whenIdle();
      return true;
    },
    async waits() {
      for (let guard = 0; guard < 10; guard += 1) if (!(await c.tick())) return;
    },
    enterTower: () => c.press("--enter"),
    /** The turn is over: End turn, or tonight's skull, which ends it with the Tower (DEC-1004). */
    async endTurn() {
      if (has("end-turn--")) await c.press("end-turn--");
      else await c.drop();
    },
    /** The party goes back out of the Tower. */
    async retreat() {
      await c.waits();
      await c.press("--retreat");
      for (let guard = 0; guard < 10 && c.top() !== "group-turn"; guard += 1) {
        if (await c.tick()) continue;
        await c.press("--continue");
      }
    },
    /** The Tower goes away, and the table plays on without it. */
    async loseTower() {
      t.towers.at(-1)?.loseConnection();
      await session.whenIdle();
      await c.press("go-without");
    },
    /** Goes on to the next morning's turn. With the Tower, every skull asked for goes in. */
    async toMorning() {
      const day = c.play().dayNumber;
      for (let guard = 0; guard < 40; guard += 1) {
        if (c.play().dayNumber > day && c.phase() === "groups") return;
        if (await c.tick()) continue;
        if (c.phase() === "skull-prompt") await c.drop();
        else if (has("skull-sim-day-")) await c.press("skull-sim-day-");
        else if (has("end-turn--")) await c.press("end-turn--");
        else if (c.phase() === "groups" && c.cue() === "ready") await c.drop();
        else if (has("warden-")) await c.press("warden-");
        else throw new Error(`Stuck in ${c.phase()}: ${offers()}`);
      }
      throw new Error("The morning never came.");
    },
    /** Stop for tonight, with these skulls on the Board and none anywhere else. */
    async stop(counts: Record<string, number>) {
      await seat.act("skull-count", "open");
      for (const [spaceId, count] of Object.entries(counts)) {
        await seat.act("skull-count", "set", { spaceId, count });
      }
      await seat.act("skull-count", "rest");
      const problem = boardOf(session).skullCount?.problem ?? null;
      await seat.act("skull-count", "done");
      if (problem) {
        // The engine refuses it too, not only the button.
        expect(state().skullCount).not.toBeNull();
        await seat.act("skull-count", "close");
      } else expect(state().screen).toBe("session");
      return problem;
    },
    /** Stop without counts. */
    async quit() {
      await seat.act("skull-count", "open");
      await seat.act("skull-count", "skip");
      expect(state().screen).toBe("session");
    },
    /** A new host, and Continue. After no Stop this is a crash. Returns the piece check's steps. */
    async again(tower = false): Promise<PieceChecks> {
      const seen: PieceChecks = {};
      session = await boot();
      seat = await goOn(session, seen, tower);
      expect([state().screen, state().pause]).toEqual(["play", null]);
      return seen;
    },
    /** The last save, rewritten: what an app from before this one would have written. */
    rewriteSave(edit: (state: Record<string, unknown>) => void) {
      const last = t.store.lastCheckpoint(state().activeGameId ?? "");
      if (!last) throw new Error("no save");
      const row = JSON.parse(last.stateJson) as { state?: Record<string, unknown> };
      edit((row.state ?? row) as Record<string, unknown>);
      t.store.writeCheckpoint({ ...last, stateJson: JSON.stringify(row) });
    },
    savedState: () =>
      JSON.parse(t.store.lastCheckpoint(state().activeGameId ?? "")?.stateJson ?? "{}") as object,
    /**
     * The log since `saveHere`, played again, ends where the live game stands. `version` reads the
     * log as the app of that version wrote it.
     */
    expectReplays(version?: string) {
      // An older app's save has none of the night's new counts.
      const stateJson = version
        ? JSON.stringify(
            JSON.parse(saved.stateJson, (key, value) => {
              if (key !== "night" || !value) return value;
              const { missed: _missed, paid: _paid, ...night } = value;
              return night;
            }),
          )
        : saved.stateJson;
      const save = version ? { ...saved, engineVersion: version, stateJson } : saved;
      const store = {
        ...t.store,
        lastCheckpoint: () => save,
        listEvents: (gameId: string, after?: number) =>
          t.store
            .listEvents(gameId, after)
            .map((row) => (version ? { ...row, engineVersion: version } : row)),
      };
      expect(settled(continued(store, save))).toEqual(settled(state()));
    },
  };
  return c;
};
export type Jobs = ReturnType<typeof jobsTable>;
