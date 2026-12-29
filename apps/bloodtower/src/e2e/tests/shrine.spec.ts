import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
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
import { act, actByAction, deviceMain, pressBetween } from "./support/device.ts";

/**
 * MEC-031 (#1422) the Shrine through the real host. No shipped pack has one, so a test seed opens a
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

const enterQuest = async (game: Game) => {
  await actByAction(game.pad, "enter");
  const quest = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  await expect(quest).toBeEnabled({ timeout: 20_000 });
  await quest.click();
  await expect(game.board.locator("[data-shrine]")).toBeVisible({ timeout: 20_000 });
};

const shrine = (board: Page) => board.locator("[data-shrine]");

/** One shrine press, acknowledged by the host. */
const shrinePress = async (pad: Page, kind: string) => {
  const button = deviceMain(pad).locator(`[data-shrine-press="${kind}"]`);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${kind} has no prompt id.`);
  await act(pad, promptId, "shrine");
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

const altar = (board: Page, id: string) => board.locator(`[data-shrine-altar="${id}"]`);

const offer = async (game: Game, id: string) => {
  await shrinePress(game.pad, `altar-${id}`);
  await shrinePress(game.pad, "offer");
};

/** Waits out the flame's beat until the altars, or the prize pick, show. */
const until = (game: Game, view: "altars" | "pick") =>
  tickUntil(
    game,
    async () =>
      (await game.board.locator(`[data-shrine][data-shrine-state="${view}"]`).count()) > 0,
  );

test("Magic shows what is hidden, an oath closes its rival, and two flames finish", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const seed = seedFor("shrine-run", "shrine", `~test-advantages:${HERO}=1`);
  const databasePath = testInfo.outputPath("shrine.db");
  let game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    await expect(altar(game.board, "mother").locator("[data-shrine-hidden]")).toContainText(
      "The warden will not forgive it.",
    );
    await expect(deviceMain(game.pad).locator("[data-shrine-hidden]")).toHaveCount(2);
    await shoot(testInfo, "shrine-1-magic", game);
    await shrinePress(game.pad, "altar-warden");
    await shrinePress(game.pad, "back");
    await offer(game, "warden");
    await expect(altar(game.board, "warden")).toHaveAttribute("data-state", "lit");
    await expect(altar(game.board, "mother")).toHaveAttribute("data-state", "closed");
    await shoot(testInfo, "shrine-2-lit", game);
    await until(game, "altars");
    expect(savedQuests(databasePath).flags).toEqual(
      expect.arrayContaining(["sworn-to-the-warden", "warden-lit"]),
    );
    await shrinePress(game.pad, "leave");
    await expect(shrine(game.board)).toHaveCount(0, { timeout: 20_000 });

    game = await quitAndResume(game, browser, testInfo, seed, databasePath);
    await untilEnterOffered(game);
    await enterQuest(game);
    await expect(altar(game.board, "warden")).toHaveAttribute("data-state", "lit");
    await expect(altar(game.board, "mother")).toHaveAttribute("data-state", "closed");
    await expect(deviceMain(game.pad).locator('[data-shrine-press="altar-mother"]')).toHaveCount(0);

    await offer(game, "crown");
    await until(game, "pick");
    await shrinePress(game.pad, `hero-${HERO}`);
    await expect(shrine(game.board)).toHaveCount(0, { timeout: 20_000 });
    expect(savedQuests(databasePath).items[HERO]).toContain("signet");
  } finally {
    await game.close();
  }
});

test("a story item and a corruption are given for gold and a gift", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("trials.db");
  const seed = seedFor("shrine-trials-run", "shrine-trials", `~test-quest-item:${HERO}=oath-blade`);
  const game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    await offer(game, "beggar");
    await until(game, "altars");
    expect(savedQuests(databasePath).items[HERO]).not.toContain("oath-blade");
    await offer(game, "serpent");
    await shrinePress(game.pad, `hero-${HERO}`);
    await shrinePress(game.pad, `hero-${HERO}`);
    await until(game, "pick");
    await shrinePress(game.pad, `hero-${HERO}`);
    await expect(shrine(game.board)).toHaveCount(0, { timeout: 20_000 });
    const saved = savedQuests(databasePath);
    expect(saved.items[HERO]).toEqual(expect.arrayContaining(["tomas-map", "signet"]));
    expect(saved.flags).toEqual(expect.arrayContaining(["beggar-lit", "serpent-lit"]));
  } finally {
    await game.close();
  }
});
