import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { TOMB_TUNING } from "../../engine/loops/tomb/fixtures.ts";
import { buildTomb, DIRECTIONS, type Direction } from "../../engine/loops/tomb/layout.ts";
import { openDatabase } from "../../server/db/client.ts";
import { autosave, checkpoints } from "../../server/db/schema.ts";
import {
  enterWithoutTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { grantWakeLock, quitToSession, strikeIfAsked } from "./support/battle.ts";
import { act, actOn, deviceMain, pressBetween } from "./support/device.ts";
import { fetchHostErrorReport } from "./support/hostErrors.ts";
import {
  SANDBOX_FLAGS,
  SANDBOX_ITEMS,
  SANDBOX_QUESTS,
  type SandboxQuestId,
  sandboxPacks,
} from "./support/sandbox.ts";

/**
 * #1425: all six dungeon types of one story, through the real host, with no Tower (DEC-305). The
 * sandbox pack (`support/sandbox.ts`) places them; the test moves the party from one to the next on
 * the host's test door (`~test-at:`) instead of walking the days between. Each dungeon is quit and
 * continued from inside (DEC-151, DEC-675), and what the first five leave behind opens the sixth.
 */

const HERO = "hero-a";
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;
/** The next fight has a foe of `wounds` heads, and its round is won. */
const winning = (wounds: number) => `~test-battle:wounds=${wounds}+rolls=w`;

type Kind = (typeof SANDBOX_QUESTS)[number]["type"];

/** What each type puts on the TV and on the iPad. No two share either. */
const SCENES: Record<Kind, { tv: string; ipad: string }> = {
  tomb: { tv: "data-tomb", ipad: "data-tomb-press" },
  cave: { tv: "data-cave", ipad: "data-cave-press" },
  encampment: { tv: "data-camp", ipad: "data-camp-press" },
  ruins: { tv: "data-ruins", ipad: "data-ruins-press" },
  shrine: { tv: "data-shrine", ipad: "data-shrine-press" },
  fortress: { tv: "data-fortress", ipad: "data-fortress-press" },
};

const questOf = (id: SandboxQuestId) => {
  const quest = SANDBOX_QUESTS.find((row) => row.id === id);
  if (!quest) throw new Error(`The sandbox has no quest ${id}.`);
  return quest;
};

type Host = Awaited<ReturnType<typeof startAcceptanceHost>>;
type Game = { session: Host; pad: Page; board: Page; close: () => Promise<void> };
type Run = {
  browser: Browser;
  testInfo: TestInfo;
  seed: string;
  packsDir: string;
  databasePath: string;
};

const openTable = async (run: Run): Promise<Game> => {
  const session = await startAcceptanceHost(run.testInfo, {
    seed: run.seed,
    packsDir: run.packsDir,
    databasePath: run.databasePath,
    lanHost: () => "192.0.2.10",
    seatTogether: true,
    fakeWait: true,
  });
  const context = await run.browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  await board.setViewportSize(BOARD_SIZE);
  await board.goto("/board");
  await installSessionSocketHook(pad);
  await grantWakeLock(pad);
  await pad.goto(`/join?code=${session.host.joinCode}`);
  return {
    session,
    pad,
    board,
    close: async () => {
      await context.close();
      await session.host.close();
    },
  };
};

/**
 * DEC-304, DEC-305: a table that plays without the Tower is sent nothing for it. A command tried on
 * an unlinked Tower is logged as a failure, so the host's error list is read too.
 */
const expectNoTower = async (game: Game) => {
  const { groups } = await fetchHostErrorReport(game.session.host.port);
  expect(groups.filter((group) => group.level === "error")).toEqual([]);
  expect(game.session.tower.sent()).toEqual([]);
};

const startGame = async (run: Run): Promise<Game> => {
  const game = await openTable(run);
  const { pad, board, session } = game;
  await enterWithoutTower(pad);
  await act(pad, "continue-pick-story-test", "continue");
  await pad
    .locator('button[data-setting="party-size"][data-option="n-1"][data-action="set"]')
    .click();
  await expect(pad.locator('.bt-pick[data-setting="hints"]')).toBeVisible();
  await act(pad, "continue-game-settings", "continue");
  await holdHeroesFromTest(pad, [HERO]);
  await act(pad, "continue-claim-heroes", "continue");
  for (const id of SETUP_IDS) {
    await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
    if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
    await act(pad, `continue-setup-${id}`, "continue");
  }
  await act(pad, "skip-opening", "skip");
  await passChapterCard(pad, session.waitClock);
  await expect(board.locator("#band [data-days-left]")).toBeVisible({ timeout: 20_000 });
  await expect(board.locator("[data-waiting]")).toHaveText(/is choosing/, { timeout: 20_000 });
  // #1481: the pack names its own quests in the TV's leads.
  await expect(board.locator('[data-lead="prince-fortress"]').first()).toContainText(
    questOf("prince-fortress").label,
  );
  return game;
};

/** Saves and stops from where the table is, then continues on a new host over the same database. */
const quitAndContinue = async (game: Game, run: Run): Promise<Game> => {
  await expectNoTower(game);
  await quitToSession(game.pad);
  await game.close();
  const next = await openTable(run);
  await act(next.pad, "continue-saved-game", "continue");
  await holdHeroesFromTest(next.pad, [HERO]);
  await finishPieceCheck(next.pad);
  await expect(deviceMain(next.pad)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
  return next;
};

type SavedQuests = { flags: string[]; done: string[]; items: Record<string, string[]> };

/** The quest store of the newest checkpoint of the running game. */
const savedQuests = (databasePath: string): SavedQuests => {
  const opened = openDatabase(databasePath);
  try {
    const gameId = opened.db.select().from(autosave).all()[0]?.gameId;
    const newest = opened.db
      .select()
      .from(checkpoints)
      .all()
      .filter((row) => row.gameId === gameId)
      .sort((a, b) => b.id - a.id)[0];
    if (!newest) throw new Error("The game has no checkpoint.");
    const state = JSON.parse(newest.stateJson) as { quests?: SavedQuests };
    if (!state.quests) throw new Error("The checkpoint holds no quests.");
    return state.quests;
  } finally {
    opened.close();
  }
};

/** Runs the fake clock until `done` shows: a dungeon's own beats move on alone. */
const tickUntil = async (game: Game, done: () => Promise<boolean>) => {
  await expect
    .poll(
      async () => {
        if (await done()) return true;
        game.session.waitClock?.advance(4_100);
        return false;
      },
      { timeout: 30_000, intervals: [300] },
    )
    .toBe(true);
};

const shows = (game: Game, selector: string) =>
  tickUntil(game, async () => (await game.board.locator(selector).count()) > 0);

/** An Enter for this space: it names the space, so one left from where the party was does not count. */
const enterAt = (pad: Page, space: string) =>
  deviceMain(pad).locator(
    `button[data-action-id="enter"][data-prompt-id*="--${space}"]:not([disabled])`,
  );

/** Presses what moves the table on (never a dungeon's own buttons) until `ready`. */
const playOn = async (game: Game, ready: () => Promise<boolean>) => {
  await expect
    .poll(
      async () => {
        if (await ready()) return true;
        const presses = { actions: ["continue", "record", "done", "leave", "end-turn"] };
        if (!(await pressBetween(game.pad, presses))) game.session.waitClock?.advance(4_100);
        return false;
      },
      { timeout: 90_000, intervals: [300] },
    )
    .toBe(true);
};

/**
 * Puts the party on the quest's space. It waits for the move view, so no building is open behind it.
 * The test door moves the party but offers nothing new, so the turn ends until Enter is offered for
 * that space.
 */
const goTo = async (game: Game, id: SandboxQuestId) => {
  const { space } = questOf(id);
  const endTurn = deviceMain(game.pad).locator('button[data-action-id="end-turn"]:enabled');
  await playOn(game, async () => (await endTurn.count()) > 0);
  await game.session.host.applyTestSeed(`~test-at:${space}`);
  await playOn(game, async () => (await enterAt(game.pad, space).count()) > 0);
};

/** The dungeon on screen is this quest's, with its own TV scene and iPad controls and no other's. */
const expectDungeon = async (game: Game, id: SandboxQuestId) => {
  const { type } = questOf(id);
  const own = SCENES[type];
  await expect(game.board.locator(`[${own.tv}="${id}"]`)).toBeVisible({ timeout: 30_000 });
  await expect(deviceMain(game.pad).locator(`[${own.ipad}]`).first()).toBeVisible({
    timeout: 20_000,
  });
  for (const [other, scene] of Object.entries(SCENES)) {
    if (other === type) continue;
    await expect(game.board.locator(`[${scene.tv}]`), `${id}: no ${other} on TV`).toHaveCount(0);
    await expect(
      deviceMain(game.pad).locator(`[${scene.ipad}]`),
      `${id}: no ${other} on iPad`,
    ).toHaveCount(0);
  }
};

const enterDungeon = async (game: Game, id: SandboxQuestId) => {
  await goTo(game, id);
  await actOn(game.pad, enterAt(game.pad, questOf(id).space).first());
  // Enter goes straight down, or first asks what the party came for.
  const quest = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  const scene = game.board.locator(`[${SCENES[questOf(id).type].tv}]`);
  await expect
    .poll(async () => (await quest.count()) + (await scene.count()), { timeout: 20_000 })
    .toBeGreaterThan(0);
  if ((await scene.count()) === 0) await quest.click();
  await expectDungeon(game, id);
};

/** One dungeon press, acknowledged by the host. */
const press = async (game: Game, kind: Kind, value: string) => {
  const button = deviceMain(game.pad).locator(`[${SCENES[kind].ipad}="${value}"]`);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${value} has no prompt id.`);
  // The camp's loop names its presses "camp"; the others share their type's name.
  await act(game.pad, promptId, kind === "encampment" ? "camp" : kind);
};

const left = async (game: Game, kind: Kind) => {
  await expect(game.board.locator(`[${SCENES[kind].tv}]`)).toHaveCount(0, { timeout: 20_000 });
};

const pressBattle = async (pad: Page, suffix: string) => {
  const button = deviceMain(pad).locator(
    `button[data-action-id="battle"][data-prompt-id$="${suffix}"]`,
  );
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${suffix} has no prompt id.`);
  await act(pad, promptId, "battle");
};

/** Fights the dungeon's battle in one won round, then waits for its prize pick. */
const winBattle = async (game: Game, kind: "cave" | "fortress") => {
  // Tick only until the dungeon leaves the TV for the fight: the fast clock would otherwise run the
  // fight out while its first hint is still being read.
  await tickUntil(game, async () => (await game.board.locator(`[data-${kind}]`).count()) === 0);
  const offered = (suffix: string) =>
    deviceMain(game.pad).locator(`button[data-action-id="battle"][data-prompt-id$="${suffix}"]`);
  const attack = `${HERO}--r1--attack`;
  await expect(offered("--fight").or(offered(attack)).first()).toBeEnabled({ timeout: 40_000 });
  if ((await offered("--fight").count()) > 0) await pressBattle(game.pad, "--fight");
  await pressBattle(game.pad, attack);
  await strikeIfAsked(game);
  await shows(game, `[data-${kind}-state="pick"]`);
};

/** The TV and the iPad as they stand, kept with the run's results. */
const shoot = async (testInfo: TestInfo, name: string, game: Game) => {
  await game.board.screenshot({ path: testInfo.outputPath(`${name}-tv.png`) });
  await game.pad.screenshot({ path: testInfo.outputPath(`${name}-ipad.png`) });
};

/** The first seed whose Tomb has an empty room behind an entrance corridor, so it tells a story. */
const emptyRoomSeed = (tail: string): { seed: string; way: Direction } => {
  for (let at = 0; at < 20_000; at += 1) {
    const seed = `sandbox-${at}${tail}`;
    const tomb = buildTomb({
      seed: `${seed}${TEST_SEAT_TOGETHER}:tomb:prince-tomb`,
      tuning: TOMB_TUNING,
    });
    const way = DIRECTIONS.find((direction) => {
      const door = tomb.rooms[0]?.doors[direction];
      return typeof door === "number" && tomb.rooms[door]?.kind === "nothing";
    });
    if (way) return { seed, way };
  }
  throw new Error("No seed builds a tomb with an empty room by the entrance.");
};

test.describe("The dungeon sandbox", { tag: "@ipad-only" }, () => {
  let packs: Awaited<ReturnType<typeof sandboxPacks>>;
  test.beforeAll(async () => {
    packs = await sandboxPacks();
  });
  test.afterAll(() => packs?.remove());

  test("#1425: six dungeons play apart, keep their place, and open the last one", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const { seed, way } = emptyRoomSeed(
      `~test-event:none~test-at:${questOf("prince-fortress").space}` +
        `~test-gold:${HERO}=40~test-hp:${HERO}=20/20`,
    );
    const run: Run = {
      browser,
      testInfo,
      seed,
      packsDir: packs.packsDir,
      databasePath: testInfo.outputPath("sandbox.db"),
    };
    let game = await startGame(run);
    const resume = async (id: SandboxQuestId) => {
      game = await quitAndContinue(game, run);
      await expectDungeon(game, id);
    };
    const keys = () => deviceMain(game.pad).locator('[data-fortress-press^="key-"]');
    const position = (id: string) => game.board.locator(`[data-fortress-position="${id}"]`);
    try {
      await test.step("the Fortress offers no key before the others are played", async () => {
        await enterDungeon(game, "prince-fortress");
        // Five positions and the Main Gate.
        await expect(game.board.locator(".bt-fortress-position")).toHaveCount(6);
        await expect(keys()).toHaveCount(0);
        await shoot(testInfo, "0-fortress-shut", game);
        await press(game, "fortress", "leave");
        await left(game, "fortress");
      });

      await test.step("Tomb: an empty room tells of the prince", async () => {
        await enterDungeon(game, "prince-tomb");
        const bold = deviceMain(game.pad).locator(
          `[data-corridor="${way}"] [data-tomb-press="bold"]`,
        );
        await expect(bold).toBeEnabled({ timeout: 20_000 });
        const promptId = await bold.getAttribute("data-prompt-id");
        if (!promptId) throw new Error("Bold has no prompt id.");
        await act(game.pad, promptId, "tomb");
        await expect(game.board.locator('[data-tomb-line="discovery"]')).toContainText(
          "Small bare footprints",
          { timeout: 20_000 },
        );
        await shows(game, '[data-tomb-state="corridors"]');
        const rooms = await game.board.locator("[data-room]").count();
        expect(rooms).toBeGreaterThan(1);
        await shoot(testInfo, "1-tomb", game);
        await resume("prince-tomb");
        await expect(game.board.locator("[data-room]")).toHaveCount(rooms);
        expect(savedQuests(run.databasePath).flags).toContain(SANDBOX_FLAGS.tracks);
        await press(game, "tomb", "leave");
        await left(game, "tomb");
      });

      await test.step("Cave: the beast is tracked and killed", async () => {
        await enterDungeon(game, "prince-cave");
        await press(game, "cave", "track");
        const scent = () => game.board.locator("[data-cave-scent]");
        await expect(scent()).toContainText("Scent 1 of 6.");
        const tracks = () =>
          game.board
            .locator("[data-cave-chamber][data-tracks]")
            .evaluateAll((all) => all.map((one) => one.getAttribute("data-cave-chamber")));
        const seen = await tracks();
        await shoot(testInfo, "2-cave", game);
        await resume("prince-cave");
        await expect(scent()).toContainText("Scent 1 of 6.");
        expect(await tracks()).toEqual(seen);
        // Two heads: a lured creature loses one to the party's first cut, and the round takes the other.
        await game.session.host.applyTestSeed(winning(2));
        // Three lures at most: the creature comes to the bait, or the Scent is full.
        for (let round = 0; round < 3; round += 1) {
          if ((await game.board.locator('[data-cave-state="cave"]').count()) === 0) break;
          await press(game, "cave", "lure");
          const lured = Math.min(6, 1 + (round + 1) * 2);
          await expect(
            game.board.locator(`[data-cave-state="found"], [data-cave-scent="${lured}"]`),
          ).not.toHaveCount(0);
        }
        await winBattle(game, "cave");
        await press(game, "cave", `hero-${HERO}`);
        await left(game, "cave");
        expect(savedQuests(run.databasePath).flags).toContain(SANDBOX_FLAGS.beast);
      });

      await test.step("Encampment: the guard's news is bought", async () => {
        await enterDungeon(game, "prince-camp");
        await press(game, "encampment", "choice-news");
        const temper = () => game.board.locator('[data-camp] [data-camp-temper="1"]');
        await expect(temper()).toBeVisible();
        const news = () => deviceMain(game.pad).locator('[data-camp-choice="news"]');
        await expect(news()).toHaveCount(0);
        await shoot(testInfo, "3-encampment", game);
        await resume("prince-camp");
        await expect(temper()).toBeVisible();
        await expect(news()).toHaveCount(0);
        // #1481: the prize under the fire reads by the pack's own name.
        await expect(game.board.locator("[data-camp]")).toContainText(
          SANDBOX_ITEMS["prince-camp"].label,
        );
        await press(game, "encampment", "choice-writ");
        await press(game, "encampment", `pick-${HERO}`);
        await left(game, "encampment");
        expect(savedQuests(run.databasePath).flags).toContain(SANDBOX_FLAGS.guards);
      });

      await test.step("Ruins: the captor is named and the sigil taken", async () => {
        await enterDungeon(game, "prince-ruins");
        const evidence = () => game.board.locator('[data-ruins-evidence="clue"]');
        for (const point of ["statue", "well", "arch"]) {
          await press(game, "ruins", `search-${point}`);
          const victim = deviceMain(game.pad).locator(`[data-ruins-press="hero-${HERO}"]`);
          const searched = game.board.locator(`[data-ruins-point="${point}"][data-searched]`);
          await expect
            .poll(async () => (await searched.count()) + (await victim.count()), {
              timeout: 20_000,
            })
            .toBeGreaterThan(0);
          if ((await victim.count()) > 0) await press(game, "ruins", `hero-${HERO}`);
          await shows(game, '[data-ruins-state="ruins"]');
        }
        await expect(evidence()).toHaveCount(2);
        await shoot(testInfo, "4-ruins", game);
        await resume("prince-ruins");
        await expect(evidence()).toHaveCount(2);
        await press(game, "ruins", "try");
        await press(game, "ruins", "name-uncle");
        await press(game, "ruins", "submit");
        await shows(game, '[data-ruins-state="pick"]');
        await press(game, "ruins", `hero-${HERO}`);
        // The story names a drum to wake; with no Tower that is never offered (DEC-305).
        await left(game, "ruins");
        expect(savedQuests(run.databasePath).items[HERO]).toContain(
          SANDBOX_ITEMS["prince-ruins"].id,
        );
      });

      await test.step("Shrine: the Ruins' sigil lights the Sun Altar", async () => {
        await enterDungeon(game, "prince-shrine");
        const sun = () => game.board.locator('[data-shrine-altar="sun"]');
        await expect(sun()).toContainText(`Give up: ${SANDBOX_ITEMS["prince-ruins"].label}`);
        await press(game, "shrine", "altar-sun");
        await press(game, "shrine", "offer");
        await expect(sun()).toHaveAttribute("data-state", "lit");
        await shows(game, '[data-shrine-state="altars"]');
        await shoot(testInfo, "5-shrine", game);
        await resume("prince-shrine");
        await expect(sun()).toHaveAttribute("data-state", "lit");
        const saved = savedQuests(run.databasePath);
        expect(saved.flags).toContain(SANDBOX_FLAGS.sigil);
        expect(saved.items[HERO]).not.toContain(SANDBOX_ITEMS["prince-ruins"].id);
        await press(game, "shrine", "altar-vigil");
        await press(game, "shrine", "offer");
        await shows(game, '[data-shrine-state="pick"]');
        await press(game, "shrine", `hero-${HERO}`);
        await left(game, "shrine");
      });

      await test.step("Fortress: what the others left opens every outer wall", async () => {
        await enterDungeon(game, "prince-fortress");
        await expect(keys()).toHaveCount(4);
        await shoot(testInfo, "6-fortress-open", game);
        await press(game, "fortress", "key-yard");
        await expect(position("yard")).toHaveAttribute("data-state", "key");
        await shows(game, '[data-fortress-state="fortress"]');
        await resume("prince-fortress");
        await expect(position("yard")).toHaveAttribute("data-state", "key");
        await expect(keys()).toHaveCount(3);
        for (const id of ["watch", "stores", "sick"]) {
          await press(game, "fortress", `key-${id}`);
          await expect(position(id)).toHaveAttribute("data-state", "key");
          await shows(game, '[data-fortress-state="fortress"]');
        }
        await expect(game.board.locator("[data-fortress-benefit]")).toHaveCount(0);
        await shoot(testInfo, "7-fortress-keys", game);
        await game.session.host.applyTestSeed(winning(1));
        await press(game, "fortress", "rush");
        await winBattle(game, "fortress");
        await press(game, "fortress", `hero-${HERO}`);
        await left(game, "fortress");
      });

      const saved = savedQuests(run.databasePath);
      for (const id of ["prince-cave", "prince-camp", "prince-ruins", "prince-shrine"]) {
        expect(saved.done).toContain(id);
      }
      expect(saved.items[HERO]).toContain(SANDBOX_ITEMS["prince-fortress"].id);
      await expectNoTower(game);
    } finally {
      await game.close();
    }
  });
});
