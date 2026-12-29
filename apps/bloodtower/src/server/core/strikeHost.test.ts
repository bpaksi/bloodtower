import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BattleLocal } from "../../engine/loops/battle/play.ts";
import { openChapterWait } from "../../engine/loops/chapter/chapters.ts";
import { type PlayState, TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import { openDatabase } from "../db/client.ts";
import { createSessionStore } from "../db/store.ts";
import { parseHostPayload } from "../events/kinds.ts";
import { createEventStore } from "../events/store.ts";
import { createHostLogger } from "../log/hostLog.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { stepClock } from "../timing/clock.ts";
import { createMockTower } from "../tower/mock.ts";
import { bloodtowerTowerFromMock } from "../tower/testAdapter.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { movesAtOnce } from "./movesKit.ts";
import { type CoreSession, createCoreSession } from "./session.ts";
import { parseShellCheckpoint } from "./shellCheckpoint.ts";
import { stepLoggedEvent } from "./shellContinue.ts";

/** #1402 on the host: the Strike fallback's timer, Continue, the log's replay and the Tower. */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const battleOf = (state: ShellState) =>
  (state.loops.stack.find((frame) => frame.loopId === "battle")?.local as BattleLocal | undefined)
    ?.battle;

/** A hosted game of two iPads and a linked Tower at the first action step of the Ambush. */
const inBattle = async () => {
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-strike-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  createSessionStore(opened.db).saveRoster({
    sessionId: "session-1",
    packId: "test",
    packVersion: "0.1.0",
    startedWall: "2026-10-30T00:00:00.000Z",
    joinCode: "000000",
    devices: [],
    holdings: [],
  });
  const log = createHostLogger({ dataDir: dir, mirror: false });
  const store = createEventStore(opened.db);
  const clock = stepClock();
  const tower = createMockTower({ log });
  const timers = new Set<{ at: number; fire: () => void }>();
  const errors: string[] = [];
  const failing = new Set<string>();
  const ran: string[] = [];
  const base = bloodtowerTowerFromMock(tower);
  const session: CoreSession = createCoreSession({
    sessionId: "session-1",
    seed: `strike~test-event:none~test-battle:wounds=9+rolls=w+step=no${TEST_SEAT_TOGETHER}`,
    stories: catalog.stories,
    playContent: catalog.defaultPlay as NonNullable<typeof catalog.defaultPlay>,
    packVersion: "0.1.0",
    store,
    // The mock takes every all-on: a test that needs a refusal names it here.
    tower: {
      ...base,
      runCapability: async (capabilityId, params, to) => {
        ran.push(capabilityId);
        return failing.delete(capabilityId)
          ? "failed"
          : base.runCapability(capabilityId, params, to);
      },
    },
    clock,
    log,
    onChange: () => {},
    onDeviceError: (_deviceId, _code, message) => errors.push(message),
    graceMs: 1,
    allowTestSeed: true,
    waitTimer: movesAtOnce((fire, ms) => {
      const timer = { at: clock.monoMs() + ms, fire };
      timers.add(timer);
      return () => timers.delete(timer);
    }),
  });
  const advance = async (ms: number) => {
    clock.advance(ms);
    for (const timer of [...timers].filter((row) => row.at <= clock.monoMs())) {
      timers.delete(timer);
      timer.fire();
    }
    await session.whenIdle();
  };
  /** Moves the clock past the day's and the battle's beats. */
  const settle = async () => {
    await session.whenIdle();
    for (let guard = 0; guard < 50; guard += 1) {
      if (
        !projectShellView(session.state()).table?.battle?.beat &&
        !openChapterWait(session.state().loops.stack, session.state().play)
      ) {
        return;
      }
      await advance(4_000);
    }
    throw new Error("A beat never ended.");
  };
  await session.whenIdle();
  const join2 = () => {
    const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
    if (!joined.ok) throw new Error("join refused");
    return joined.deviceId;
  };
  const padA = join2();
  const padB = join2();
  await session.whenIdle();
  const openOn = (pad: string) => session.projectDevice(pad).actions.filter((a) => a.open);
  const act = async (
    promptId: string,
    actionId: string,
    args: Record<string, unknown> = {},
    pad = padA,
  ) => {
    session.act(pad, promptId, actionId, args);
    await settle();
  };
  /** Presses on whichever iPad is offered it. */
  const press = async (match: (promptId: string, actionId: string) => boolean) => {
    for (const pad of [padA, padB]) {
      const found = openOn(pad).find((o) => match(o.promptId, o.actionId));
      if (found) return act(found.promptId, found.actionId, {}, pad);
    }
    throw new Error(`No such offer: ${session.state().offered.map((o) => o.promptId)}`);
  };

  await act("base-board-done", "board-set-up");
  await act("play-without-tower", "play-without-tower");
  await act("continue-pick-story-test", "continue");
  await act("set-setting", "set", { settingId: "hints", optionId: "off" });
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) {
    const pad = heroId === "hero-a" || heroId === "hero-b" ? padA : padB;
    await act("hero-hold", "take", { heroId }, pad);
  }
  await act("continue-claim-heroes", "continue");
  for (const step of session.state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

  const group = (session.state().play as PlayState).groups[0];
  if (!group) throw new Error("No group.");
  group.spaceId = "N-muted-forest";
  const canEnter = () =>
    [...openOn(padA), ...openOn(padB)].some(
      (o) => o.actionId === "enter" && o.promptId.endsWith("--N-muted-forest"),
    );
  for (let guard = 0; guard < 600 && !canEnter(); guard += 1) {
    const found = [padA, padB]
      .flatMap((pad) => openOn(pad).map((o) => ({ ...o, pad })))
      .filter((o) => !o.promptId.startsWith("menu-"))
      .find((o) => ["continue", "record", "done", "leave", "end-turn"].includes(o.actionId));
    if (found) await act(found.promptId, found.actionId, {}, found.pad);
    else await advance(4_000);
  }
  await press((_, actionId) => actionId === "enter");
  await press((id) => id.endsWith("--pick--quest"));
  await press((id) => id.endsWith("--qopt--fight"));
  await press((id) => id.endsWith("--r0--fight"));

  // The night's skulls are another test's: the Tower is linked once the fight is open.
  tower.connect();
  session.syncTowerSnapshot();
  await session.whenIdle();
  session.state().towerLinked = true;
  session.state().towerWithout = false;

  const gameId = session.currentGameId();
  if (!gameId) throw new Error("No game id.");
  const start = store.lastCheckpoint(gameId);
  if (!start) throw new Error("No checkpoint.");

  /** All four Attack, hero-d last, so Strike is the second iPad's first. */
  const pickAll = async () => {
    for (const heroId of HEROES) {
      const offer = session
        .state()
        .offered.find(
          (o) =>
            o.promptId.startsWith(`battle-act--${heroId}--`) && o.promptId.endsWith("--attack"),
        );
      await act(offer?.promptId ?? "", "battle", {}, session.state().holdings[heroId] ?? "");
    }
  };
  const strikePrompt = () =>
    session.state().offered.find((o) => o.promptId.startsWith("battle-strike--"))?.promptId ?? "";
  const tap = async (pad: string) => act(strikePrompt(), "battle", {}, pad);
  const shownTo = () => projectShellView(session.state()).table?.battle?.strike?.shownTo ?? [];
  const results = (state: ShellState = session.state()) =>
    battleOf(state)?.log.filter((row) => row.kind === "round.result").length ?? 0;
  const events = () =>
    store
      .listEvents(gameId, start.afterEventSeq)
      .filter((row) => row.kind === "shell")
      .map((row) => parseHostPayload("shell", row.payload).event);
  const expiries = () => events().filter((event) => event.kind === "battle-silent").length;
  /** The log's replay from the checkpoint the battle's first step left. */
  const replay = (engine = "0.0.0-strike") =>
    events().reduce(
      (state, event) => stepLoggedEvent(state, event, engine).state,
      parseShellCheckpoint(JSON.parse(start.stateJson) as unknown),
    );
  const quitAndContinue = async () => {
    await act("menu-quit", "quit-story");
    await press((id) => id === "continue-saved-game");
    if (session.state().screen === "tower-choice") {
      await press((id) => id === "play-without-tower");
    }
    for (let guard = 0; guard < 40 && session.state().pieceCheck; guard += 1) {
      await press((id) => id.startsWith("piece-check"));
    }
  };
  return {
    session,
    tower,
    padA,
    padB,
    errors,
    failing,
    ran,
    act,
    advance,
    pickAll,
    tap,
    shownTo,
    results,
    expiries,
    replay,
    quitAndContinue,
  };
};

const sorted = (ids: string[]) => [...ids].sort();

describe("the host's Strike fallback (#1402, DEC-560)", () => {
  it("opens Strike to every hero at 5s, logs that once, and a replay takes the other iPad's tap", async () => {
    const game = await inBattle();
    await game.pickAll();
    expect(game.shownTo()).toEqual(["hero-d"]);
    await game.tap(game.padA);
    expect(game.results()).toBe(0);
    expect(game.errors.length).toBe(1);
    await game.advance(4_999);
    expect(game.shownTo()).toEqual(["hero-d"]);
    await game.advance(1);
    expect(sorted(game.shownTo())).toEqual(HEROES);
    // A pause past the expiry times nothing more.
    await game.act("gear", "open", { item: "current-party" });
    await game.advance(60_000);
    await game.act("gear", "done");
    await game.advance(60_000);
    expect(game.expiries()).toBe(1);
    await game.tap(game.padA);
    expect(game.results()).toBe(1);
    expect(game.results(game.replay())).toBe(1);
  });

  it("an open gear panel holds the 5s, and a replay sees the one expiry", async () => {
    const game = await inBattle();
    await game.pickAll();
    await game.advance(3_000);
    await game.act("gear", "open", { item: "current-party" });
    await game.advance(60_000);
    await game.act("gear", "done");
    await game.advance(1_999);
    expect(game.shownTo()).toEqual(["hero-d"]);
    await game.advance(1);
    expect(sorted(game.shownTo())).toEqual(HEROES);
    expect(game.expiries()).toBe(1);
  });

  it("a Continue after the expiry starts the 5s again", async () => {
    const game = await inBattle();
    await game.pickAll();
    await game.advance(5_000);
    await game.quitAndContinue();
    expect(game.shownTo()).toEqual(["hero-d"]);
    await game.tap(game.padA);
    expect(game.results()).toBe(0);
    await game.advance(5_000);
    expect(sorted(game.shownTo())).toEqual(HEROES);
    await game.tap(game.padA);
    expect(game.results()).toBe(1);
  });

  it("a second tap changes nothing and is not an error", async () => {
    const game = await inBattle();
    await game.pickAll();
    await game.advance(5_000);
    const prompt = game.session.state().offered.find((o) => o.promptId.startsWith("battle-strike"));
    const id = prompt?.promptId ?? "";
    game.session.act(game.padB, id, "battle", {});
    game.session.act(game.padA, id, "battle", {});
    await game.session.whenIdle();
    expect(game.results()).toBe(1);
    expect(game.errors).toEqual([]);
  });

  it("tells the iPad when the Tower does not take the breathe, and still waits for Strike", async () => {
    const game = await inBattle();
    game.failing.add("lighting.all-on");
    await game.pickAll();
    expect(game.errors).toContain("The Tower's lights did not change. Nothing was retried.");
    expect(game.shownTo()).toEqual(["hero-d"]);
    await game.tap(game.padB);
    expect(game.results()).toBe(1);
  });

  it("replays a log from before Strike with the last pick resolving the round", async () => {
    const game = await inBattle();
    await game.pickAll();
    expect(battleOf(game.replay())?.node).toBe("strike");
    expect(game.results(game.replay("0.0.0-warden-bazaar"))).toBe(1);
  });

  it("an iPad that drops and rejoins during strike is shown Strike as before", async () => {
    const game = await inBattle();
    const token = game.session.roster().devices[1]?.token;
    await game.pickAll();
    game.session.disconnect(game.padB);
    await expect.poll(() => game.session.state().pause !== null).toBe(true);
    await game.advance(60_000);
    expect(game.expiries()).toBe(0);
    expect(game.session.rejoin(token ?? "").ok).toBe(true);
    await game.session.whenIdle();
    for (const heroId of ["hero-c", "hero-d"]) {
      if (game.session.state().holdings[heroId] == null) {
        await game.act("hero-hold", "take", { heroId }, game.padB);
      }
    }
    expect(game.shownTo()).toEqual(["hero-d"]);
    await game.tap(game.padB);
    expect(game.results()).toBe(1);
  });

  it.each([
    ["Quit", "menu-quit", "quit-story"],
    ["Abandon", "menu-abandon", "abandon-game"],
  ])("%s while Strike waits puts the breathe out", async (_name, promptId, actionId) => {
    const game = await inBattle();
    await game.pickAll();
    game.ran.length = 0;
    await game.act(promptId, actionId);
    expect(game.ran).toContain("lighting.all-off");
  });

  it("a Quit with the Tower lost sends it nothing", async () => {
    const game = await inBattle();
    await game.pickAll();
    game.tower.loseConnection();
    game.session.syncTowerSnapshot();
    await game.session.whenIdle();
    game.ran.length = 0;
    const quit = game.session
      .state()
      .offered.find((o) => o.actionId === "quit-story" && o.promptId.startsWith("pause-"));
    await game.act(quit?.promptId ?? "", "quit-story");
    expect(game.session.state().screen).toBe("session");
    expect(game.ran).toEqual([]);
  });
});
