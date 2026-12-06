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
 * C5/03 EV-04: the resolved last choice survives Continue. A test seed leaves only The Warden, two
 * wounds from falling. He falls, four heroes on one iPad vote to shatter the shard, and the game is
 * quit on the win scene, before the chosen ending's line. After a host restart and Continue the
 * ending is still the shattered one and no vote is asked.
 */

const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;
const SEED = `c503-e2e~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w+cards=claw-1${HP}`;
const SHATTERED = "The shard shatters. The Tower's call goes quiet, and the roads are yours.";

const towerButton = (game: Pick<Game, "pad">, verb: string) =>
  deviceMain(game.pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);

const votes = (game: Pick<Game, "pad">) =>
  deviceMain(game.pad).locator('button[data-action-id="last-choice"]');

/** Runs the host's 4 s beats until the check holds. */
const tickUntil = async (game: Pick<Game, "session">, check: () => Promise<boolean>) => {
  await expect
    .poll(
      async () => {
        if (await check()) return true;
        tick(game, 4_100);
        return false;
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .toBe(true);
};

const run = async (browser: Browser, testInfo: TestInfo) => {
  const first = await startGame(browser, testInfo, { seed: SEED });
  const { databasePath } = first.session;
  try {
    await actOn(first.pad, towerButton(first, "enter"));
    await actOn(first.pad, towerButton(first, "open"));
    // The room panel first (C5/07 EV-14): its Fight starts the battle.
    await actOn(first.pad, towerButton(first, "fight"));
    // The room panel's own Fight button ends with `--fight` too, so wait for it to go.
    await expect(towerButton(first, "fight")).toHaveCount(0, { timeout: WAIT_MS });
    await actOn(first.pad, chooseButton(first.pad, "fight"));
    await attackAll(first);
    // The Warden falls: each of the four heroes is asked, with both options.
    await tickUntil(first, async () => (await votes(first).count()) === FOUR.length * 2);
    for (const heroId of FOUR) {
      await actOn(
        first.pad,
        deviceMain(first.pad).locator(
          `button[data-prompt-id="vote--1--${heroId}--break-the-seal"]`,
        ),
      );
    }
    await expect(votes(first)).toHaveCount(0, { timeout: WAIT_MS });
    await tickUntil(
      first,
      async () => (await first.board.getByText("Chapter cleared.").count()) > 0,
    );
    await expect(first.board.getByText(SHATTERED)).toHaveCount(0);
    await quitToSession(first.pad);
  } finally {
    await closeAll(first);
  }

  const again = await resumeGame(browser, testInfo, { databasePath, seed: SEED });
  try {
    await expect(votes(again)).toHaveCount(0);
    await tickUntil(again, async () => (await again.board.getByText(SHATTERED).count()) > 0);
    await expect(votes(again)).toHaveCount(0);
  } finally {
    await closeAll(again);
  }
};

test.describe("C5/03 the last choice", { tag: "@ipad-only" }, () => {
  test("EV-04: shatter the shard, quit before the ending, Continue: still shattered", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    await run(browser, testInfo);
  });
});
