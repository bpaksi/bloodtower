import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { TEST_SEAT_TOGETHER, TEST_TOWER_WARDEN } from "../../engine/loops/chapter/playState.ts";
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
import { actOn, deviceMain, readStatus } from "./support/device.ts";
import { measureMockup } from "./support/mockupDiff.ts";
import { savedGroupSpaces, savedTower } from "./support/tower.ts";

/**
 * C5/07 (UI-066, UI-067): the Tower on the Story board and the iPad through the real host. The group
 * stands on a space touching the Tower, the Tower is unlocked by a test seed, each game's seed is one
 * whose deal puts the wanted rooms first, and every battle is a one-wound test battle the heroes win.
 */

const HELP = "Tap Open the next door to go deeper. Tap Rest at a shrine, or Retreat to fall back.";
const WIN = "~test-battle:wounds=1+rolls=wwwwwwww";

type Rooms = [TowerRoomKind, TowerRoomKind];

/** A seed whose Tower deals each named level's first two rooms, bottom to top. */
const towerSeed = (name: string, hp: string | string[], ...wanted: Rooms[]): string => {
  const points = FOUR.map((id, at) => `${id}=${typeof hp === "string" ? hp : hp[at]}`).join(",");
  for (let i = 0; i < 20_000; i += 1) {
    const seed = `c507-${name}${i}~test-event:none~test-at:N-tower-scar-desert~test-hp:${points}`;
    // The host for these games adds the seat-together marker, and the Tower is dealt from that.
    const { levels } = dealTower(`${seed}${TEST_SEAT_TOGETHER}:tower`, TOWER_TUNING);
    const fits = wanted.every(
      (want, at) => levels[at]?.[0] === want[0] && levels[at][1] === want[1],
    );
    if (fits) return seed;
  }
  throw new Error(`No seed deals ${wanted.join(" / ")} for ${name}.`);
};

const board = (game: Pick<Game, "board">) => game.board;
const towerOnBoard = (page: Page) => page.locator("[data-tower]");
const line = (page: Page, id: string) => page.locator(`[data-tower-line="${id}"]`);
const level = (page: Page) => page.locator("[data-tower-level]");
const press = (pad: Page, verb: string) =>
  deviceMain(pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);
const buttons = (pad: Page) => deviceMain(pad).locator("[data-tower-picker] button");
const trapHero = (page: Page, heroId: string) =>
  page.locator(`[data-tower] [data-view="trap"] [data-tower-hero="${heroId}"]`);

/** The Tower's still, while a level has no beat of its own (#1412). */
const ROOM_PAINTING = "painting.ch3-the-tower";

const towerArt = (page: Page, assetId: string) =>
  page.locator(
    `[data-tower] img[data-tower-art="${assetId}"], [data-tower] [data-scene-painting="${assetId}.webp"] img`,
  );

/** The painting is on the board and its file decoded: a broken image has no natural width. */
const expectArt = async (page: Page, assetId: string) => {
  const picture = towerArt(page, assetId);
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
};

const enterTower = async (
  browser: Browser,
  testInfo: TestInfo,
  seed: string,
  heroes: 3 | 4 = 4,
  beforeEntering?: (board: Page) => Promise<void>,
) => {
  const game = await startGame(browser, testInfo, {
    seed,
    heroes,
    onChapterCard: "~test-tower-open",
  });
  await beforeEntering?.(game.board);
  await actOn(game.pad, press(game.pad, "enter"));
  await expect(towerOnBoard(game.board)).toBeVisible({ timeout: WAIT_MS });
  return game;
};

const movesLeft = (game: Pick<Game, "board">) => game.board.locator("#band [data-moves]");

/** Two spaces that touch the Tower and each other, so walking between them keeps Enter offered. */
const BESIDE_THE_TOWER = ["N-tower-scar-desert", "E-bleak-wastes"] as const;

/** Walks back and forth beside the Tower until `target` moves are left; returns the space reached. */
const walkDownTo = async (game: Game, target: number): Promise<string> => {
  await expect(press(game.pad, "enter")).toBeEnabled({ timeout: WAIT_MS });
  let at = 0;
  let left = Number((await readStatus(game.pad)).moves);
  expect(left).toBeGreaterThanOrEqual(target);
  while (left > target) {
    at = 1 - at;
    await actOn(
      game.pad,
      deviceMain(game.pad).locator(
        `[data-move-map] button[data-action-id="walk"][data-prompt-id$="--${BESIDE_THE_TOWER[at]}"]`,
      ),
    );
    left -= 1;
    await expect.poll(async () => Number((await readStatus(game.pad)).moves)).toBe(left);
  }
  return BESIDE_THE_TOWER[at] as string;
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
  test("EV-01, EV-04, EV-09, EV-13: a trap holds each hero's real loss until Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const game = await enterTower(
      browser,
      testInfo,
      towerSeed("trap", ["10/10", "2/10", "1/10", "10/10"], ["trap", "guard"]),
      3,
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
      // #935: the door shows its painting, and the map half the basement's.
      await expectArt(board(game), ROOM_PAINTING);
      await expectArt(board(game), "painting.tower-basement-map");
      await expect(towerOnBoard(board(game))).not.toContainText("PLACEHOLDER");
      await shoot(testInfo, "c5-07-door", game.pad, game.board);

      await actOn(game.pad, press(game.pad, "open"));
      // EV-09: each hero's hit points and real loss, floored at 1 (DEC-960).
      const expected = [
        ["hero-a", "8/10 HP", "loses 2 hit points."],
        ["hero-b", "1/10 HP", "loses 1 hit point."],
        ["hero-c", "1/10 HP", "loses 0 hit points."],
      ] as const;
      const checkTrap = async () => {
        await expect(board(game).locator("[data-trap-line]")).toHaveCount(3);
        for (const [heroId, hp, loss] of expected) {
          await expect(trapHero(board(game), heroId).locator("[data-hp]")).toHaveText(hp);
          const name = await trapHero(board(game), heroId).locator(".bt-row__title").innerText();
          await expect(board(game).locator(`[data-trap-line="${heroId}"]`)).toHaveText(
            `${name} ${loss}`,
          );
        }
        await expect(buttons(game.pad)).toHaveText(["Continue"]);
      };
      await checkTrap();
      await expectArt(board(game), ROOM_PAINTING);
      await expect(towerOnBoard(board(game))).not.toContainText("PLACEHOLDER");
      await expect(line(board(game), "title")).toHaveText("The Tower. Level 1.");
      await expect(line(board(game), "rooms")).toHaveText("Rooms found: 1.");
      await expect(board(game).locator("#band")).not.toContainText("unavailable");
      // EV-13: held for 15 s, with the toolbar, and nothing that says it moves on.
      tick(game, 15_000);
      await shoot(testInfo, "c5-07-ev04-s0-trap", game.pad, game.board);
      await compare(browser, testInfo, game, 0, "c5-07-trap");
      await checkTrap();
      await expectToolbar(game.pad);
      await expect(board(game).locator("body")).not.toContainText("Moves on by itself.");
      await expect(game.pad.locator("body")).not.toContainText("Moves on by itself.");
      await actOn(game.pad, press(game.pad, "continue"));
      await expect(buttons(game.pad)).toHaveText(["Open the next door", "Retreat"]);
      await expect(board(game).locator("[data-trap-line]")).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("#935: a painting that fails to load is logged and toasted, with no placeholder", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const blocked = [ROOM_PAINTING, "painting.tower-basement-map"];
    const game = await enterTower(
      browser,
      testInfo,
      towerSeed("blocked", "10/10", ["trap", "guard"]),
      4,
      async (page) => {
        for (const assetId of blocked) {
          await page.route(
            (url) => decodeURIComponent(url.pathname).endsWith(`/assets/${assetId}.webp`),
            (route) => route.fulfill({ status: 404, body: "Not found." }),
          );
        }
      },
    );
    try {
      // The toast comes from the host's log: it is on the board because the error was logged.
      await expect(board(game).locator('[data-error-code="tower-picture"]')).toBeVisible();
      for (const assetId of blocked) await expect(towerArt(board(game), assetId)).toHaveCount(0);
      await expect(towerOnBoard(board(game))).not.toContainText("PLACEHOLDER");
      await expect(board(game).locator("[data-tower-map] [data-room]")).toHaveCount(3);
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
      // #1412: the shrine has the level's own room behind its line.
      await expectArt(board(game), ROOM_PAINTING);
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

  test("EV-05: Retreat with exactly 1 move spends it; with 0 moves the room has none", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(420_000);
    const seed = towerSeed("retreat", "5/12", ["shrine", "guard"]);

    const one = await startGame(browser, testInfo, { seed, onChapterCard: "~test-tower-open" });
    try {
      // Entering costs a move, so 2 leaves exactly 1 inside.
      const from = await walkDownTo(one, 2);
      await actOn(one.pad, press(one.pad, "enter"));
      await actOn(one.pad, press(one.pad, "open"));
      await expect(movesLeft(one)).toHaveAttribute("data-moves", "1");
      await expect(buttons(one.pad)).toHaveText(["Open the next door", "Rest", "Retreat"]);
      await actOn(one.pad, press(one.pad, "retreat"));
      await expect(towerOnBoard(board(one))).toHaveCount(0, { timeout: WAIT_MS });
      // It was the last move, so the turn is over: no moves are left to show and no walk is offered.
      await expect(movesLeft(one)).toHaveAttribute("data-moves", "unavailable");
      await expect(deviceMain(one.pad).locator('button[data-action-id="walk"]')).toHaveCount(0);
      // The group stands where it entered from, and the level keeps its opened room.
      await expect.poll(() => savedGroupSpaces(one.session.databasePath)).toEqual([from]);
      await expect.poll(() => savedTower(one.session.databasePath).found).toEqual(["0-0"]);
    } finally {
      await closeAll(one);
    }

    const none = await startGame(browser, testInfo, { seed, onChapterCard: "~test-tower-open" });
    try {
      // The same room, reached with the last move.
      await walkDownTo(none, 1);
      await actOn(none.pad, press(none.pad, "enter"));
      await actOn(none.pad, press(none.pad, "open"));
      await expect(line(board(none), "shrine")).toHaveText("A shrine. You can rest here.");
      await expect(movesLeft(none)).toHaveAttribute("data-moves", "0");
      await expect(buttons(none.pad)).toHaveText(["Open the next door", "Rest"]);
      await expect(press(none.pad, "retreat")).toHaveCount(0);
    } finally {
      await closeAll(none);
    }
  });

  test("EV-14: with 0 moves left The Warden's room offers only Fight, which starts his battle", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    // The test seed clears every room below The Warden's, so the next door is his.
    const seed = `c507-warden-none~test-event:none~test-at:N-tower-scar-desert${TEST_TOWER_WARDEN}`;
    const game = await startGame(browser, testInfo, { seed });
    try {
      // Entering costs a move, so 1 leaves 0 inside.
      await walkDownTo(game, 1);
      await actOn(game.pad, press(game.pad, "enter"));
      await actOn(game.pad, press(game.pad, "open"));
      await expect(movesLeft(game)).toHaveAttribute("data-moves", "0");
      await expect(deviceMain(game.pad).locator("[data-fight-title]")).toHaveText("The Warden");
      // DEC-687: Retreat costs a move, so with none left only Fight shows (no End turn either).
      await expect(buttons(game.pad)).toHaveText(["Fight"]);
      await expect(press(game.pad, "retreat")).toHaveCount(0);
      await expect(press(game.pad, "end")).toHaveCount(0);
      await expectToolbar(game.pad);
      await actOn(game.pad, press(game.pad, "fight"));
      await expect(game.board.locator("[data-foe-panel] [data-foe-name]")).toHaveText(
        "The Warden",
        { timeout: WAIT_MS },
      );
      // With no move left the battle has no Retreat, so there is no Fight or Retreat? step either:
      // the heroes' picks open at once (C4/10 EV-22).
      await expect(deviceMain(game.pad).locator('[data-round-picker="actions"]')).toBeVisible({
        timeout: WAIT_MS,
      });
      await expect(chooseButton(game.pad, "fight")).toHaveCount(0);
      await expect(chooseButton(game.pad, "retreat")).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-03, EV-04, EV-06 to EV-08, EV-10 to EV-12, EV-14: up to The Warden, with a Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const shrines: Rooms = ["shrine", "shrine"];
    const seed = towerSeed("climb", "30/30", shrines, shrines, shrines);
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
      await expectArt(board(game), ROOM_PAINTING);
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
      await expectArt(board(game), "painting.tower-main-map");
      await shoot(testInfo, "c5-07-level-2", game.pad, game.board);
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
      await expectArt(board(again), "painting.tower-top-map");
      await shoot(testInfo, "c5-07-level-3", again.pad, again.board);
      await actOn(again.pad, press(again.pad, "open"));
      await actOn(again.pad, press(again.pad, "open"));
      await expect(board(again).locator('[data-room="2-1"][data-cleared]')).toHaveCount(1);
      await actOn(again.pad, press(again.pad, "open"));
      // EV-14: the normal room panel, with The Warden's phase-1 painting over the whole TV and no map (#1412).
      await expect(buttons(again.pad)).toHaveText(["Fight", "Retreat"]);
      await expect(deviceMain(again.pad).locator("[data-fight-title]")).toHaveText("The Warden");
      const painting = board(again).locator('[data-tower-painting="foe.warden~phase-1"] img');
      await expect
        .poll(() => painting.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      await expect(board(again).locator("[data-tower-map]")).toHaveCount(0);
      const art = await board(again).locator(".bt-v4-art").boundingBox();
      const shown = await painting.boundingBox();
      // His head is at the top of the painting, so its top edge is on the TV.
      expect(shown?.y ?? 0).toBeGreaterThanOrEqual((art?.y ?? 0) - 1);
      expect(shown?.width ?? 0).toBeGreaterThanOrEqual((art?.width ?? 0) - 1);
      // EV-06 to EV-08: the toolbar and help here, and the way up needed neither the gear nor help.
      await expectToolbar(again.pad);
      await expect(board(again).locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      await shoot(testInfo, "c5-07-ev04-s0-top", again.pad, again.board);
      await compare(browser, testInfo, again, 0, "c5-07-top");
      await checkHelp(again.pad, "tower-screens", HELP);
      await expect(buttons(again.pad)).toHaveText(["Fight", "Retreat"]);
      // EV-07, EV-14: Fight starts The Warden's battle, which hands to the round picker.
      await actOn(again.pad, press(again.pad, "fight"));
      await expect(board(again).locator("[data-foe-panel] [data-foe-name]")).toHaveText(
        "The Warden",
        { timeout: WAIT_MS },
      );
      await expect(chooseButton(again.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
      await expect(board(again).locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      // Quitting here still works with the Tower on screen.
      await quitToSession(again.pad);
    } finally {
      await closeAll(again);
    }
  });
});
