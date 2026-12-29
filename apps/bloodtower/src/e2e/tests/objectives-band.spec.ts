import { expect, type Page, test } from "@playwright/test";
import { finishPieceCheck, waitForBoardAnimationsSettled } from "./support/acceptance.ts";
import {
  closeAll,
  type Game,
  quitToSession,
  resumeGame,
  startGame,
  tick,
  VILLAGE,
  WAIT_MS,
} from "./support/battle.ts";
import { act, actByAction, actOn, deviceMain, pressBetween } from "./support/device.ts";
import { ladderPacks } from "./support/packs.ts";

/**
 * #1382, #1385 on the TV and the iPad: the objective band, the iPad's hint, the prompts that move
 * a quest's piece on the Board, Check the Board, and Continue's piece check. The pack is the
 * fixture with The Ruined Keep's own objectives and pieces.
 */

const SEED = `objectives~test-event:none~test-at:${VILLAGE}`;

const band = (board: Page, slot: string) =>
  board.locator(`[data-objectives] [data-objective="${slot}"] [data-objective-line]`);
const button = (pad: Page, prompt: string) =>
  deviceMain(pad).locator(`button[data-prompt-id*="${prompt}"]:not([disabled])`).first();

/** Where the band breaks: off the page, on another part of the TV, cut, or too small to read. */
const bandFaults = (board: Page) =>
  board.evaluate(() => {
    const faults: string[] = [];
    const root = document.querySelector("[data-objectives]");
    if (!root) return ["no objective band"];
    const box = root.getBoundingClientRect();
    if (box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) {
      faults.push(`it leaves the page: ${box.bottom} of ${innerHeight}`);
    }
    for (const selector of [
      "[data-board-frame]",
      "[data-caption-band]",
      "[data-board-lantern]",
      "[data-rail]",
    ]) {
      for (const other of document.querySelectorAll(selector)) {
        const at = other.getBoundingClientRect();
        if (
          box.left < at.right - 1 &&
          at.left < box.right - 1 &&
          box.top < at.bottom - 1 &&
          at.top < box.bottom - 1
        ) {
          faults.push(`it covers ${selector}`);
        }
      }
    }
    for (const line of root.querySelectorAll<HTMLElement>("[data-objective-line]")) {
      const style = getComputedStyle(line);
      const rows = Math.round(line.offsetHeight / Number.parseFloat(style.lineHeight));
      if (rows > 2) faults.push(`${rows} rows: ${line.textContent}`);
      if (line.scrollWidth > line.clientWidth + 1) faults.push(`cut: ${line.textContent}`);
      if (innerHeight > 800 && Number.parseFloat(style.fontSize) < 27.99) {
        faults.push(`${style.fontSize}: ${line.textContent}`);
      }
    }
    return faults;
  });

const expectBandFits = async (board: Page, name: string) => {
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 720],
  ] as const) {
    await board.setViewportSize({ width, height });
    await waitForBoardAnimationsSettled(board);
    expect.soft(await bandFaults(board), `${name} at ${width}x${height}`).toEqual([]);
    await board.screenshot({ path: test.info().outputPath(`${name}-${width}x${height}.png`) });
  }
  await board.setViewportSize({ width: 1920, height: 1080 });
};

/** Check the Board on the TV: the whole sheet is on the page, and nothing in it is cut (#1382). */
const expectCheckFits = async (board: Page, name: string) => {
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1280, 720],
  ] as const) {
    await board.setViewportSize({ width, height });
    await waitForBoardAnimationsSettled(board);
    const faults = await board.locator('[data-panel="check-the-board"]').evaluate((sheet) => {
      const box = sheet.getBoundingClientRect();
      const out: string[] = [];
      if (box.top < 0 || box.bottom > innerHeight || box.left < 0 || box.right > innerWidth) {
        out.push(`the sheet leaves the page: ${box.top} to ${box.bottom}`);
      }
      for (const row of sheet.querySelectorAll("h2, h3, p, li")) {
        const at = row.getBoundingClientRect();
        if (at.bottom > box.bottom || at.right > box.right || at.left < box.left) {
          out.push(`cut: ${row.textContent}`);
        }
        const over = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        if (!over || !sheet.contains(over)) out.push(`covered: ${row.textContent}`);
      }
      return out;
    });
    expect.soft(faults, `${name} at ${width}x${height}`).toEqual([]);
    await board.screenshot({ path: test.info().outputPath(`${name}-${width}x${height}.png`) });
  }
  await board.setViewportSize({ width: 1920, height: 1080 });
};

const shoot = async (game: Pick<Game, "board" | "pad">, name: string) => {
  await waitForBoardAnimationsSettled(game.board);
  await game.board.screenshot({ path: test.info().outputPath(`${name}-tv.png`) });
  await game.pad.screenshot({ path: test.info().outputPath(`${name}-ipad.png`) });
};

/**
 * What a table presses to play a day out. Not `done`: Set the table offers it, and pressing it
 * would close the very screen `winChapter` waits for.
 */
const DAY_PRESSES = { actions: ["continue", "record", "end-turn"] };

/** Presses what a table presses between turns, or lets a beat run out, until `ready`. */
const playOn = (game: Pick<Game, "pad" | "session">, ready: () => Promise<boolean>) =>
  expect
    .poll(
      async () => {
        if (await ready()) return true;
        if (!(await pressBetween(game.pad, DAY_PRESSES))) tick(game, 2_000);
        return false;
      },
      { timeout: 60_000, intervals: [50] },
    )
    .toBe(true);

/** Marks quests won, then plays the day out to the next chapter's Set the table. */
const winChapter = async (game: Pick<Game, "pad" | "session">, quests: string) => {
  await game.session.host.applyTestSeed(`~test-quests-done:${quests}`);
  const rows = deviceMain(game.pad).locator("[data-table-row]");
  await playOn(game, async () => (await rows.count()) > 0);
};

const openCheck = async (pad: Page) => {
  await pad.locator('[data-action="menu"]').click();
  await pad.locator('button[data-gear-item="check-the-board"]').click();
};

test.describe("Objectives and Board pieces", { tag: "@ipad-only" }, () => {
  let packs: Awaited<ReturnType<typeof ladderPacks>>;
  test.beforeAll(async () => {
    packs = await ladderPacks();
  });
  test.afterAll(() => packs?.remove());

  test("#1382, #1385: from Tomas to chapter 3, with every piece asked for and Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(240_000);
    const from = { seed: SEED, packsDir: packs.packsDir };
    const game = await startGame(browser, testInfo, { ...from, heroes: 4 });
    const { board, pad } = game;
    let open = true;
    try {
      // Chapter 1 opens on Tomas, and the band has no side job.
      await expect(band(board, "current")).toHaveText("Hear Tomas at the well in Egan's End.", {
        timeout: WAIT_MS,
      });
      await expect(band(board, "goal")).toHaveText(/winter grain home before spring/);
      await expect(band(board, "side")).toHaveCount(0);
      await expectBandFits(board, "1-start");
      await shoot(game, "1-start");

      // Tomas is heard. A hero is named, the party leaves, and the two prompts come one by one.
      await actByAction(pad, "enter");
      await actOn(pad, button(pad, "pick--quest"));
      await actOn(pad, button(pad, "--qopt--take-the-job"));
      const prompt = deviceMain(pad).locator("[data-piece-task]");
      await expect
        .poll(
          async () => {
            if ((await prompt.count()) > 0) return true;
            const next = deviceMain(pad)
              .locator('button[data-prompt-id*="--qhero--"], button[data-action-id="leave"]')
              .and(pad.locator(":enabled"));
            if ((await next.count()) > 0) await actOn(pad, next.first());
            else tick(game, 2_000);
            return false;
          },
          { timeout: WAIT_MS, intervals: [50] },
        )
        .toBe(true);
      const panel = board.locator('[data-day-panel="piece-task"]');
      await expect(panel).toContainText("Take the piece off Egan’s End (North).");
      await expect(prompt).toContainText("Take the piece off Egan’s End (North).");
      await expect(deviceMain(pad).locator('button[data-action-id="walk"]:enabled')).toHaveCount(0);
      await shoot(game, "2-take-off");
      await act(pad, "pieces-done--herald-done", "continue");
      await expect(panel).toContainText("Put a Foe token on Muted Forest");
      await shoot(game, "3-foe-token");
      await act(pad, "pieces-done--herald-opens", "continue");
      await expect(panel).toHaveCount(0);
      await expect(band(board, "current")).toHaveText("Clear the forest road at Muted Forest.");

      // Check the Board says it all again, with the clue and the piece by its space.
      await openCheck(pad);
      const check = board.locator("[data-board-check]");
      await expect(check.locator("[data-board-clues] li")).toHaveCount(1);
      await expect(check.locator('[data-quest="ambush"]')).toContainText(
        "Foe token on Muted Forest",
      );
      await expect(check.locator("[data-board-warden]")).toHaveCount(0);
      await expectCheckFits(board, "4-check");
      await shoot(game, "4-check");
      await deviceMain(pad).getByRole("button", { name: "Close" }).click();

      // Chapter 2: both Dungeon tokens by place, then a side job in the band.
      await winChapter(game, "herald+ambush");
      await expect(board.locator("[data-table-row]")).toHaveText([/Dungeon token/]);
      await shoot(game, "5-chapter-2-table");
      await actByAction(pad, "done");
      await expect(band(board, "current")).toContainText("The Keep Below", { timeout: WAIT_MS });
      await expect(band(board, "side")).toContainText("The Sunken Grain Cache");
      await expectBandFits(board, "6-chapter-2");
      await shoot(game, "6-chapter-2");

      // The Barrow is won: the goal changes and chapter 3 asks for its pieces.
      await winChapter(game, "barrow");
      await expect(board.locator("[data-table-row]")).toHaveText([
        /Greater Tombstones.*Howling Desert/,
        /Foe token on the Grass Sea/,
      ]);
      await shoot(game, "7-chapter-3-table");
      await actByAction(pad, "done");
      const goal = board.locator('[data-objective="goal"]');
      await expect(goal).toContainText("Stop the Warden", { timeout: WAIT_MS });
      await expect(goal).toHaveAttribute("data-goal-changed", "true");
      await expect(band(board, "side")).toBeVisible();
      await expectBandFits(board, "8-chapter-3");
      await shoot(game, "8-chapter-3");
      await openCheck(pad);
      await expect(check.locator("[data-board-clues] li")).toHaveCount(3);
      await expectCheckFits(board, "9-check");
      await shoot(game, "9-check");
      await deviceMain(pad).getByRole("button", { name: "Close" }).click();

      await quitToSession(pad);
      open = false;
      await closeAll(game);

      // Continue: every piece by name and place, and the band as it was.
      const back = await resumeGame(browser, testInfo, {
        ...from,
        databasePath: game.session.databasePath,
      });
      try {
        await finishPieceCheck(back.pad);
        await expect(back.board.locator('[data-objective="goal"]')).toContainText(
          "Stop the Warden",
        );
        await openCheck(back.pad);
        await expect(back.board.locator("[data-board-clues] li")).toHaveCount(3);
      } finally {
        await closeAll(back);
      }
    } finally {
      if (open) await closeAll(game);
    }
  });
});
