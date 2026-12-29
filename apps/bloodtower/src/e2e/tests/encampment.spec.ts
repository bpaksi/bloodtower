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
import { strikeIfAsked } from "./support/battle.ts";
import { act, actByAction, deviceMain, pressBetween } from "./support/device.ts";

/**
 * MEC-028 (#1419) the Encampment and #1420 the Tomb's discoveries, through the real host. No shipped
 * pack has a camp, so a test seed opens a fixture one at Utar's Barrows (`~test-quest:`), and a
 * fixture Tomb carries the discoveries. Time runs on the host's fake wait clock; flags are read from
 * the host's own save.
 */

const BARROW = "E-utars-barrows";
const HERO = "hero-a";
const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const BOARD_SIZE = { width: 1920, height: 1080 };
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;

const seedFor = (tag: string, quest: string, extra = "") =>
  `${tag}~test-event:none~test-at:${BARROW}~test-quest:${BARROW}=${quest}` +
  `~test-gold:${HERO}=30~test-hp:${HERO}=10/10~test-advantages:${HERO}=1${extra}`;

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
): Promise<Game> => {
  const game = await openTable(browser, testInfo, seed, databasePath);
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

const enterQuest = async (game: Game, shows: "[data-camp]" | "[data-tomb]") => {
  await actByAction(game.pad, "enter");
  const quest = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  await expect(quest).toBeEnabled({ timeout: 20_000 });
  await quest.click();
  await expect(game.board.locator(shows)).toBeVisible({ timeout: 20_000 });
};

const camp = (board: Page) => board.locator("[data-camp]");

const temper = (board: Page, at: number) => board.locator(`[data-camp] [data-camp-temper="${at}"]`);

/** One camp press, acknowledged by the host. */
const campPress = async (pad: Page, kind: string) => {
  const button = deviceMain(pad).locator(`[data-camp-press="${kind}"]`);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${kind} has no prompt id.`);
  await act(pad, promptId, "camp");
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

const pressBattle = async (pad: Page, suffix: string) => {
  const button = deviceMain(pad).locator(
    `button[data-action-id="battle"][data-prompt-id$="${suffix}"]`,
  );
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${suffix} has no prompt id.`);
  await act(pad, promptId, "battle");
};

test("a camp is traded with and calmed, keeps its temper, then flees with a warning", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const seed = seedFor("camp-flee-run", "camp-flee");
  const databasePath = testInfo.outputPath("camp.db");
  let game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game, "[data-camp]");
    await expect(temper(game.board, 0)).toBeVisible();
    await expect(camp(game.board)).toHaveAttribute("data-camp-mood", "talking");
    await expect(deviceMain(game.pad).locator('[data-camp-press="choice-potion"]')).toBeEnabled();
    await shoot(testInfo, "camp-1-open", game);

    await campPress(game.pad, "choice-potion");
    await campPress(game.pad, `pick-${HERO}`);
    await expect(temper(game.board, 1)).toBeVisible();
    // Once only: the potion has left the blanket and the choices.
    await expect(deviceMain(game.pad).locator('[data-camp-choice="potion"]')).toHaveCount(0);
    await expect(game.board.locator('li[data-goods="potion"]')).toHaveAttribute("data-gone", "");

    await campPress(game.pad, "choice-insult");
    await expect(temper(game.board, 4)).toBeVisible();
    await expect(camp(game.board)).toHaveAttribute("data-camp-mood", "standing");
    await campPress(game.pad, "calm");
    await expect(temper(game.board, 2)).toBeVisible();
    await shoot(testInfo, "camp-2-calmed", game);
    expect(savedQuests(databasePath).flags).toContain("camp-insulted");
    await campPress(game.pad, "leave");
    await expect(camp(game.board)).toHaveCount(0, { timeout: 20_000 });

    game = await quitAndResume(game, browser, testInfo, seed, databasePath);
    await untilEnterOffered(game);
    await enterQuest(game, "[data-camp]");
    await expect(temper(game.board, 2)).toBeVisible();
    await expect(deviceMain(game.pad).locator('[data-camp-press="calm"]')).toHaveCount(0);
    await expect(deviceMain(game.pad).locator('[data-camp-choice="potion"]')).toHaveCount(0);

    await campPress(game.pad, "choice-insult");
    await campPress(game.pad, "choice-insult");
    await expect(camp(game.board)).toHaveAttribute("data-camp-state", "fled", { timeout: 20_000 });
    await expect(temper(game.board, 6)).toBeVisible();
    await shoot(testInfo, "camp-3-fled", game);
    expect(savedQuests(databasePath).flags).toContain("camp-warned");
    // A required quest's prize is left behind in the camp.
    await tickUntil(
      game,
      async () => (await game.board.locator('[data-camp-state="pick"]').count()) > 0,
    );
    await campPress(game.pad, `pick-${HERO}`);
    await expect(camp(game.board)).toHaveCount(0, { timeout: 20_000 });
    expect(savedQuests(databasePath).items[HERO]).toContain("signet");
  } finally {
    await game.close();
  }
});

test("a haggle takes the die's face off the price and buys the prize", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("haggle.db");
  const game = await startGame(browser, testInfo, seedFor("camp-haggle", "camp"), databasePath);
  try {
    await enterQuest(game, "[data-camp]");
    await campPress(game.pad, "choice-haggle-hard");
    await expect(camp(game.board)).toHaveAttribute("data-camp-state", "die");
    await shoot(testInfo, "haggle-1-die", game);
    await campPress(game.pad, "face-gear");
    await expect(camp(game.board)).toHaveAttribute("data-camp-state", "pick");
    await campPress(game.pad, `pick-${HERO}`);
    await expect(camp(game.board)).toHaveCount(0, { timeout: 20_000 });
    const saved = savedQuests(databasePath);
    expect(saved.log).toContain("cost-gold:9");
    expect(saved.items[HERO]).toContain("signet");
  } finally {
    await game.close();
  }
});

test("a full temper draws steel, and winning the fight takes the prize", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("feud.db");
  const seed = seedFor("camp-feud-run", "camp-feud", "~test-battle:wounds=1");
  const game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game, "[data-camp]");
    await campPress(game.pad, "choice-insult");
    await campPress(game.pad, "choice-insult");
    await expect(camp(game.board)).toHaveAttribute("data-camp-state", "hostile");
    await expect(camp(game.board)).toHaveAttribute("data-camp-mood", "blades");
    await shoot(testInfo, "feud-1-hostile", game);
    await tickUntil(
      game,
      async () => (await game.board.locator("[data-battle-scene]").count()) > 0,
    );
    await shoot(testInfo, "feud-2-battle", game);
    await pressBattle(game.pad, "--fight");
    await pressBattle(game.pad, `${HERO}--r1--attack`);
    await strikeIfAsked(game);
    await tickUntil(
      game,
      async () => (await game.board.locator('[data-camp-state="pick"]').count()) > 0,
    );
    await campPress(game.pad, `pick-${HERO}`);
    await expect(camp(game.board)).toHaveCount(0, { timeout: 20_000 });
    expect(savedQuests(databasePath).items[HERO]).toContain("signet");
  } finally {
    await game.close();
  }
});

/** The first seed whose test tomb has an empty room behind an entrance corridor. */
const emptyRoomSeed = (): { seed: string; way: Direction } => {
  for (let at = 0; at < 20_000; at += 1) {
    const seed = seedFor(`relics-${at}`, "relics");
    const tomb = buildTomb({
      seed: `${seed}${TEST_SEAT_TOGETHER}:tomb:relics`,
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

test("an empty room of a Tomb tells the pack's discovery and sets its flag", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("relics.db");
  const { seed, way } = emptyRoomSeed();
  const game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game, "[data-tomb]");
    const discovery = game.board.locator('[data-tomb-line="discovery"]');
    await expect(discovery).toHaveCount(0);
    const bold = deviceMain(game.pad).locator(`[data-corridor="${way}"] [data-tomb-press="bold"]`);
    await expect(bold).toBeEnabled({ timeout: 20_000 });
    const promptId = await bold.getAttribute("data-prompt-id");
    if (!promptId) throw new Error("Bold has no prompt id.");
    await act(game.pad, promptId, "tomb");
    await expect(discovery).toHaveText(/^A child's shoe, the \d+\. No child came out\.$/, {
      timeout: 20_000,
    });
    await shoot(testInfo, "relics-discovery", game);
    expect(savedQuests(databasePath).flags.filter((flag) => flag === "saw-the-shoes")).toEqual([
      "saw-the-shoes",
    ]);
  } finally {
    await game.close();
  }
});
