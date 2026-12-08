import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { openDatabase } from "../../server/db/client.ts";
import { projectGameRecords } from "../../server/events/gameStats.ts";
import { createEventStore } from "../../server/events/store.ts";
import {
  attackAll,
  checkHelp,
  chooseButton,
  closeAll,
  expectToolbar,
  FOUR,
  type Game,
  type GameOptions,
  padsOf,
  quitToSession,
  reportNarrationEnded,
  resumeGame,
  startGame,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain } from "./support/device.ts";
import { measureMockup } from "./support/mockupDiff.ts";

/**
 * C5/09: the last choice and the two endings on the Story board and the iPads. A test seed leaves
 * only The Warden, two wounds from falling.
 */

const BRIEF = "C5/09-finale-and-endings";
const HP = `~test-hp:${FOUR.map((id) => `${id}=30/30`).join(",")}`;
const SEED = `c509-e2e~test-event:none~test-at:N-tower-scar-desert~test-tower-warden~test-battle:wounds=2+rolls=w+cards=claw-1${HP}`;
const SHATTER = "break-the-seal";
const SWEAR = "swear-the-oath";
const LINE =
  "The Warden falls. Beneath the keep lies the shard he swore to guard. Shatter it for good, or swear his oath and guard it in his place.";
const TIE = "A tie. Vote once more.";
const TIE_AGAIN = "Tied again. The draw decides.";
const DECIDED = "The choice is made.";
const SHATTERED = "The shard shatters. The Tower's call goes quiet, and the roads are yours.";
const HOLDS =
  "You swear his oath and take up his watch. The Tower called to him once. It will call to you.";
const HELP =
  "Each hero taps Shatter the shard or Swear the oath. A tie means one more vote, then the app draws.";

type Table = Pick<Game, "session" | "pad" | "board" | "pad2" | "more">;

const towerButton = (pad: Page, verb: string) =>
  deviceMain(pad).locator(`button[data-action-id="tower"][data-prompt-id$="--${verb}"]`);

const votes = (pad: Page) => deviceMain(pad).locator('button[data-action-id="last-choice"]');

const pads = (table: Table) => padsOf(table as Game);

/** Runs the host's 4 s beats until the check holds. */
const tickUntil = async (table: Table, check: () => Promise<boolean>) => {
  await expect
    .poll(
      async () => {
        if (await check()) return true;
        tick(table, 4_100);
        return false;
      },
      { timeout: WAIT_MS, intervals: [500] },
    )
    .toBe(true);
};

/** The Warden falls: every iPad is asked. */
const playToVote = async (
  browser: Browser,
  testInfo: TestInfo,
  options: Omit<GameOptions, "seed">,
): Promise<Game> => {
  const game = await startGame(browser, testInfo, { ...options, seed: SEED });
  await actOn(game.pad, towerButton(game.pad, "enter"));
  await actOn(game.pad, towerButton(game.pad, "open"));
  await actOn(game.pad, towerButton(game.pad, "fight"));
  await expect(towerButton(game.pad, "fight")).toHaveCount(0, { timeout: WAIT_MS });
  await actOn(game.pad, chooseButton(game.pad, "fight"));
  await attackAll(game);
  await tickUntil(game, async () => (await votes(game.pad).count()) > 0);
  return game;
};

/** One hero's own vote, from the iPad that holds them. */
const vote = async (table: Table, heroId: string, option: string, round = 1) => {
  const all = pads(table);
  const pad = all.length > 1 ? all[FOUR.indexOf(heroId as (typeof FOUR)[number])] : all[0];
  if (!pad) throw new Error(`No iPad holds ${heroId}.`);
  const button = deviceMain(pad).locator(
    `button[data-prompt-id="vote--${round}--${heroId}--${option}"]`,
  );
  await actOn(pad, button);
  await expect(button).toHaveCount(0, { timeout: WAIT_MS });
};

const voteAll = async (table: Table, options: readonly string[], round = 1) => {
  for (const [at, option] of options.entries()) {
    await vote(table, FOUR[at] ?? "", option, round);
  }
};

const stage = (table: Table, name: string) =>
  expect(table.board.locator("main.bt-board")).toHaveAttribute("data-outcome-stage", name, {
    timeout: WAIT_MS,
  });

/** The chapter's "Cleared" stamp and close Scroll (C3/15) play before the ending's first beat. */
const toEnding = async (table: Table, name: "drawn" | "closing") => {
  await tickUntil(
    table,
    async () =>
      (await table.board.locator("main.bt-board").getAttribute("data-outcome-stage")) !== null,
  );
  await stage(table, name);
};

/** The line holds until its audio ends, or for 4 s with no clip (EV-10, EV-11). */
const endLine = async (table: Table, lineId: string) => {
  const clip = await table.board.locator("audio[data-outcome-audio]").count();
  if (clip > 0) await reportNarrationEnded(table.board, lineId);
  else tick(table, 4_100);
};

const shownEvents = (databasePath: string): number => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const gameId = projectGameRecords(store)[0]?.gameId ?? "";
    return store.listEvents(gameId).filter((row) => row.kind === "outcome.shown").length;
  } finally {
    opened.close();
  }
};

/** From the ending's line through the outcome scene to Game stats, with no press. */
const finishEnding = async (table: Table, line: string, lineId: string) => {
  await stage(table, "closing");
  await expect(table.board.locator("[data-outcome-lead]")).toHaveText(DECIDED);
  await expect(table.board.locator("[data-outcome-caption]")).toHaveText(line);
  await expect(table.board.locator("main.bt-board button")).toHaveCount(0);
  await endLine(table, lineId);
  await stage(table, "scene");
  await expect(table.board.locator("[data-outcome-caption]")).toHaveText("Chapter cleared.");
  tick(table, 4_100);
  await stage(table, "summary");
  tick(table, 4_100);
  await expect(deviceMain(table.pad)).toHaveAttribute("data-screen", "session", {
    timeout: WAIT_MS,
  });
};

test.describe("C5/09 the last choice and the endings", { tag: "@ipad-only" }, () => {
  test("four iPads: the vote, a tie, a Vote for offer, then the shattered ending", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await playToVote(browser, testInfo, { layout: "four-pads" });
    const { board } = game;
    try {
      const all = pads(game);
      for (const pad of all) {
        await expect(votes(pad)).toHaveText(["Shatter the shard", "Swear the oath"]);
      }
      await expect(board.locator("[data-vote-line]")).toHaveText(LINE);
      await expect(board.locator("[data-vote-together]")).toHaveText("Choose together.");
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "finale-and-endings", HELP);
      await measureMockup(browser, testInfo, board, {
        brief: BRIEF,
        tab: "s=0",
        device: "board",
        name: "board-last-choice",
      });
      await measureMockup(browser, testInfo, game.pad, {
        brief: BRIEF,
        tab: "s=0",
        device: "ipad",
        name: "ipad-last-choice",
      });

      await vote(game, "hero-a", SHATTER);
      await expect(board.locator('[data-voter="hero-a"]')).toHaveAttribute("data-voted", "true");
      await expect(board.locator('[data-voter="hero-b"]')).toHaveAttribute("data-voted", "false");
      await expect(deviceMain(game.pad).locator("h2.bt-title")).toHaveText("See the Story board.");
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "finale-and-endings", HELP);
      await measureMockup(browser, testInfo, board, {
        brief: BRIEF,
        tab: "s=1",
        device: "board",
        name: "board-ticks",
      });
      await vote(game, "hero-b", SHATTER);
      await vote(game, "hero-c", SWEAR);
      await vote(game, "hero-d", SWEAR);

      // The tie: one more vote.
      await expect(board.locator("[data-vote-tie]")).toHaveText(TIE, { timeout: WAIT_MS });
      await expect(deviceMain(game.pad).locator("h2.bt-title")).toHaveText(TIE);
      await expect(votes(game.pad)).toHaveCount(2);
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "finale-and-endings", HELP);
      await measureMockup(browser, testInfo, board, {
        brief: BRIEF,
        tab: "s=2",
        device: "board",
        name: "board-tie",
      });
      await measureMockup(browser, testInfo, game.pad, {
        brief: BRIEF,
        tab: "s=2",
        device: "ipad",
        name: "ipad-tie",
      });

      // Three vote; the fourth seat stays silent for 30 s and the others are offered its vote.
      await vote(game, "hero-a", SHATTER, 2);
      await vote(game, "hero-b", SHATTER, 2);
      await vote(game, "hero-c", SWEAR, 2);
      await expect(game.pad.locator("[data-vote-for]")).toHaveCount(0);
      tick(game, 30_100);
      const offer = game.pad.locator('[data-vote-for="hero-d"]');
      await expect(offer.getByRole("button")).toHaveText(["Shatter the shard", "Swear the oath"], {
        timeout: WAIT_MS,
      });
      const silent = all[3];
      if (!silent) throw new Error("No fourth iPad.");
      await expect(silent.locator("[data-vote-for]")).toHaveCount(0);
      // Nothing voted by itself: the silent seat still holds its own two buttons.
      await expect(votes(silent)).toHaveCount(2);
      await actOn(game.pad, offer.getByRole("button", { name: "Shatter the shard" }));

      await toEnding(game, "closing");
      await expect(board.locator("audio[data-outcome-audio]")).toHaveAttribute(
        "data-outcome-audio",
        "finale-win.shattered~vo-01",
      );
      await expect(deviceMain(game.pad).locator("[data-see-board]")).toHaveText(
        "See the Story board.",
      );
      await expect(deviceMain(game.pad).locator("[data-tick-auto]")).toHaveText(
        "Moves on by itself.",
      );
      await expectToolbar(game.pad);
      await checkHelp(game.pad, "finale-and-endings", HELP);
      await measureMockup(browser, testInfo, board, {
        brief: BRIEF,
        tab: "s=3",
        device: "board",
        name: "board-shattered",
      });
      await measureMockup(browser, testInfo, game.pad, {
        brief: BRIEF,
        tab: "s=3",
        device: "ipad",
        name: "ipad-shattered",
      });
      await expect(board.locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      await finishEnding(game, SHATTERED, "finale-win.shattered~vo-01");
      expect(shownEvents(game.session.databasePath)).toBe(1);
    } finally {
      await closeAll(game);
    }
  });

  test("votes survive Continue, a second tie is drawn, one outcome scene", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const first = await playToVote(browser, testInfo, {});
    const { databasePath } = first.session;
    try {
      await vote(first, "hero-a", SHATTER);
      await vote(first, "hero-b", SHATTER);
      await quitToSession(first.pad);
    } finally {
      await closeAll(first);
    }

    const again = await resumeGame(browser, testInfo, { databasePath, seed: SEED });
    try {
      await expect(again.board.locator('[data-voted="true"]')).toHaveCount(2, {
        timeout: WAIT_MS,
      });
      await expect(votes(again.pad)).toHaveCount(4);
      await vote(again, "hero-c", SWEAR);
      await vote(again, "hero-d", SWEAR);
      await expect(again.board.locator("[data-vote-tie]")).toHaveText(TIE, { timeout: WAIT_MS });
      await voteAll(again, [SHATTER, SHATTER, SWEAR, SWEAR], 2);

      await toEnding(again, "drawn");
      await expect(again.board.locator("[data-outcome-caption]")).toHaveText(TIE_AGAIN);
      await expect(again.board.getByText(SHATTERED)).toHaveCount(0);
      await expect(again.board.getByText(HOLDS)).toHaveCount(0);
      tick(again, 4_100);
      await stage(again, "closing");
      await expect(again.board.locator("[data-outcome-lead]")).toHaveText(DECIDED);
    } finally {
      await closeAll(again);
    }

    // A restart on the ending's line: the same ending, and still one outcome scene.
    const last = await resumeGame(browser, testInfo, { databasePath, seed: SEED });
    try {
      await stage(last, "closing");
      const line = await last.board.locator("[data-outcome-caption]").textContent();
      expect([SHATTERED, HOLDS]).toContain(line);
      await finishEnding(
        last,
        line ?? "",
        line === SHATTERED ? "finale-win.shattered~vo-01" : "finale-win.oath~vo-01",
      );
      expect(shownEvents(databasePath)).toBe(1);
    } finally {
      await closeAll(last);
    }
  });

  test("a solo hero's offer is on the Story board, and the oath ending plays", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await playToVote(browser, testInfo, { heroes: 1 });
    try {
      tick(game, 30_100);
      const offer = game.board.locator('[data-vote-for="hero-a"]');
      await expect(offer.locator("[data-vote-option]")).toHaveText(
        ["Shatter the shard", "Swear the oath"],
        { timeout: WAIT_MS },
      );
      await expect(votes(game.pad)).toHaveCount(2);
      await vote(game, "hero-a", SWEAR);
      await toEnding(game, "closing");
      await measureMockup(browser, testInfo, game.board, {
        brief: BRIEF,
        tab: "s=4",
        device: "board",
        name: "board-holds",
      });
      await finishEnding(game, HOLDS, "finale-win.oath~vo-01");
      expect(shownEvents(game.session.databasePath)).toBe(1);
    } finally {
      await closeAll(game);
    }
  });
});
