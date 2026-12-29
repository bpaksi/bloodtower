import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { BattleLocal } from "../../engine/loops/battle/play.ts";
import { openChapterWait, tryChapters } from "../../engine/loops/chapter/chapters.ts";
import { type PlayState, TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { SHELL_ENGINE_VERSION, type ShellState } from "../../engine/loops/session/state.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { towerRecordOf } from "../../engine/loops/tower/record.ts";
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
import { enterAgain } from "./tableKit.ts";

/**
 * #1146, DEC-969: winning The Last Stand softens The Warden's opening attack, once. Played in a
 * hosted game: the quest's own battle earns it, the Tower's own door spends it.
 */

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
const HEROES = ["hero-a", "hero-b", "hero-c", "hero-d"];
const hpSeed = (hp: number) => `~test-hp:${HEROES.map((id) => `${id}=${hp}/30`).join(",")}`;

/** The Warden at level 5: his Claw takes 6, and 3 once softened. */
const CLAW = 6;
const SOFT_CLAW = 3;

const dirs: string[] = [];
const closers: Array<() => void> = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Waits out the host's 0 ms beats. A step that speaks a line waits for the board to end it. */
const settle = async (session: CoreSession) => {
  for (let guard = 0; guard < 200; guard += 1) {
    await session.whenIdle();
    const state = session.state();
    const beat = projectShellView(state).table?.battle?.beat;
    const day = openDayWait(state.loops.stack);
    if (!beat && !openChapterWait(state.loops.stack, state.play) && (!day || day.lineId)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("A beat never ended.");
};

/** A hosted game of the test pack, four heroes in one group. */
const hostGame = async (name: string) => {
  const seed = `${name}~test-event:none${TEST_SEAT_TOGETHER}`;
  const dir = mkdtempSync(join(tmpdir(), "bloodtower-stand-"));
  dirs.push(dir);
  const opened = openDatabase(join(dir, "session.sqlite"));
  closers.push(() => opened.close());
  const store = createEventStore(opened.db);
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
  const clock = stepClock();
  let boots = 0;
  let session: CoreSession;
  let deviceId = "";
  const boot = async () => {
    boots += 1;
    session = createCoreSession({
      sessionId: `session-${boots}`,
      seed,
      stories: catalog.stories,
      playContent: catalog.defaultPlay as NonNullable<typeof catalog.defaultPlay>,
      packVersion: "0.1.0",
      store,
      tower: bloodtowerTowerFromMock(createMockTower({ log })),
      clock,
      log,
      onChange: () => {},
      graceMs: 10,
      allowTestSeed: true,
      waitTimer: movesAtOnce((fire) => {
        const handle = setTimeout(fire, 0);
        return () => clearTimeout(handle);
      }),
    });
    await session.whenIdle();
    const joined = session.join({ joinCode: "000000", formFactor: "ipad" });
    await session.whenIdle();
    if (!joined.ok) throw new Error("join refused");
    deviceId = joined.deviceId;
  };
  const act = async (promptId: string, actionId: string, args: Record<string, unknown> = {}) => {
    session.act(deviceId, promptId, actionId, args);
    await settle(session);
  };
  await boot();
  const state = () => session.state();
  await act("base-board-done", "board-set-up");
  await act("play-without-tower", "play-without-tower");
  await act("continue-pick-story-test", "continue");
  await act("continue-game-settings", "continue");
  for (const heroId of HEROES) await act("hero-hold", "take", { heroId });
  await act("continue-claim-heroes", "continue");
  for (const step of state().setupSteps) {
    if (step.id === "starting-purse") await act(`spin-setup-${step.id}`, "spin");
    await act(`continue-setup-${step.id}`, "continue");
  }
  await act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

  const play = (): PlayState => {
    const found = state().play;
    if (!found) throw new Error("No play state.");
    return found;
  };
  const open = () => state().offered.filter((o) => o.open);
  const offer = (match: (promptId: string) => boolean) => open().find((o) => match(o.promptId));
  const press = async (match: (promptId: string) => boolean) => {
    const found = offer(match);
    if (!found) throw new Error(`No such offer: ${open().map((o) => o.promptId)}`);
    await act(found.promptId, found.actionId);
  };
  const endsWith = (suffix: string) => (id: string) => id.endsWith(suffix);
  const towerVerb = (verb: string) => (id: string) =>
    id.startsWith("tower--") && id.endsWith(`--${verb}`);

  /** Rolls and ends turns until `until` holds. */
  const playOn = async (until: () => boolean) => {
    for (let guard = 0; guard < 600 && !until(); guard += 1) {
      const next = ["continue", "record", "done", "leave", "end-turn"]
        .map((id) => open().find((o) => o.actionId === id))
        .find((found) => found !== undefined);
      if (next) await act(next.promptId, next.actionId);
      else await settle(session);
    }
    if (!until()) throw new Error(`Never got there: ${open().map((o) => o.promptId)}`);
  };

  const battle = () =>
    (state().loops.stack.find((row) => row.loopId === "battle")?.local as
      | BattleLocal
      | undefined) ?? null;
  const view = () => projectShellView(state()).table?.battle ?? null;

  /** One round: Fight if asked, every standing hero attacks, Strike. */
  const fightRound = async () => {
    const fight = offer((id) => id.startsWith("battle-choose--") && id.endsWith("--fight"));
    if (fight) await act(fight.promptId, fight.actionId);
    for (const heroId of HEROES) {
      const attack = offer(
        (id) => id.startsWith(`battle-act--${heroId}--`) && id.endsWith("--attack"),
      );
      if (attack) await act(attack.promptId, attack.actionId);
    }
    const strike = offer((id) => id.startsWith("battle-strike--"));
    if (strike) await act(strike.promptId, strike.actionId);
  };

  /** Chapters 1 and 2 won by marking their quests done; the day's end closes each. */
  const toChapterThree = async () => {
    for (const [quests, next] of [
      [["herald", "ambush"], 2],
      [["barrow", "shrine"], 3],
    ] as const) {
      ensureQuests(play()).done.push(...quests);
      await playOn(() => tryChapters(play())?.current === next);
    }
  };

  const toLastStand = async (battleSeed: string) => {
    await session.applyTestSeed(battleSeed);
    const group = play().groups[0];
    if (!group) throw new Error("No group.");
    group.spaceId = "W-the-grass-sea";
    const enter = () =>
      open().find((o) => o.actionId === "enter" && o.promptId.split("--")[2] === "W-the-grass-sea");
    await playOn(() => enter() !== undefined);
    await press((id) => id === enter()?.promptId);
    await press(endsWith("--pick--quest"));
    await press(endsWith("--qopt--hold-the-gate"));
  };

  /** The Last Stand played to its end: won, every hero fallen, or walked away from. */
  const lastStand = async (how: "won" | "fallen" | "retreated") => {
    await toChapterThree();
    if (how === "won") {
      await toLastStand(`~test-battle:wounds=1+rolls=w+step=no${hpSeed(30)}`);
      await fightRound();
    } else if (how === "fallen") {
      await toLastStand(`~test-battle:rolls=llllllllllll+step=no${hpSeed(1)}`);
      for (let guard = 0; guard < 12 && battle() && !view()?.end; guard += 1) await fightRound();
    } else {
      await toLastStand(`~test-battle:rolls=l+step=no${hpSeed(30)}`);
      await press((id) => id.startsWith("battle-choose--") && id.endsWith("--retreat"));
      const cover = offer((id) => id.startsWith("battle-cover--") && id.endsWith("--no"));
      if (cover) await act(cover.promptId, cover.actionId);
    }
    await settle(session);
    const line = "last-stand.fight-won~vo-01";
    if (how === "won") {
      session.narrationEnded(line);
      await settle(session);
    }
  };

  const gate = () => {
    const found = play().content.board.spaces.find((s) => s.tower_adjacent);
    if (!found) throw new Error("The board has no space touching the Tower.");
    return found.id;
  };

  /** The first group walks up and enters the Tower on its next turn. */
  const enterTower = async () => {
    const group = play().groups[0];
    if (!group) throw new Error("No group.");
    group.spaceId = gate();
    const enter = (id: string) => id.startsWith("tower--") && id.endsWith("--enter");
    await playOn(() => offer(enter) !== undefined);
    await press(enter);
  };

  /** A test door to The Warden: every room below his cleared, and his battle's cards chosen. */
  const toWardenDoor = async (cards: string) => {
    await session.applyTestSeed(
      `~test-tower-warden~test-battle:rolls=llll+cards=${cards}${hpSeed(30)}`,
    );
    await enterTower();
  };

  /** The hit points each of his rounds' blows took. */
  const amounts = () =>
    (battle()?.battle.log ?? [])
      .filter((row) => row.kind === "round.result")
      .map((row) => row.data.amount);

  const restart = async () => {
    const autosave = store.getAutosave();
    if (!autosave) throw new Error("No autosave to continue.");
    await boot();
    session.rememberAutosave({ gameId: autosave.gameId, packId: autosave.packId, day: 1 });
    if (!(await session.resumeSession())) throw new Error("The save was not resumed.");
    await enterAgain(session, act);
    await act("continue-saved-game", "continue");
    for (const heroId of HEROES) {
      if (session.state().holdings[heroId] == null) await act("hero-hold", "take", { heroId });
    }
    for (let guard = 0; guard < 20 && session.state().screen === "piece-check"; guard += 1) {
      const offers = session.state().offered.filter((o) => o.open);
      const next =
        offers.find((o) => o.actionId === "turn-drums") ??
        offers.find((o) => o.actionId === "confirm");
      if (!next) break;
      await act(next.promptId, next.actionId);
    }
  };

  /** Opens The Warden's door if it is still shut, then fights. */
  const faceWarden = async () => {
    if (offer(towerVerb("open"))) await press(towerVerb("open"));
    await press(towerVerb("fight"));
  };

  return {
    faceWarden,
    session: () => session,
    store,
    play,
    act,
    offer,
    press,
    playOn,
    battle,
    view,
    towerVerb,
    fightRound,
    lastStand,
    toChapterThree,
    enterTower,
    toWardenDoor,
    amounts,
    restart,
  };
};

type Game = Awaited<ReturnType<typeof hostGame>>;

/** Opens The Warden's door and fights `rounds` rounds, giving each blow. */
const meetWarden = async (game: Game, rounds: number) => {
  await game.faceWarden();
  const atArrival = game.view()?.lastStand ?? null;
  for (let round = 0; round < rounds; round += 1) await game.fightRound();
  return { atArrival, amounts: game.amounts() };
};

const logOf = (game: Game) => ensureQuests(game.play()).log;

describe("#1146 victory, loss and skip at The Last Stand", () => {
  it.each([
    { opener: "a damaging", cards: "claw-1.claw-2", won: [SOFT_CLAW, CLAW] },
    { opener: "a harmless", cards: "howl.claw-1.claw-2", won: [0, SOFT_CLAW, CLAW] },
  ])("victory softens one blow after $opener opener", async ({ cards, won }) => {
    const game = await hostGame("ls-won");
    await game.lastStand("won");
    expect(logOf(game)).toContain("battle-won:last-stand");
    expect(ensureQuests(game.play()).done).toContain("last-stand");
    await game.toWardenDoor(cards);
    const met = await meetWarden(game, won.length);
    expect(met.atArrival).toEqual({ hitPointsOff: 3, opener: "coming" });
    expect(met.amounts).toEqual(won);
    expect(game.view()?.lastStand).toBeUndefined();
  });

  it.each([
    { opener: "a damaging", cards: "claw-1.claw-2", full: [CLAW, CLAW] },
    { opener: "a harmless", cards: "howl.claw-1.claw-2", full: [0, CLAW, CLAW] },
  ])("a fall at The Last Stand earns nothing, after $opener opener", async ({ cards, full }) => {
    const game = await hostGame("ls-fallen");
    await game.lastStand("fallen");
    expect(logOf(game)).toContain("battle-left:last-stand");
    expect(logOf(game)).not.toContain("battle-won:last-stand");
    expect(ensureQuests(game.play()).done).not.toContain("last-stand");
    // A retreat leaves the same log line; the tally says this was a fall.
    expect(ensureQuests(game.play()).battles).toEqual({ won: 0, retreated: 0, fallen: 1 });
    await game.toWardenDoor(cards);
    const met = await meetWarden(game, full.length);
    expect(met.atArrival).toBeNull();
    expect(met.amounts).toEqual(full);
  });

  it("walking away from The Last Stand earns nothing", async () => {
    const game = await hostGame("ls-left");
    await game.lastStand("retreated");
    expect(logOf(game)).toContain("battle-left:last-stand");
    expect(ensureQuests(game.play()).battles).toEqual({ won: 0, retreated: 1, fallen: 0 });
    await game.toWardenDoor("claw-1");
    expect(await meetWarden(game, 1)).toEqual({ atArrival: null, amounts: [CLAW] });
  });

  it.each([
    { opener: "a damaging", cards: "claw-1.claw-2", full: [CLAW, CLAW] },
    { opener: "a harmless", cards: "howl.claw-1.claw-2", full: [0, CLAW, CLAW] },
  ])("skipping The Last Stand earns nothing, after $opener opener", async ({ cards, full }) => {
    const game = await hostGame("ls-skip");
    await game.toChapterThree();
    await game.toWardenDoor(cards);
    const met = await meetWarden(game, full.length);
    expect(met.atArrival).toBeNull();
    expect(met.amounts).toEqual(full);
  });
});

describe("#1146 no second benefit", () => {
  it("a retreat from The Warden gives it up, and the return gets none", async () => {
    const game = await hostGame("ls-retreat");
    await game.lastStand("won");
    await game.toWardenDoor("claw-1.claw-2.sweep");
    await game.faceWarden();
    expect(game.view()?.lastStand?.opener).toBe("coming");
    await game.press((id) => id.startsWith("battle-choose--") && id.endsWith("--retreat"));
    const cover = game.offer((id) => id.startsWith("battle-cover--") && id.endsWith("--no"));
    if (cover) await game.act(cover.promptId, cover.actionId);
    await game.playOn(() => game.battle() === null);
    expect(towerRecordOf(game.play())?.standing).not.toEqual({});

    await game.session().applyTestSeed(`~test-battle:rolls=ll${hpSeed(30)}`);
    await game.enterTower();
    await game.faceWarden();
    expect(game.view()?.lastStand).toBeUndefined();
    await game.fightRound();
    // His deck lies as the retreat left it: the parting card was the first Claw.
    expect(game.amounts()).toEqual([CLAW]);
  });

  it("a restart and Continue keeps it waiting, and brings none back once spent", async () => {
    const game = await hostGame("ls-continue");
    await game.lastStand("won");
    await game.toWardenDoor("claw-1.claw-2");
    await game.faceWarden();
    await game.restart();
    expect(game.view()?.lastStand?.opener).toBe("coming");
    await game.fightRound();
    expect(game.amounts()).toEqual([SOFT_CLAW]);
    await game.restart();
    expect(game.view()?.lastStand).toBeUndefined();
    await game.fightRound();
    expect(game.amounts()).toEqual([SOFT_CLAW, CLAW]);
  });

  it("a log written before the change replays at full strength", async () => {
    const game = await hostGame("ls-replay");
    await game.lastStand("won");
    await game.toWardenDoor("claw-1.claw-2");
    const gameId = game.session().currentGameId();
    if (!gameId) throw new Error("No game id.");
    const checkpoint = game.store.lastCheckpoint(gameId);
    if (!checkpoint) throw new Error("No checkpoint.");
    await game.faceWarden();
    await game.fightRound();
    expect(game.amounts()).toEqual([SOFT_CLAW]);

    const events = game.store
      .listEvents(gameId, checkpoint.afterEventSeq)
      .filter((row) => row.kind === "shell")
      .map((row) => parseHostPayload("shell", row.payload).event);
    expect(events.length).toBeGreaterThan(0);
    // The save as the engine before this one wrote it, which must still load.
    const saved = JSON.parse(checkpoint.stateJson) as Record<string, unknown>;
    const replay = (engine: string, upTo = events): ShellState =>
      upTo.reduce(
        (state, event) => stepLoggedEvent(state, event, engine).state,
        parseShellCheckpoint({ ...structuredClone(saved), version: engine }),
      );
    const fight = (state: ShellState) =>
      (state.loops.stack.find((row) => row.loopId === "battle")?.local as BattleLocal | undefined)
        ?.battle;
    const blows = (state: ShellState) =>
      fight(state)
        ?.log.filter((row) => row.kind === "round.result")
        .map((row) => row.data.amount);
    expect(blows(replay(SHELL_ENGINE_VERSION))).toEqual([SOFT_CLAW]);
    expect(blows(replay("0.0.0-strike"))).toEqual([CLAW]);
    // That engine had Strike: its picks alone must not resolve the round.
    const strikeAt = events.findIndex((e) => JSON.stringify(e).includes("battle-strike--"));
    expect(strikeAt).toBeGreaterThan(0);
    const picked = replay("0.0.0-strike", events.slice(0, strikeAt));
    expect(fight(picked)?.node).toBe("strike");
    expect(blows(picked)).toEqual([]);
  });
});

describe("#1146 every Tower room and stair guard stays", () => {
  /** Walks the whole Tower to The Warden's door, noting each fight on the way. */
  const climbTower = async (game: Game) => {
    await game.session().applyTestSeed(`~test-tower-open${hpSeed(30)}`);
    await game.enterTower();
    const dealt = structuredClone(towerRecordOf(game.play())?.levels);
    const clearedAtEntry = [...(towerRecordOf(game.play())?.cleared ?? [])];
    const fights: string[] = [];
    for (let guard = 0; guard < 80 && !game.offer(game.towerVerb("fight")); guard += 1) {
      if (game.battle()) {
        const record = towerRecordOf(game.play());
        const foe = game.battle();
        fights.push(
          `${record?.levels.flat().length}:${record?.cleared.length}:${foe?.foeName}:${foe?.battle.foe.level}`,
        );
        for (let turns = 0; turns < 6 && game.battle(); turns += 1) await game.fightRound();
        continue;
      }
      // A sprung trap waits for Continue; a shut door for Open; a beaten stair guard for Climb.
      const next = ["continue", "open", "climb"]
        .map((verb) => game.offer(game.towerVerb(verb)))
        .find((found) => found !== undefined);
      if (next) {
        await game.session().applyTestSeed("~test-battle:wounds=1+rolls=w+step=no");
        await game.act(next.promptId, next.actionId);
        continue;
      }
      await game.playOn(() =>
        Boolean(
          game.battle() ||
            game.offer(game.towerVerb("continue")) ||
            game.offer(game.towerVerb("open")) ||
            game.offer(game.towerVerb("climb")) ||
            game.offer(game.towerVerb("fight")),
        ),
      );
    }
    const record = towerRecordOf(game.play());
    return {
      dealt,
      clearedAtEntry,
      fights,
      cleared: [...(record?.cleared ?? [])].sort(),
    };
  };

  it("deals and fights the same Tower with the reward as without it", async () => {
    const won = await hostGame("ls-tower");
    await won.lastStand("won");
    const skipped = await hostGame("ls-tower");
    await skipped.toChapterThree();

    const withReward = await climbTower(won);
    const without = await climbTower(skipped);
    expect(withReward).toEqual(without);
    expect(withReward.clearedAtEntry).toEqual([]);

    const rooms = (withReward.dealt ?? []).flatMap((level, at) =>
      level.map((kind, room) => ({ key: `${at}-${room}`, kind })),
    );
    expect(withReward.cleared).toEqual(
      rooms
        .filter((room) => room.kind !== "warden")
        .map((room) => room.key)
        .sort(),
    );
    expect(rooms.filter((room) => room.kind === "stair_guard")).toHaveLength(2);
    expect(withReward.fights.length).toBeGreaterThanOrEqual(
      rooms.filter((room) => room.kind === "guard" || room.kind === "stair_guard").length,
    );
    // And the door at the top is still his, softened for the winners alone.
    await won.session().applyTestSeed("~test-battle:rolls=l+cards=claw-1");
    await won.press(won.towerVerb("fight"));
    expect(won.view()?.lastStand?.opener).toBe("coming");
    await skipped.press(skipped.towerVerb("fight"));
    expect(skipped.view()?.lastStand).toBeUndefined();
  });
});
