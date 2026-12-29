import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { autosave, checkpoints, events } from "../../server/db/schema.ts";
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
 * MEC-029 (#1424) the Fortress through the real host. No shipped pack has one, so a test seed opens
 * a fixture at Utar's Barrows (`~test-quest:`). Time runs on the host's fake wait clock.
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

/** Every item the running game has recorded a hero gaining (checkpoints lag behind a quest). */
const savedGains = (databasePath: string): string[] => {
  const opened = openDatabase(databasePath);
  try {
    return opened.db
      .select()
      .from(events)
      .all()
      .filter((row) => row.kind === "key-moment")
      .flatMap((row) => {
        const moment = JSON.parse(row.payload) as { moment: string; itemId?: string };
        return moment.moment === "item-gained" && moment.itemId ? [moment.itemId] : [];
      });
  } finally {
    opened.close();
  }
};

const enterQuest = async (game: Game) => {
  await actByAction(game.pad, "enter");
  const quest = deviceMain(game.pad)
    .locator("[data-building-option]")
    .filter({ hasText: /^Quest/ });
  await expect(quest).toBeEnabled({ timeout: 20_000 });
  await quest.click();
  await expect(game.board.locator("[data-fortress]")).toBeVisible({ timeout: 20_000 });
};

const fortress = (board: Page) => board.locator("[data-fortress]");

/** One fortress press, acknowledged by the host. */
const fortressPress = async (pad: Page, press: string) => {
  const button = deviceMain(pad).locator(`[data-fortress-press="${press}"]`);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  const promptId = await button.getAttribute("data-prompt-id");
  if (!promptId) throw new Error(`${press} has no prompt id.`);
  await act(pad, promptId, "fortress");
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

/** Fights the battle on screen in one won round, then waits for `view`. */
const winBattle = async (game: Game, kind: string, view: string) => {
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
  await tickUntil(
    game,
    async () => (await game.board.locator(`[data-${kind}-state="${view}"]`).count()) > 0,
  );
};

/** Everything `selector` finds is whole on the TV, and no two of them overlap. */
const allOnTv = async (board: Page, selector: string, count: number) => {
  const parts = board.locator(selector);
  await expect(parts).toHaveCount(count);
  const boxes = [];
  for (let at = 0; at < count; at += 1) {
    await expect(parts.nth(at)).toBeVisible();
    const box = await parts.nth(at).boundingBox();
    if (!box) throw new Error(`${selector} ${at} has no box.`);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(BOARD_SIZE.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(BOARD_SIZE.height + 1);
    boxes.push(box);
  }
  for (const [at, a] of boxes.entries()) {
    for (const b of boxes.slice(at + 1)) {
      const apart =
        a.x + a.width <= b.x + 1 ||
        b.x + b.width <= a.x + 1 ||
        a.y + a.height <= b.y + 1 ||
        b.y + b.height <= a.y + 1;
      expect(apart, `${selector} overlap: ${JSON.stringify([a, b])}`).toBe(true);
    }
  }
};

const position = (board: Page, id: string) => board.locator(`[data-fortress-position="${id}"]`);

/** Waits out a banner until the walls show again. */
const toWalls = (game: Game) =>
  tickUntil(
    game,
    async () => (await game.board.locator('[data-fortress-state="fortress"]').count()) > 0,
  );

test("a fortress is opened by key and breach, then its commander is rushed", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const seed = seedFor(
    "fort-run",
    "fortress",
    `~test-advantages:${HERO}=1~test-quest-item:${HERO}=tomas-map~test-battle:wounds=1+rolls=w`,
  );
  const databasePath = testInfo.outputPath("fort.db");
  let game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    await allOnTv(game.board, ".bt-fortress-position", 5);
    await expect(position(game.board, "yard")).toContainText("1 more head or wound");
    await expect(position(game.board, "tower")).toContainText("strikes first");
    await shoot(testInfo, "fort-1-entry", game);
    // The Watchtower's own way to the Keep bows past the Armory standing between them.
    await expect(
      game.board.locator('[data-fortress-path*="tower"][data-fortress-path*="keep"]'),
    ).toHaveAttribute("d", / Q /);

    await fortressPress(game.pad, "key-yard");
    await expect(position(game.board, "yard")).toHaveAttribute("data-state", "key");
    await expect(position(game.board, "yard").locator("[data-fortress-benefit]")).toHaveCount(0);
    await shoot(testInfo, "fort-2-key", game);
    await toWalls(game);
    await fortressPress(game.pad, "breach-tower");
    await expect(position(game.board, "tower")).toHaveAttribute("data-state", "breach");
    await expect(position(game.board, "tower")).toContainText("Wall broken.");
    await toWalls(game);
    await expect(deviceMain(game.pad).locator('[data-fortress-press^="breach-"]')).toHaveCount(0);
    await expect(deviceMain(game.pad).locator('[data-fortress-choice="tower"]')).toContainText(
      "Wall broken.",
    );
    await fortressPress(game.pad, "leave");
    await expect(fortress(game.board)).toHaveCount(0, { timeout: 20_000 });

    game = await quitAndResume(game, browser, testInfo, seed, databasePath);
    await untilEnterOffered(game);
    await enterQuest(game);
    await expect(position(game.board, "yard")).toHaveAttribute("data-state", "key");
    await expect(position(game.board, "tower")).toHaveAttribute("data-state", "breach");
    await fortressPress(game.pad, "rush");
    await winBattle(game, "fortress", "pick");
    await shoot(testInfo, "fort-3-prize", game);
    await fortressPress(game.pad, `hero-${HERO}`);
    await expect(fortress(game.board)).toHaveCount(0, { timeout: 20_000 });
    expect(savedGains(databasePath)).toContain("signet");
  } finally {
    await game.close();
  }
});

test("an assault takes a banner down, and the longest fortress fits the TV", async ({
  browser,
}, testInfo) => {
  test.setTimeout(300_000);
  const databasePath = testInfo.outputPath("fort-long.db");
  const seed = seedFor("fort-long-run", "fortress-long", "~test-battle:wounds=1+rolls=w");
  const game = await startGame(browser, testInfo, seed, databasePath);
  try {
    await enterQuest(game);
    await allOnTv(game.board, ".bt-fortress-position", 6);
    await expect(game.board.locator(".bt-fortress-path[data-shut]")).toHaveCount(2);
    await shoot(testInfo, "fort-long-entry", game);
    // The rush and Leave show without scrolling, with all four positions offered.
    for (const press of ["rush", "leave"]) {
      await expect(deviceMain(game.pad).locator(`[data-fortress-press="${press}"]`)).toBeInViewport(
        { ratio: 1 },
      );
    }
    await fortressPress(game.pad, "assault-first");
    await winBattle(game, "fortress", "banner");
    await expect(position(game.board, "first")).toHaveAttribute("data-state", "assault");
    await shoot(testInfo, "fort-long-banner", game);
    await toWalls(game);
    await expect(game.board.locator(".bt-fortress-path[data-shut]")).toHaveCount(1);
    await allOnTv(game.board, ".bt-fortress-position", 6);
    await fortressPress(game.pad, "leave");
    await expect(fortress(game.board)).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await game.close();
  }
});
