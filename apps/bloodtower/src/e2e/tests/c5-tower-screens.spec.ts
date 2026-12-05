import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { TEST_SEAT_TOGETHER } from "../../engine/loops/chapter/playState.ts";
import { dealTower, type TowerRoomKind } from "../../engine/loops/tower/deal.ts";
import { TOWER_TUNING } from "../../engine/loops/tower/fixtures.ts";
import {
  attackAll,
  checkHelp,
  chooseButton,
  closeAll,
  expectToolbar,
  FOUR,
  type Game,
  quitToSession,
  resumeGame,
  shoot,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain } from "./support/device.ts";
import { measureMockup } from "./support/mockupDiff.ts";

/**
 * C5/07 (UI-066, UI-067): the Tower on the Story board and the iPad through the real host. The group
 * stands on a space touching the Tower, the Tower is unlocked by a test seed, each game's seed is one
 * whose deal puts the wanted rooms first, and every battle is a one-wound test battle the heroes win.
 */

const HELP = "Tap Open the next door to go deeper. Tap Rest at a shrine, or Retreat to fall back.";
const WIN = "~test-battle:wounds=1+rolls=wwwwwwww";

type Rooms = [TowerRoomKind, TowerRoomKind];

/** A seed whose Tower deals `basement` first, and `main` on the level above where it is named. */
const towerSeed = (name: string, hp: string, basement: Rooms, main?: Rooms): string => {
  const points = FOUR.map((id) => `${id}=${hp}`).join(",");
  for (let i = 0; i < 20_000; i += 1) {
    const seed = `c507-${name}${i}~test-event:none~test-at:N-tower-scar-desert~test-hp:${points}`;
    // The host for these games adds the seat-together marker, and the Tower is dealt from that.
    const [low, middle] = dealTower(`${seed}${TEST_SEAT_TOGETHER}:tower`, TOWER_TUNING).levels;
    const fits = (dealt: TowerRoomKind[] | undefined, want: Rooms | undefined) =>
      !want || (dealt?.[0] === want[0] && dealt[1] === want[1]);
    if (fits(low, basement) && fits(middle, main)) return seed;
  }
  throw new Error(`No seed deals ${basement.join(", ")} for ${name}.`);
};

const board = (game: Pick<Game, "board">) => game.board;
const towerOnBoard = (page: Page) => page.locator("[data-tower]");
const line = (page: Page, id: string) => page.locator(`[data-tower-line="${id}"]`);
const level = (page: Page) => page.locator("[data-tower-level]");
const press = (pad: Page, verb: string) =>
  deviceMain(pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);
const buttons = (pad: Page) => deviceMain(pad).locator("[data-tower-picker] button");
const hitPoints = (page: Page) =>
  page.locator('[data-tower] [data-view="trap"] [data-tower-hero] [data-hp]');

const enterTower = async (
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  heroes: 2 | 4 = 4,
) => {
  const game = await startGame(browser, testInfo, {
    seed,
    heroes,
    onChapterCard: "~test-tower-open",
  });
  await actOn(game.pad, press(game.pad, "enter"));
  await expect(towerOnBoard(game.board)).toBeVisible({ timeout: WAIT_MS });
  return game;
};

const compare = async (
  browser: Browser,
  testInfo: TestInfo,
  game: Pick<Game, "board" | "pad">,
  tab: number,
  name: string,
) => {
  for (const [device, page] of [
    ["board", game.board],
    ["ipad", game.pad],
  ] as const) {
    await measureMockup(browser, testInfo, page, {
      brief: "C5/07-tower-screens",
      tab: `s=${tab}`,
      device,
      name: `${name}-${device}`,
    });
  }
};

/** Opens the stair room and wins its battle, to the stairs. */
const winTheStairs = async (browser: Browser, testInfo: TestInfo, game: Game, shots = false) => {
  await game.session.host.applyTestSeed(WIN);
  await actOn(game.pad, press(game.pad, "open"));
  await expect(chooseButton(game.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
  // The battle takes the view half; the map half stays (UI-066).
  await expect(
    game.board.locator('[data-tower] [data-view="battle"] [data-battle-scene]'),
  ).toBeVisible();
  await expect(game.board.locator("[data-tower-map]")).toBeVisible();
  if (shots) {
    await shoot(testInfo, "c5-07-guard-battle", game.pad, game.board);
    await compare(browser, testInfo, game, 3, "c5-07-guard-battle");
  }
  await actOn(game.pad, chooseButton(game.pad, "fight"));
  await attackAll(game);
  await expect
    .poll(
      async () => {
        tick(game, 4_100);
        return towerOnBoard(game.board).getAttribute("data-tower-state");
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .toBe("stairs");
  await expect(press(game.pad, "climb")).toBeEnabled({ timeout: WAIT_MS });
};

const mapState = async (page: Page) => ({
  level: await page.locator("[data-tower] [data-level]").getAttribute("data-level"),
  cleared: await page
    .locator("[data-tower] [data-room][data-cleared]")
    .evaluateAll((rooms) => rooms.map((room) => room.getAttribute("data-room"))),
  hp: await page.locator("[data-tower] [data-tower-hero] [data-hp]").allInnerTexts(),
});

test.describe("C5/07 the Tower's screens", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-04, EV-09: a trap room shows on the view half beside the map, 8/10 HP each", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await enterTower(
      browser,
      testInfo,
      towerSeed("trap", "10/10", ["trap", "guard"]),
      2,
    );
    try {
      // EV-01: the level's room map on the left, the room view on the right.
      const map = await board(game).locator("[data-tower-map]").boundingBox();
      const view = await board(game).locator("[data-tower] [data-view]").boundingBox();
      expect((map?.x ?? 0) + (map?.width ?? 0)).toBeLessThanOrEqual(view?.x ?? 0);
      await expect(level(board(game))).toHaveText("Level 1 of 3: basement");
      await expect(line(board(game), "opening")).toHaveText(
        "The Tower door stands open. Inside, the stairs climb into the dark.",
      );
      await expect(line(board(game), "door")).toHaveText("A door, shut and cold.");
      await expect(buttons(game.pad)).toHaveText(["Open the next door", "Retreat"]);
      await shoot(testInfo, "c5-07-door", game.pad, game.board);

      await actOn(game.pad, press(game.pad, "open"));
      await expect(line(board(game), "trap")).toHaveText("Every hero loses 2 hit points.");
      await expect(hitPoints(board(game))).toHaveText(["8/10 HP", "8/10 HP"]);
      await expect(line(board(game), "title")).toHaveText("The Tower. Level 1.");
      await expect(line(board(game), "rooms")).toHaveText("Rooms found: 1.");
      await expect(board(game).locator("#band")).not.toContainText("unavailable");
      await shoot(testInfo, "c5-07-ev04-s0-trap", game.pad, game.board);
      await compare(browser, testInfo, game, 0, "c5-07-trap");
    } finally {
      await closeAll(game);
    }
  });

  test("EV-02, EV-05, EV-06, EV-08: a shrine offers Rest once; Retreat costs a move", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await enterTower(
      browser,
      testInfo,
      towerSeed("shrine", "5/12", ["shrine", "guard"]),
    );
    const moves = board(game).locator("#band [data-moves]");
    try {
      // The closed door: toolbar and this screen's help (EV-06, EV-08).
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "tower-screens", HELP);
      await actOn(game.pad, press(game.pad, "open"));
      await expect(line(board(game), "shrine")).toHaveText("A shrine. You can rest here.");
      await expect(buttons(game.pad)).toHaveText(["Open the next door", "Rest", "Retreat"]);
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "tower-screens", HELP);
      await expect(board(game).locator("[data-help]")).toHaveCount(0);
      await shoot(testInfo, "c5-07-ev04-s1-shrine", game.pad, game.board);
      await compare(browser, testInfo, game, 1, "c5-07-shrine");

      await actOn(game.pad, press(game.pad, "rest"));
      await expect(board(game).locator("[data-tower] [data-tower-hero] [data-hp]")).toHaveText([
        "7/12 HP",
        "7/12 HP",
        "7/12 HP",
        "7/12 HP",
      ]);
      await expect(press(game.pad, "rest")).toHaveCount(0);

      const before = Number(await moves.getAttribute("data-moves"));
      await actOn(game.pad, press(game.pad, "retreat"));
      await expect(towerOnBoard(board(game))).toHaveCount(0, { timeout: WAIT_MS });
      await expect(moves).toHaveAttribute("data-moves", String(before - 1));
    } finally {
      await closeAll(game);
    }
  });

  test("EV-03, EV-04, EV-07, EV-10, EV-11, EV-12: up all three levels, and Continue on main", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = towerSeed("climb", "30/30", ["shrine", "shrine"], ["shrine", "shrine"]);
    const game = await enterTower(browser, testInfo, seed);
    const { databasePath } = game.session;
    let kept: Awaited<ReturnType<typeof mapState>>;
    try {
      await expect(level(board(game))).toHaveText("Level 1 of 3: basement");
      await actOn(game.pad, press(game.pad, "open"));
      await actOn(game.pad, press(game.pad, "open"));
      await winTheStairs(browser, testInfo, game, true);
      // EV-10: the stairs offer Climb and Retreat, and nothing else.
      await expect(line(board(game), "stairs")).toHaveText("The stairs climb on.");
      await expect(buttons(game.pad)).toHaveText(["Climb", "Retreat"]);
      await expect(deviceMain(game.pad).locator("[data-fight-title]")).toHaveText("Stairs");
      await expectToolbar(game.pad);
      // EV-07: the way here needed neither the gear nor the help.
      await expect(board(game).locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      await expect(game.pad.locator("[data-menu], [data-help]")).toHaveCount(0);
      await shoot(testInfo, "c5-07-ev04-s2-stairs", game.pad, game.board);
      await compare(browser, testInfo, game, 2, "c5-07-stairs");
      await checkHelp(game.pad, "tower-screens", HELP);

      await actOn(game.pad, press(game.pad, "climb"));
      await expect(level(board(game))).toHaveText("Level 2 of 3: main");
      await expect(board(game).locator('[data-room="1-0"]')).toHaveAttribute("data-current", "");
      await actOn(game.pad, press(game.pad, "open"));
      await expect(board(game).locator('[data-room="1-0"][data-cleared]')).toHaveCount(1);
      kept = await mapState(board(game));
      expect(kept.cleared).toEqual(["1-0"]);

      // EV-12: a gear panel open as the host stops. Volume is greyed with no tower linked, so the
      // party panel stands in, as in C4/09.
      await game.pad.locator('[data-action="menu"]').click();
      await game.pad.locator('[data-menu] button[data-gear-item="current-party"]').click();
      await expect(board(game).locator('[data-panel="current-party"]')).toBeVisible({
        timeout: WAIT_MS,
      });
    } finally {
      await closeAll(game);
    }

    const again = await resumeGame(browser, testInfo, { databasePath, seed });
    try {
      await expect(towerOnBoard(board(again))).toBeVisible({ timeout: WAIT_MS });
      // EV-11: the same level, cleared rooms and hit points.
      expect(await mapState(board(again))).toEqual(kept);
      // EV-12: no Menu or panel, not paused, the toolbar back.
      await expect(board(again).locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(again.pad.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(deviceMain(again.pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(again.pad);
      // EV-03: on up to the top level.
      await actOn(again.pad, press(again.pad, "open"));
      await winTheStairs(browser, testInfo, again);
      await actOn(again.pad, press(again.pad, "climb"));
      await expect(level(board(again))).toHaveText("Level 3 of 3: tower");
      await expectToolbar(again.pad);
      await checkHelp(again.pad, "tower-screens", HELP);
      await shoot(testInfo, "c5-07-top", again.pad, again.board);
      // Quitting here still works with the Tower on screen.
      await quitToSession(again.pad);
    } finally {
      await closeAll(again);
    }
  });
});
