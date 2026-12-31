import { expect, type Page, test } from "@playwright/test";
import { waitForBoardAnimationsSettled } from "./support/acceptance.ts";
import { closeAll, type Game, startGame, tick, VILLAGE, WAIT_MS } from "./support/battle.ts";
import { act, actByAction, actOn, betweenTurnButtons, deviceMain } from "./support/device.ts";
import { timedPacks } from "./support/packs.ts";

/**
 * #1386 (DEC-1042) on the TV and the iPad: a side job's days on the objective band, its last day,
 * the prompt that asks for a missed job's skull, and Check the Board with every open job.
 */

const SEED = `side-timers~test-event:none~test-at:${VILLAGE}`;
const CACHE = "The Sunken Grain Cache at Utar's Barrows.";
const SHRINE = "The Shrine at Greater Tombstones.";
const GUARD = "The Last Stand on the Grass Sea.";

const shoot = async ({ board, pad }: Pick<Game, "board" | "pad">, name: string) => {
  await waitForBoardAnimationsSettled(board);
  await board.screenshot({ path: test.info().outputPath(`${name}-tv.png`) });
  await pad.screenshot({ path: test.info().outputPath(`${name}-ipad.png`) });
};

const NOT_PIECES = ':not([data-prompt-id*="pieces-done"])';

/**
 * Presses what a table presses, or lets a beat run out, until `ready`. The Done of a piece prompt is
 * left alone, so the test sees each prompt before it answers.
 */
const playOn = ({ pad, session }: Pick<Game, "pad" | "session">, ready: () => Promise<boolean>) =>
  expect
    .poll(
      async () => {
        if (await ready()) return true;
        const next = betweenTurnButtons(pad, ["continue", "record", "end-turn"])
          .and(pad.locator(NOT_PIECES))
          .first();
        if ((await next.count()) > 0) await actOn(pad, next);
        else tick({ session }, 2_000);
        return false;
      },
      { timeout: 60_000, intervals: [50] },
    )
    .toBe(true);

/** Marks quests won, plays to the next chapter's Set the table, and presses its Done. */
const openChapter = async (game: Pick<Game, "pad" | "session">, won: string) => {
  await game.session.host.applyTestSeed(`~test-quests-done:${won}`);
  const rows = deviceMain(game.pad).locator("[data-table-row]");
  await playOn(game, async () => (await rows.count()) > 0);
  await actByAction(game.pad, "done");
};

const sideJobs = async (board: Page, pad: Page) => {
  await pad.locator('[data-action="menu"]').click();
  await pad.locator('button[data-gear-item="check-the-board"]').click();
  const rows = board.locator("[data-board-check] [data-side-job]");
  await expect(rows.first()).toBeVisible();
  return rows;
};
const closeCheck = (pad: Page) => deviceMain(pad).getByRole("button", { name: "Close" }).click();

test.describe("The side jobs' days", { tag: "@ipad-only" }, () => {
  let packs: Awaited<ReturnType<typeof timedPacks>>;
  test.beforeAll(async () => {
    packs = await timedPacks({ "grain-cache": 2, shrine: 1, "last-stand": 2 });
  });
  test.afterAll(() => packs?.remove());

  test("#1386: they count down, warn on the last day, and ask for a missed job's skull", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const game = await startGame(browser, testInfo, {
      seed: SEED,
      packsDir: packs.packsDir,
      heroes: 4,
    });
    const { board, pad } = game;
    const side = board.locator('[data-objectives] [data-objective="side"]');
    const panel = board.locator('[data-day-panel="piece-task"]');
    const prompt = deviceMain(pad).locator("[data-piece-task]");
    const asked = async () => (await prompt.count()) > 0;
    try {
      // Chapter 2 opens the Cache with 2 days.
      await openChapter(game, "herald+ambush");
      await expect(side).toHaveText(`Side objective${CACHE} 2 days left.`, { timeout: WAIT_MS });
      await expect(side).toHaveAttribute("data-last-day", "false");
      await shoot(game, "1-two-days");

      // The next morning is its last day: the line changes its look, after one glow.
      await playOn(
        game,
        async () => (await side.getAttribute("data-last-day").catch(() => null)) === "true",
      );
      await expect(side).toHaveClass(/is-turning/);
      // It is morning: that night's skulls are off the TV.
      await expect(board.locator("[data-skull-heading]")).toHaveCount(0);
      await expect(side).toHaveText(
        `Side objective${CACHE} Last day. Finish this job before nightfall.`,
      );
      await shoot(game, "2-last-day");
      // A TV opened now shows the last day with no glow.
      await board.reload();
      await expect(side).toHaveAttribute("data-last-day", "true", { timeout: WAIT_MS });
      await expect(side).not.toHaveClass(/is-turning/);

      // Nightfall: the prompt takes the token off and asks for the skull, and the night waits.
      await playOn(game, asked);
      for (const at of [panel, prompt]) {
        await expect(at).toContainText("Take the piece off Utar’s Barrows (East).");
        await expect(at).toContainText("The days ran out.");
        await expect(at).toContainText("The cache is lost. Add 1 skull to Egan's End.");
      }
      await expect(side).toHaveCount(0);
      await shoot(game, "3-missed");
      await act(pad, "pieces-done--grain-cache-expired", "continue");
      await expect(panel).toHaveCount(0);

      // Chapter 3 opens two jobs. The TV shows the one with fewer days, Check the Board both.
      await openChapter(game, "barrow");
      await expect(side).toContainText(SHRINE, { timeout: WAIT_MS });
      await expect(side).toHaveAttribute("data-last-day", "true");
      const rows = await sideJobs(board, pad);
      await expect(rows).toHaveText([
        `Side: ${SHRINE} Last day. Finish this job before nightfall.`,
        `Side: ${GUARD} 2 days left.`,
      ]);
      await shoot(game, "4-check");
      await closeCheck(pad);

      // The Shrine is missed, and the Last Stand's last day takes its place on the TV.
      await playOn(game, asked);
      await expect(prompt).toContainText("Add 1 skull to Greater Tombstones.");
      await shoot(game, "5-shrine-missed");
      await act(pad, "pieces-done--shrine-expired", "continue");
      await playOn(game, async () =>
        ((await side.textContent().catch(() => "")) ?? "").includes("Last day."),
      );
      await expect(side).toContainText(GUARD);
      await expect(side).toHaveClass(/is-turning/);
      await playOn(game, asked);
      await expect(prompt).toContainText("Drop 1 more skull into it with the night's skulls.");
      await shoot(game, "6-last-stand-missed");
    } finally {
      await closeAll(game);
    }
  });
});
