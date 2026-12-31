import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BattleLocal } from "../../engine/loops/battle/play.ts";
import { ensureChapters } from "../../engine/loops/chapter/chapters.ts";
import { TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { type DayClock, ensureClock } from "../../engine/loops/day/clock.ts";
import type { EncounterLocal } from "../../engine/loops/encounter/loop.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { SHELL_ENGINE_VERSION, type ShellState } from "../../engine/loops/session/state.ts";
import { DIRECTIONS, type Direction } from "../../engine/loops/tomb/layout.ts";
import type { TombLocal } from "../../engine/loops/tomb/loop.ts";
import { tombRecordOf } from "../../engine/loops/tomb/record.ts";
import type { StoredCheckpoint } from "../events/store.ts";
import { compileEditedFixture, ladderStory, routeStory } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import type { CoreSession } from "./session.ts";
import { shellCheckpointFromState } from "./shellCheckpoint.ts";
import {
  boardOf,
  continued,
  goOn,
  loadSave,
  type PieceChecks,
  playOf,
  type Seat,
  sit,
  startDayOne,
  table,
} from "./tableKit.ts";

/*
 * #1477 (DEC-1040): The Sunken Grain Cache takes 1 skull off Egan's End, on a live host with the
 * routed test story. Every count is of the reserve, the building, and what the TV and iPads say.
 */

const EGANS_END = "N-egans-end";
const BARROWS = "E-utars-barrows";

let routed: { packsDir: string; remove: () => void };
let catalog: ReturnType<typeof loadStoryCatalog>;
beforeAll(async () => {
  routed = await compileEditedFixture(({ test }) => routeStory(test));
  catalog = loadStoryCatalog(routed.packsDir);
});
afterAll(() => routed.remove());

const BAZAAR = "N-dayside";
const SUPPLY = 22;
const YES = "--skull--yes";
const NO = "--skull--no";

const clockOf = (state: ShellState): DayClock => ensureClock(playOf(state));
const frame = <T>(state: ShellState, loopId: string): T | undefined =>
  state.loops.stack.find((row) => row.loopId === loopId)?.local as T | undefined;

/**
 * What this reward can change, and the Tomb's own part in it. A skull too many is counted wherever it
 * is held, because a replay ends as Continue does, and the words after a win are said only once.
 */
const settled = (state: ShellState) => {
  const { supply, skulls, landingsUnknown, night, questsWon } = clockOf(state);
  const { skull, carried, step, outcome } = frame<TombLocal>(state, "tomb") ?? {};
  return structuredClone({
    supply,
    skulls,
    landingsUnknown: landingsUnknown === true,
    tooMany: night.extra + (carried ?? 0),
    questsWon,
    tomb: { skull, step, outcome },
    quest: questOf(state)?.phase,
  });
};
const questOf = (state: ShellState) => {
  const step = frame<EncounterLocal>(state, "encounter")?.step;
  return step?.kind === "result" ? step.result.quest : undefined;
};

type Setup = {
  quest?: "grain-cache" | "barrow";
  tower?: boolean;
  /** Skulls out of the reserve. */
  out: number;
  /** The counts the app has, or null when the Board alone knows. */
  known: Record<string, number> | null;
  /** The night asks for no skull, so the next one in is one too many. */
  quietNight?: boolean;
  refundsOff?: boolean;
  /** Where the skulls the app counts inside the Tower stand. */
  held?: number;
};

/** One table at the Cache, over every host it boots. The rooms are emptied, so any seed walks alike. */
const cacheTable = () => {
  const t = table({
    allowTestSeed: true,
    playContent: catalog.defaultPlay as NonNullable<typeof catalog.defaultPlay>,
    seed: `cache${TEST_SEAT_TOGETHER}`,
  });
  let session!: CoreSession;
  let seat!: Seat;
  /** The save from before the guardian: a replay from here plays the whole win again. */
  let saved!: StoredCheckpoint;
  const state = () => session.state();
  const offers = () =>
    state()
      .offered.filter((row) => row.open)
      .map((row) => ({ promptId: row.promptId, actionId: row.actionId }));
  const find = (part: string) => {
    const row = offers().find((found) => found.promptId.includes(part));
    if (!row) throw new Error(`No ${part}: ${offers().map((found) => found.promptId)}`);
    return row;
  };
  const press = async (part: string, by: Seat = seat) => {
    const row = find(part);
    await by.act(row.promptId, row.actionId);
  };
  /** Ends the wait on the TV, whichever loop's it is. */
  const tick = async (): Promise<boolean> => {
    const timer = [...t.timers].find((row) => !/^(hint|battle-strike|strike)/.test(row.waitId));
    if (!timer) return false;
    t.timers.delete(timer);
    timer.fire();
    await session.whenIdle();
    return true;
  };
  const tickUntil = async (done: () => boolean) => {
    for (let guard = 0; guard < 80 && !done(); guard += 1) {
      if (!(await tick())) break;
    }
    if (!done()) throw new Error(`Stuck: ${offers().map((row) => row.promptId)}`);
  };
  const save = () =>
    t.store.writeCheckpoint({
      gameId: state().activeGameId ?? "",
      day: 0,
      afterEventSeq: t.store.nextSeq(state().activeGameId ?? "") - 1,
      stateJson: JSON.stringify(shellCheckpointFromState(state())),
      atMonoMs: 0,
      atWall: "2026-12-22T00:00:00.000Z",
      seed: state().seed,
      packVersion: "0.1.0",
      engineVersion: SHELL_ENGINE_VERSION,
    });

  const c = {
    t,
    get session() {
      return session;
    },
    get seat() {
      return seat;
    },
    get saved() {
      return saved;
    },
    state,
    offers,
    find,
    press,
    tick,
    clock: () => clockOf(state()),
    tomb: () => boardOf(session).table?.tomb,
    quest: () => questOf(state()),
    cue: () => boardOf(session).table?.skullCue ?? null,
    /** This game as the last app wrote it, on a new table. */
    asOld(edit = (stateJson: string) => stateJson) {
      const autosave = t.store.getAutosave();
      if (!autosave) throw new Error("There is no saved game.");
      const engineVersion = "0.0.0-pack-route";
      const events = t.store.listEvents(autosave.gameId).map((row) => ({ ...row, engineVersion }));
      const checkpoint = { ...saved, stateJson: edit(saved.stateJson), engineVersion };
      const old = cacheTable();
      loadSave(old.t, autosave, checkpoint, events);
      return { old, checkpoint };
    },
    /** Walks to the guardian's door with these skulls out, and saves there. */
    async arrive({
      quest = "grain-cache",
      tower = false,
      out,
      known,
      quietNight,
      refundsOff,
      held,
    }: Setup) {
      session = await t.boot(catalog.stories);
      seat = await startDayOne(session, tower);
      await session.applyTestSeed(
        `~test-at:${BARROWS}~test-quest:${BARROWS}=${quest}~test-event:none~test-battle:wounds=1+rolls=w`,
      );
      await tickUntil(() => offers().some((row) => row.promptId.startsWith("enter--")));
      await press("enter--");
      await press("--pick--quest");
      const clock = c.clock();
      clock.supply = clock.tuning.supply - out;
      clock.skulls = { ...known };
      clock.visits = {};
      clock.held = held ?? 0;
      if (!known) clock.landingsUnknown = true;
      if (quietNight) clock.questsWon = 1;
      if (refundsOff) clock.tuning = { ...clock.tuning, questSkips: false };
      const rooms = tombRecordOf(playOf(state()), quest)?.layout.rooms ?? [];
      for (const room of rooms) {
        if (room.kind !== "guardian") Object.assign(room, { kind: "nothing", trap: null });
      }
      const guardian = rooms.find((room) => room.kind === "guardian")?.id;
      const routes: Array<{ at: number; path: Direction[] }> = [{ at: 0, path: [] }];
      let path: Direction[] = [];
      for (const { at, path: way } of routes) {
        for (const direction of DIRECTIONS) {
          const door = rooms[at]?.doors[direction];
          if (typeof door !== "number" || path.length > 0) continue;
          if (door === guardian) path = [...way, direction];
          else routes.push({ at: door, path: [...way, direction] });
        }
      }
      for (const direction of path) {
        await press(`--bold--${direction}`);
        await tickUntil(() => offers().some((row) => row.promptId.includes("--bold--")));
      }
      saved = save();
      return c;
    },
    /** Into the guardian's battle. */
    async fight() {
      // On guard: Bold would land the only hit it takes.
      await press("--guard--");
      await tickUntil(() => offers().some((row) => row.promptId.includes("--fight")));
      return c;
    },
    /** Wins it, up to who takes the Lantern. */
    async win() {
      if (!frame<BattleLocal>(state(), "battle")) await c.fight();
      for (let guard = 0; guard < 60 && frame<BattleLocal>(state(), "battle"); guard += 1) {
        const next = ["battle-strike--", "--fight", "--attack", "--next"].find((part) =>
          offers().some((row) => row.promptId.includes(part)),
        );
        if (next) await press(next);
        else if (!(await tick())) break;
      }
      find("--signet--hero-b");
      return c;
    },
    async lantern() {
      await press("--signet--hero-b");
      return c;
    },
    async toLantern() {
      await c.win();
      return c.lantern();
    },
    /** The rewards are read: the group is back on the Board. */
    async toBoard() {
      await tickUntil(() => offers().some((row) => row.promptId.startsWith("leave--")));
      await press("leave--");
      return c;
    },
    /** Every version of the reward the TV shows from now, to the end of its wait. */
    async rewardLines() {
      const shown = [`${c.quest()?.phase}:${c.quest()?.optionId}`];
      while (c.quest() && (await tick())) {
        const quest = c.quest();
        const line = `${quest?.phase}:${quest?.optionId}`;
        if (quest && shown.at(-1) !== line) shown.push(line);
      }
      return shown;
    },
    /** Says what became of a skull too many, once the Board is back. */
    async settle(answer: string) {
      await tickUntil(() => offers().some((row) => row.promptId.startsWith(answer)));
      await press(answer);
    },
    drop: (skulls = 1) => t.dropSkull(session, skulls),
    /** Stop for tonight: these are on the Board, and no other building has one. */
    async stop(counts: Record<string, number>) {
      await seat.act("skull-count", "open");
      for (const [spaceId, count] of Object.entries(counts)) {
        await seat.act("skull-count", "set", { spaceId, count });
      }
      await seat.act("skull-count", "rest");
      const inside = boardOf(session).skullCount?.inside;
      await seat.act("skull-count", "done");
      expect(state().screen).toBe("session");
      return inside;
    },
    /** A new host, and Continue. After no Stop this is a crash. Returns the piece check's steps. */
    async again(tower = false): Promise<PieceChecks> {
      const seen: PieceChecks = {};
      session = await t.boot(catalog.stories);
      seat = await goOn(session, seen, tower);
      expect(state().screen).toBe("play");
      return seen;
    },
    /**
     * Later replays start here. A log does not hold the joins of the iPads that came after a crash, so
     * their presses in a battle are not replayed: true of every battle, and not this reward's.
     */
    saveHere() {
      saved = save();
    },
    /** The log from before the guardian, played again, ends where the live game stands. */
    expectReplays() {
      // Continue and Stop save too: without those, the replay goes over the whole log.
      const store = { ...t.store, lastCheckpoint: () => saved };
      expect(settled(continued(store, saved))).toEqual(settled(state()));
    },
  };
  return c;
};

const start = (setup: Setup) => cacheTable().arrive(setup);

describe("the app knows what stands there: nobody is asked", () => {
  it.each([
    ["2 skulls", 2, 2, { supply: 21, left: 1, optionId: "guardian-skull" }],
    ["1 skull", 1, 1, { supply: 22, left: 0, optionId: "guardian-skull" }],
    ["no skull", 0, 1, { supply: 21, left: 0, optionId: "guardian" }],
    ["a fallen building", 4, 4, { supply: 18, left: 4, optionId: "guardian" }],
  ])("%s", async (_, standing, out, want) => {
    const c = await start({ out, known: { [EGANS_END]: standing } });
    await c.toLantern();
    expect(c.tomb()?.skull).toBeUndefined();
    expect(c.quest()).toMatchObject({ phase: "rewards", optionId: want.optionId });
    expect(c.clock().supply).toBe(want.supply);
    expect(c.clock().skulls[EGANS_END]).toBe(want.left);
    expect(c.clock().landingsUnknown).toBeUndefined();
  });
});

describe("with the Tower the table is asked, whatever count the app has (DEC-1003)", () => {
  it.each([
    ["Yes on a saved 2 leaves 1", 2, YES, { supply: 21, known: 1 }],
    ["No on a saved 0 changes nothing", 0, NO, { supply: 20, known: 0 }],
    ["Yes on a saved 0 shows the counts were wrong", 0, YES, { supply: 21, known: null }],
    ["No on a saved 1 shows the counts were wrong", 1, NO, { supply: 20, known: null }],
  ])("%s", async (_, standing, answer, want) => {
    const known = { [EGANS_END]: standing, [BAZAAR]: 2 - standing };
    const c = await start({ tower: true, out: 2, known });
    await c.toLantern();
    expect(c.tomb()).toMatchObject({ view: "skull", skull: { building: "Egan’s End", aside: 0 } });
    await c.press(answer);
    expect(c.clock().supply).toBe(want.supply);
    if (want.known === null) {
      expect(c.clock()).toMatchObject({ landingsUnknown: true, skulls: {}, visits: {} });
    } else {
      expect(c.clock().skulls).toEqual({ [EGANS_END]: want.known, [BAZAAR]: 2 - standing });
      expect(c.clock().landingsUnknown).toBeUndefined();
    }
    c.expectReplays();
  });

  it.each([
    ["Yes tells the table to take it off, until the reward ends", YES, "guardian-skull", 21],
    ["No says nothing of a skull", NO, "guardian", 20],
  ])("a count nobody knows: %s", async (_, answer, optionId, supply) => {
    const c = await start({ tower: true, out: 2, known: null });
    await c.toLantern();
    await c.press(answer);
    expect(await c.rewardLines()).toEqual([`rewards:${optionId}`, `end:${optionId}`]);
    expect(c.clock().supply).toBe(supply);
    expect(c.cue()?.state).not.toBe("extra");
  });

  it("no question when every skull is in the reserve", async () => {
    const c = await start({ tower: true, out: 0, known: null });
    await c.toLantern();
    expect(c.quest()).toMatchObject({ optionId: "guardian" });
    expect(c.clock().supply).toBe(SUPPLY);
  });

  it("a second iPad's Yes finds the question answered", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    const second = await sit(c.session);
    await c.toLantern();
    const yes = c.find(YES);
    await c.press(YES);
    await second.act(yes.promptId, yes.actionId);
    await c.seat.act(yes.promptId, yes.actionId);
    expect(c.clock().supply).toBe(21);
    c.expectReplays();
  });
});

describe("Stop for tonight and Continue", () => {
  it("at the question, a count of 0 without the Tower ends it with no skull", async () => {
    const c = await start({ tower: true, out: 1, known: null });
    await c.toLantern();
    expect(await c.stop({ [BAZAAR]: 1 })).toBe(0);
    await c.again();
    expect(c.quest()).toMatchObject({ optionId: "guardian" });
    expect(c.clock()).toMatchObject({ supply: 21, skulls: { [EGANS_END]: 0, [BAZAAR]: 1 } });
    c.expectReplays();
  });

  it("at the question, a count of 1 without the Tower takes it off, and says so", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    await c.toLantern();
    expect(await c.stop({ [EGANS_END]: 1, [BAZAAR]: 1 })).toBe(0);
    const seen = await c.again();
    // The table set it up before the reward took it off.
    expect(seen.skulls?.buildings).toContainEqual(
      expect.objectContaining({ spaceId: EGANS_END, skulls: 1 }),
    );
    expect(c.quest()).toMatchObject({ optionId: "guardian-skull" });
    expect(c.clock()).toMatchObject({ supply: 21, skulls: { [EGANS_END]: 0, [BAZAAR]: 1 } });
    c.expectReplays();
  });

  it("at the question, skulls refilled into the Tower are asked about again", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    await c.toLantern();
    // One is trapped: Continue drops it back in, and it can come out on Egan's End.
    expect(await c.stop({ [BAZAAR]: 1 })).toBe(1);
    const seen = await c.again(true);
    expect(seen["trapped-skulls"]?.trappedSkulls).toBe(1);
    expect(c.tomb()).toMatchObject({ view: "skull", skull: { aside: 0 } });
    expect(c.clock().supply).toBe(20);
    await c.press(YES);
    expect(c.clock().supply).toBe(21);
    c.expectReplays();
  });

  it("a refill that lands on Egan's End, with an early skull still out: two go back for two", async () => {
    // The old skull is trapped, and tonight's early one stands on the Bazaar.
    const c = await start({ tower: true, out: 1, known: null });
    await c.drop();
    await c.toLantern();
    expect(c.clock().supply).toBe(20);
    expect(await c.stop({ [BAZAAR]: 1 })).toBe(1);
    const seen = await c.again(true);
    expect(seen["trapped-skulls"]?.trappedSkulls).toBe(1);
    expect(c.tomb()?.skull).toMatchObject({ aside: 1 });
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 1 } });
    c.expectReplays();
    expect(await c.stop({})).toBe(0);
  });

  it("on the reward, the moved skull stays moved and the line is not said again", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    await c.toLantern();
    await c.press(YES);
    // 2 stood there and the hand took 1: the count of 1 fits the reserve.
    expect(await c.stop({ [EGANS_END]: 1 })).toBe(0);
    const seen = await c.again(true);
    expect(seen.skulls?.buildings).toEqual([
      expect.objectContaining({ spaceId: EGANS_END, skulls: 1 }),
    ]);
    expect(c.quest()).toMatchObject({ phase: "rewards", optionId: "guardian" });
    expect(await c.rewardLines()).toEqual(["rewards:guardian", "end:guardian"]);
    expect(c.clock().supply).toBe(21);
  });

  it("a crash on the reward never repeats the credit or the line", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    await c.toLantern();
    await c.press(YES);
    await c.again(true);
    expect(c.quest()).toMatchObject({ phase: "rewards", optionId: "guardian" });
    expect(c.clock().supply).toBe(21);
    await c.again(true);
    expect(c.clock().supply).toBe(21);
    c.expectReplays();
  });
});

describe("tonight's early skull, which any won quest gives back (DEC-1006)", () => {
  it("is not the Cache's when it is the only one out", async () => {
    const c = await start({ tower: true, out: 0, known: null });
    await c.drop();
    expect(c.clock().supply).toBe(21);
    await c.toLantern();
    expect(c.quest()).toMatchObject({ optionId: "guardian" });
    expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 1 } });
    expect(c.cue()?.state).toBe("extra");
    expect(await c.stop({})).toBe(0);
  });

  it("and an old one on Egan's End: two skulls go back for two", async () => {
    const c = await start({ tower: true, out: 1, known: null });
    await c.drop();
    await c.toLantern();
    expect(c.tomb()?.skull).toMatchObject({ aside: 1 });
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 1 } });
    expect(c.cue()?.state).toBe("extra");
    expect(await c.stop({})).toBe(0);
    const seen = await c.again(true);
    expect(seen.skulls?.buildings ?? []).toEqual([]);
    c.expectReplays();
  });

  it("the same when both were counted at a Stop first: no old count puts one back", async () => {
    const c = await start({ tower: true, out: 1, known: null });
    await c.drop();
    expect(await c.stop({ [EGANS_END]: 2 })).toBe(0);
    await c.again(true);
    await c.toLantern();
    expect(c.tomb()?.skull).toMatchObject({ aside: 1 });
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, landingsUnknown: true, skulls: {} });
    // A crash: nobody counts, so the piece check may not name a skull that is gone.
    const seen = await c.again(true);
    expect(JSON.stringify(seen.skulls?.buildings ?? [])).not.toContain(EGANS_END);
  });

  it("and an old one on another building: No leaves the old one out", async () => {
    const c = await start({ tower: true, out: 1, known: null });
    await c.drop();
    await c.toLantern();
    await c.press(NO);
    expect(c.clock().supply).toBe(21);
    expect(await c.stop({ [BAZAAR]: 1 })).toBe(0);
  });

  it("stays out when the pack gives none back, so the Cache can take it", async () => {
    const c = await start({ tower: true, out: 0, known: null, refundsOff: true });
    await c.drop();
    await c.toLantern();
    expect(c.tomb()?.skull).toMatchObject({ aside: 0 });
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 0 } });
    expect(c.cue()?.state).not.toBe("extra");
    c.expectReplays();
  });

  // #1495: the Cache's Yes returned a skull that "Not a skull" then returns again.
  it.each([
    ["the dropped one was the only one out", 0, {}, SUPPLY],
    ["another skull is still out", 2, { [BAZAAR]: 1 }, SUPPLY - 1],
  ])("then Not a skull never overfills the reserve: %s", async (_, out, onBoard, want) => {
    const c = await start({ tower: true, out, known: null, refundsOff: true });
    await c.drop();
    await c.toLantern();
    await c.press(YES);
    await c.toBoard();
    await c.settle("skull-undo--");
    expect(c.clock()).toMatchObject({ supply: want, night: { taken: 0, last: null, extra: 0 } });
    c.expectReplays();
    // An honest count: one skull still out stands on the Bazaar, and none is inside the Tower.
    expect(await c.stop(onBoard)).toBe(0);
  });
});

describe("a skull too many", () => {
  it.each([
    ["it is back in the reserve", "skull-back--", 21],
    ["it is stuck", "skull-stuck--", 20],
  ])("goes in while the question is open: the old Yes is refused, and %s", async (_, end, left) => {
    const c = await start({ tower: true, out: 1, known: null, quietNight: true });
    await c.toLantern();
    const old = c.find(YES);
    expect(c.tomb()?.skull?.aside).toBe(0);
    await c.drop();
    expect(c.tomb()?.skull?.aside).toBe(1);
    await c.seat.act(old.promptId, old.actionId);
    expect(c.tomb()?.view).toBe("skull");
    expect(c.clock().supply).toBe(21);
    await c.press(NO);
    await c.toBoard();
    await c.settle(end);
    expect(c.clock()).toMatchObject({ supply: left, night: { extra: 0 } });
  });

  it("before the question is left out of it", async () => {
    const c = await start({ tower: true, out: 1, known: null, quietNight: true });
    await c.drop();
    await c.toLantern();
    expect(c.tomb()?.skull?.aside).toBe(1);
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 1 } });
    c.expectReplays();
  });

  it("frees one that was trapped, onto a building saved as empty", async () => {
    const known = { [EGANS_END]: 0 };
    const c = await start({ tower: true, out: 1, held: 1, known, quietNight: true });
    await c.drop();
    await c.toLantern();
    expect(c.tomb()?.skull?.aside).toBe(1);
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, landingsUnknown: true, skulls: {} });
  });

  it("settled before the Cache still leaves a saved 0 in doubt, with or without the Tower", async () => {
    const known = { [EGANS_END]: 0 };
    const linked = await start({ tower: true, out: 1, held: 1, known });
    await linked.toLantern();
    await linked.press(YES);
    expect(linked.clock().supply).toBe(SUPPLY);

    const without = await start({ out: 1, known: null });
    // Enter's answer, from before that skull: the other landings are still unknown.
    without.clock().skulls[EGANS_END] = 0;
    await without.toLantern();
    await without.press(YES);
    expect(without.clock().supply).toBe(SUPPLY);
  });

  it.each([
    ["at the question", true],
    ["in the guardian's battle", false],
  ])("a crash %s: the TV asks for it again, and the question leaves it out", async (_, asked) => {
    const c = await start({ tower: true, out: 1, known: null, quietNight: true });
    if (asked) await c.toLantern();
    else await c.fight();
    await c.drop();
    for (let crash = 0; crash < 2; crash += 1) {
      await c.again(true);
      // The battle's own screen is up first; the Tomb asks for it once that is won.
      expect(c.cue()?.state).toBe(asked ? "extra" : undefined);
      c.expectReplays();
    }
    if (!asked) {
      c.saveHere();
      await c.toLantern();
    }
    expect(c.tomb()?.skull?.aside).toBe(1);
    expect(c.cue()?.state).toBe("extra");
    await c.press(NO);
    c.expectReplays();
    await c.toBoard();
    await c.settle("skull-back--");
    expect(c.clock()).toMatchObject({ supply: 21, night: { extra: 0 } });
    expect(await c.stop({ [BAZAAR]: 1 })).toBe(0);
  });

  it.each([
    ["Stop, at the question", true, true],
    ["Stop, in the guardian's battle", true, false],
    ["a crash, at the question", false, true],
    ["a crash, in the guardian's battle", false, false],
  ])("is not asked for again when the counts are known: %s", async (_, stops, asked) => {
    for (const tower of [true, false]) {
      const known = { [EGANS_END]: 1 };
      const c = await start({ tower: true, out: 1, known, quietNight: true });
      if (asked) await c.toLantern();
      else await c.fight();
      await c.drop();
      expect(c.clock()).toMatchObject({ supply: 21, night: { extra: 1 } });
      if (stops) {
        // The counts are known, so Stop asks for none.
        await c.press("menu-quit");
        expect(c.state().screen).toBe("session");
      }
      const seen = await c.again(tower);
      // The piece check names every skull that stands, so the one too many is off the Board.
      expect(seen.skulls?.buildings).toEqual([
        expect.objectContaining({ spaceId: EGANS_END, skulls: 1 }),
      ]);
      c.expectReplays();
      if (!asked) await c.toLantern();
      if (tower) {
        expect(c.tomb()?.skull).toMatchObject({ aside: 0 });
        await c.press(YES);
      }
      expect(c.quest()).toMatchObject({ optionId: "guardian-skull" });
      expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 0 } });
      expect(c.clock().skulls[EGANS_END]).toBe(0);
      expect(c.cue()?.state).not.toBe("extra");
    }
  });

  it("a count at Stop answers for it, also in the battle a crash came back to", async () => {
    const c = await start({ tower: true, out: 1, known: null, quietNight: true });
    await c.fight();
    await c.drop();
    await c.again(true);
    // The hand put it back, and 1 old skull stands on Egan's End.
    expect(await c.stop({ [EGANS_END]: 1 })).toBe(0);
    await c.again(true);
    c.expectReplays();
    c.saveHere();
    await c.toLantern();
    expect(c.tomb()?.skull?.aside).toBe(0);
    expect(c.cue()?.state).not.toBe("extra");
    await c.press(YES);
    expect(c.clock()).toMatchObject({ supply: SUPPLY, night: { extra: 0 } });
    c.expectReplays();
  });
});

describe("saves from before the reward", () => {
  it("a log with the Lantern press ends as it did: no question, no skull, nothing lost", async () => {
    // Counted as 0, so today's app asks nothing here and its log is the one the last app wrote.
    const c = await start({ out: 1, known: { [EGANS_END]: 0, [BAZAAR]: 1 } });
    await c.toLantern();
    await c.toBoard();
    const { old, checkpoint } = c.asOld((stateJson) =>
      stateJson.replace(`"${EGANS_END}":0`, `"${EGANS_END}":1`),
    );
    const state = continued(old.t.store, checkpoint);
    expect(clockOf(state)).toMatchObject({ supply: 21, skulls: { [EGANS_END]: 1 } });
    expect(ensureQuests(playOf(state)).done).toContain("grain-cache");
    expect(frame(state, "encounter")).toEqual(frame(c.state(), "encounter"));
    expect(state.loops.stack.map((row) => row.loopId)).toEqual(
      c.state().loops.stack.map((row) => row.loopId),
    );
  });

  it("a save from before the Lantern press asks", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    await c.win();
    const { old } = c.asOld();
    await old.again(true);
    await old.lantern();
    await old.press(YES);
    expect(old.clock().supply).toBe(21);
  });
});

it("The Barrow never asks", async () => {
  const c = await start({ tower: true, out: 2, known: null, quest: "barrow" });
  await c.toLantern();
  expect(c.quest()).toMatchObject({ questId: "barrow", optionId: "guardian" });
  // The Warden's own arrival takes 1 out of the reserve.
  expect(c.clock().supply).toBe(19);
});

describe("a story that names its Board pieces (#1385)", () => {
  let ladder: typeof routed;
  let before: typeof catalog;
  beforeAll(async () => {
    ladder = await compileEditedFixture(({ test }) => ladderStory(test));
    before = catalog;
    catalog = loadStoryCatalog(ladder.packsDir);
  });
  afterAll(() => {
    catalog = before;
    ladder.remove();
  });

  it("settles the skull first, then asks for the Dungeon token, over a Continue too", async () => {
    const c = await start({ tower: true, out: 2, known: null });
    const token = () => boardOf(c.session).table?.pieceTask?.lines;
    // The game starts in chapter 1; chapter 2 is what puts the Cache's token down.
    ensureChapters(playOf(c.state())).tokens[BARROWS] = "grain-cache";
    c.saveHere();
    await c.toLantern();
    expect(c.tomb()).toMatchObject({ view: "skull" });
    expect(token()).toBeUndefined();
    await c.press(YES);
    expect(c.quest()).toMatchObject({ optionId: "guardian-skull" });
    await c.toBoard();
    expect(token()).toEqual(["Take the piece off Utar\u2019s Barrows (East). That job is done."]);
    c.expectReplays();
    await c.again(true);
    expect(token()).toHaveLength(1);
    await c.press("pieces-done--grain-cache-done");
    expect(token()).toBeUndefined();
    expect(c.clock().supply).toBe(21);
  });
});
