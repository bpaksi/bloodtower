import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { autosave, checkpoints } from "../../server/db/schema.ts";
import {
  enterWithoutTower,
  enterWithTower,
  finishPieceCheck,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, actByAction, deviceMain, pressBetween } from "./support/device.ts";

/**
 * MEC-030 (#1421) the Ruins through the real host. No shipped pack has one, so a test seed opens a
 * fixture at Utar's Barrows (`~test-quest:`). Time runs on the host's fake wait clock.
 */

const BARROW = "E-utars-barrows";
const HERO = "hero-a";
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;

const seedFor = (tag: string, quest: string, extra = "") =>
  `${tag}~test-event:none~test-at:${BARROW}~test-quest:${BARROW}=${quest}` +
  `~test-gold:${HERO}=30~test-hp:${HERO}=20/20${extra}`;

type Host = Awaited<ReturnType<typeof startAcceptanceHost>>;
type Game = { session: Host; pad: Page; board: Page; close: () => Promise<void> };

const grantWakeLock = async (page: Page) => {
  await page.addInitScript(() => {
    const lock = {
      request: async () => ({
        released: false,
        release: async () => {},
        addEventListener: () => {},
      }),
    };
    Object.defineProperty(navigator, "wakeLock", { configurable: true, get: () => lock });
  });
};

const openTable = async (
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  databasePath: string,
): Promise<Game> => {
  const session = await startAcceptanceHost(testInfo, {
    seed,
    databasePath,
    lanHost: () => "192.0.2.10",
    seatTogether: true,
    fakeWait: true,
  });
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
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

const startGame = async (
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  databasePath: string,
  tower = false,
): Promise<Game> => {
  const game = await openTable(browser, testInfo, seed, databasePath);
  const { pad, board, session } = game;
  await (tower ? enterWithTower(pad) : enterWithoutTower(pad));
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
  return game;
};

/** Saves and stops, then continues the same game on a new host over the same database. */
const quitAndResume = async (
  game: Game,
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  databasePath: string,
): Promise<Game> => {
  await game.pad.locator('[data-action="menu"]').click();
  await game.pad.locator('button[data-gear-item="save-and-quit"]').click();
  await game.pad.locator("[data-menu]").getByRole("button", { name: "Stop for tonight" }).click();
  await expect(deviceMain(game.pad)).toHaveAttribute("data-screen", "session", { timeout: 30_000 });
  await game.close();
  const next = await openTable(browser, testInfo, seed, databasePath);
  await act(next.pad, "continue-saved-game", "continue");
  await holdHeroesFromTest(next.pad, [HERO]);
  await finishPieceCheck(next.pad);
  await expect(deviceMain(next.pad)).toHaveAttribute("data-screen", "play", { timeout: 30_000 });
  return next;
};

type SavedQuests = { flags: string[]; log: string[]; items: Record<string, string[]> };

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

const shoot = async (testInfo: TestInfo, name: string, game: Game) => {
  await game.board.screenshot({ path: testInfo.outputPath(`${name}-tv.png`) });
  await game.pad.screenshot({ path: testInfo.outputPath(`${name}-ipad.png`) });
};

const enterQuest = async (game: Game) => {
  await actByAction(game.pad, "enter");
  const quest = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  await expect(quest).toBeEnabled({ timeout: 20_000 });
  await quest.click();
  await expect(game.board.locator("[data-ruins]")).toBeVisible({ timeout: 20_000 });
};

const ruins = (board: Page) => board.locator("[data-ruins]");

/** One ruins press, acknowledged by the host. */
const ruinsPress = async (pad: Page, kind: string) => {
  const button = deviceMain(pad).locator(`[data-ruins-press="${kind}"]`);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${kind} has no prompt id.`);
  await act(pad, promptId, "ruins");
};

/** Runs the fake clock until `done` shows: the camp's change and result beats move on alone. */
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

/** Plays the day round until Enter is offered at this space again. */
const untilEnterOffered = async (game: Game) => {
  const enter = deviceMain(game.pad).locator('button[data-action-id="enter"]:enabled');
  await expect
    .poll(
      async () => {
        if ((await enter.count()) > 0) return true;
        const presses = { actions: ["continue", "record", "done", "end-turn"] };
        if (!(await pressBetween(game.pad, presses))) game.session.waitClock?.advance(4_100);
        return false;
      },
      { timeout: 90_000, intervals: [300] },
    )
    .toBe(true);
};

const state = (board: Page, view: string) =>
  board.locator(`[data-ruins][data-ruins-state="${view}"]`);

/** Waits out the TV's beat until the ruins show `view`. */
const until = (game: Game, view: string) =>
  tickUntil(game, async () => (await state(game.board, view).count()) > 0);

/** Searches every point. A hazard is paid and waited out; a pit takes the one hero. */
const searchAll = async (game: Game, points = ["statue", "altar", "well", "arch"]) => {
  for (const point of points) {
    await ruinsPress(game.pad, `search-${point}`);
    const victim = deviceMain(game.pad).locator(`[data-ruins-press="hero-${HERO}"]`);
    const searched = game.board.locator(`[data-ruins-point="${point}"][data-searched]`);
    await expect
      .poll(async () => (await searched.count()) + (await victim.count()), { timeout: 20_000 })
      .toBeGreaterThan(0);
    if ((await victim.count()) > 0) await ruinsPress(game.pad, `hero-${HERO}`);
    await until(game, "ruins");
  }
};

const answer = async (game: Game, presses: string[]) => {
  await ruinsPress(game.pad, "try");
  for (const press of presses) await ruinsPress(game.pad, press);
  await ruinsPress(game.pad, "submit");
};

const RIGHT = ["dial-0-moon", "dial-1-yew", "dial-2-stag"];
const WRONG = ["dial-0-sun", "dial-1-yew", "dial-2-stag"];

test("evidence is gathered and kept, and the right name opens the vault", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const seed = seedFor("ruins-names-run", "ruins-names");
  const databasePath = testInfo.outputPath("ruins.db");
  let game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    await expect(game.board.locator("[data-ruins-tries]")).toHaveAttribute("data-ruins-tries", "3");
    await shoot(testInfo, "ruins-1-open", game);
    await searchAll(game);
    const clues = () => game.board.locator('[data-ruins-evidence="clue"]');
    await expect(clues()).toHaveCount(3);
    await shoot(testInfo, "ruins-2-evidence", game);

    await answer(game, ["name-aldric"]);
    await expect(state(game.board, "wrong")).toBeVisible();
    await expect(game.board.locator('[data-ruins-tries="2"]')).toBeVisible();
    await until(game, "ruins");
    await ruinsPress(game.pad, "leave");
    await expect(ruins(game.board)).toHaveCount(0, { timeout: 20_000 });

    game = await quitAndResume(game, browser, testInfo, seed, databasePath);
    await untilEnterOffered(game);
    await enterQuest(game);
    await expect(clues()).toHaveCount(3);
    await expect(game.board.locator('[data-ruins-tries="2"]')).toBeVisible();

    await answer(game, ["name-corvin"]);
    await until(game, "pick");
    await ruinsPress(game.pad, `hero-${HERO}`);
    await expect(ruins(game.board)).toHaveCount(0, { timeout: 20_000 });
    expect(savedQuests(databasePath).items[HERO]).toContain("signet");
  } finally {
    await game.close();
  }
});

test("Stealth gives a clue, a hint costs blood, and a third wrong answer ends the visit", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("penalty.db");
  const seed = seedFor("ruins-dials-run", "ruins-dials", `~test-advantages:${HERO}=1`);
  const game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    await expect(game.board.locator('[data-ruins-evidence="extra"]')).toContainText(
      "the first ring was turned to the moon",
    );
    await ruinsPress(game.pad, "hint");
    await expect(game.board.locator('[data-ruins-evidence="hint"]')).toHaveCount(1);
    await shoot(testInfo, "ruins-3-hint", game);
    for (let wrong = 0; wrong < 2; wrong += 1) {
      await answer(game, WRONG);
      await until(game, "ruins");
    }
    await answer(game, WRONG);
    await until(game, "corrupt");
    await ruinsPress(game.pad, `hero-${HERO}`);
    await expect(ruins(game.board)).toHaveCount(0, { timeout: 20_000 });
    expect(savedQuests(databasePath).log.some((row) => row.startsWith("item:"))).toBe(false);
  } finally {
    await game.close();
  }
});

test("without a Tower the right dials open the vault on the TV alone", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("quiet.db");
  const game = await startGame(
    browser,
    testInfo,
    seedFor("ruins-quiet", "ruins-vault"),
    databasePath,
  );
  try {
    await enterQuest(game);
    await answer(game, RIGHT);
    await expect(state(game.board, "open")).toBeVisible();
    await until(game, "pick");
    await ruinsPress(game.pad, `hero-${HERO}`);
    await expect(ruins(game.board)).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await game.close();
  }
});

test("the vault is woken on a press and turned back on the next", async ({ browser }, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("vault.db");
  const game = await startGame(
    browser,
    testInfo,
    seedFor("ruins-vault-run", "ruins-vault"),
    databasePath,
    true,
  );
  try {
    await enterQuest(game);
    await answer(game, RIGHT);
    await until(game, "pick");
    await ruinsPress(game.pad, `hero-${HERO}`);
    await expect(state(game.board, "wake")).toBeVisible({ timeout: 20_000 });
    await ruinsPress(game.pad, "wake");
    await expect(game.board.locator('[data-ruins-drum][data-state="turned"]')).toHaveCount(2, {
      timeout: 30_000,
    });
    await shoot(testInfo, "ruins-4-woken", game);
    await ruinsPress(game.pad, "turn-back");
    await expect(ruins(game.board)).toHaveCount(0, { timeout: 30_000 });
  } finally {
    await game.close();
  }
});

test("the longest evidence the pack lint allows all shows on the TV", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("long.db");
  const seed = seedFor("ruins-long-run", "ruins-long", `~test-advantages:${HERO}=1`);
  const game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    const hints = game.board.locator('[data-ruins-evidence="hint"]');
    const hidden = () =>
      game.board
        .locator(".bt-ruins-evidence")
        .evaluate((box) => box.scrollHeight - box.clientHeight);
    // The most the board can hold: every hint bought first, then all clues but one.
    for (const name of ["Brenna", "Dunna", "Edric", "Fenna"]) {
      await ruinsPress(game.pad, "hint");
      await expect(hints).toContainText(`It is not ${name}.`);
    }
    await searchAll(game, ["statue", "altar", "well", "arch"]);
    await shoot(testInfo, "ruins-5-long-hints", game);
    expect(await hidden()).toBeLessThanOrEqual(0);
    await searchAll(game, ["stair"]);
    // Every clue is found, so the hints say nothing more.
    await expect(hints).toHaveCount(0);
    await expect(game.board.locator("[data-ruins-evidence]")).toHaveCount(6);
    await shoot(testInfo, "ruins-6-long", game);
    expect(await hidden()).toBeLessThanOrEqual(0);
  } finally {
    await game.close();
  }
});
