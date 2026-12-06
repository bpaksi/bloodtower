import { type Browser, expect, type TestInfo, test } from "@playwright/test";
import {
  attackAll,
  chooseButton,
  closeAll,
  FOUR,
  type Game,
  quitToSession,
  resumeGame,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain } from "./support/device.ts";

/**
 * C5/02 EV-08: the Warden's phase survives a restart and Continue. A test seed unlocks the Tower
 * with every room below the Warden's cleared, and leaves them one won round above the first line:
 * four heroes start at 23 wounds, the battle at 19, and the round cuts 4.
 */

const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;
const SEED = `c502-e2e~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=19+rolls=w+cards=claw-1${HP}`;

/** After the won round: the Claw is face-up, and 8 cards lie to draw, all 3 Rends among them. */
const expectDeck = async (game: Pick<Game, "board">) => {
  await expect(panel(game)).toHaveAttribute("data-foe-cards-left", "8");
  await expect(panel(game)).toHaveAttribute("data-foe-rends-left", "3");
};

const towerButton = (game: Pick<Game, "pad">, verb: string) =>
  deviceMain(game.pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);

const panel = (game: Pick<Game, "board">) => game.board.locator("[data-foe-panel]");
const strength = (game: Pick<Game, "board">) => panel(game).locator("[data-foe-strength]");

/** The first round, won, up to the next Fight or Retreat. */
const winFirstRound = async (game: Game) => {
  await actOn(game.pad, chooseButton(game.pad, "fight"));
  await attackAll(game);
  await expect(strength(game)).toHaveAttribute("data-foe-strength", "15", { timeout: WAIT_MS });
  await expect
    .poll(
      async () => {
        tick(game, 4_100);
        return chooseButton(game.pad, "fight").count();
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .toBe(1);
};

const run = async (browser: Browser, testInfo: TestInfo) => {
  const first = await startGame(browser, testInfo, { seed: SEED });
  const { databasePath } = first.session;
  try {
    await actOn(first.pad, towerButton(first, "enter"));
    await actOn(first.pad, towerButton(first, "open"));
    // The room panel first (C5/07 EV-14): its Fight starts the battle.
    await expect(panel(first)).toHaveCount(0);
    await actOn(first.pad, towerButton(first, "fight"));
    await expect(panel(first)).toHaveAttribute("data-foe-phase", "1", { timeout: WAIT_MS });
    await expect(panel(first).locator("[data-foe-name]")).toHaveText("The Warden");
    await winFirstRound(first);
    await expect(panel(first)).toHaveAttribute("data-foe-phase", "2");
    await expectDeck(first);
    await quitToSession(first.pad);
  } finally {
    await closeAll(first);
  }

  const again = await resumeGame(browser, testInfo, { databasePath, seed: SEED });
  try {
    await expect(panel(again)).toHaveAttribute("data-foe-phase", "2", { timeout: WAIT_MS });
    await expect(strength(again)).toHaveAttribute("data-foe-strength", "15");
    // The saved deck holds the Rend that phase 2 added.
    await expectDeck(again);
    await expect(chooseButton(again.pad, "fight")).toBeEnabled({ timeout: WAIT_MS });
  } finally {
    await closeAll(again);
  }
};

test.describe("C5/02 the Warden", { tag: "@ipad-only" }, () => {
  test("EV-08: in phase 2, quit, Continue: still phase 2", async ({ browser }, testInfo) => {
    test.setTimeout(300_000);
    await run(browser, testInfo);
  });
});
