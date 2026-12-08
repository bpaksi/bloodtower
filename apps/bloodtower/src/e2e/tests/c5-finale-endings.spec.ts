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
import { actOn, deviceMain, holdsFor } from "./support/device.ts";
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

type HeldWindow = { __btHeld: Array<() => void> | null; __btRelease: () => number };

/**
 * The board ends the finale line itself (its clip's end, or 4 s after a refused start), which would
 * race the checks on the line. This holds the board's report until the test lets it go.
 */
const holdLineEnd = async (board: Page): Promise<void> => {
  await board.addInitScript(() => {
    const win = window as unknown as HeldWindow;
    const send = WebSocket.prototype.send;
    win.__btHeld = [];
    WebSocket.prototype.send = function (this: WebSocket, data) {
      if (win.__btHeld && typeof data === "string" && data.includes('"finale-win.')) {
        win.__btHeld.push(() => send.call(this, data));
        return;
      }
      send.call(this, data);
    };
    win.__btRelease = () => {
      const held = win.__btHeld ?? [];
      win.__btHeld = null;
      for (const go of held) go();
      return held.length;
    };
  });
};

/** Sends what was held, and stops holding. Returns how many reports the board had made. */
const releaseLineEnd = (board: Page) =>
  board.evaluate(() => (window as unknown as HeldWindow).__btRelease());

const clipState = (board: Page) =>
  board.locator("audio[data-outcome-audio]").evaluate((node) => {
    const audio = node as HTMLAudioElement;
    return { playing: !audio.paused && !audio.ended, ended: audio.ended };
  });

/** Ends the line for a test that does not watch the clip itself. */
const endLine = async (table: Table, lineId: string) => {
  await releaseLineEnd(table.board);
  await reportNarrationEnded(table.board, lineId);
};

/** The ending's flag, as often as the saved state log has it (EV-13). */
const endingFlags = (databasePath: string): string[] => {
  const opened = openDatabase(databasePath);
  try {
    const store = createEventStore(opened.db);
    const gameId = store.getAutosave()?.gameId;
    const checkpoint = gameId ? store.lastCheckpoint(gameId) : null;
    if (!checkpoint) throw new Error("The host saved no checkpoint.");
    const state = JSON.parse(checkpoint.stateJson) as { quests?: { log: string[] } | null };
    return (state.quests?.log ?? []).filter((row) =>
      ["flag:seal-broken", "flag:oath-sworn"].includes(row),
    );
  } finally {
    opened.close();
  }
};

/** A quiet table on one iPad: one line names everyone, and nothing is cut off at 1920×1080. */
const expectQuietBoard = async (board: Page, first: "[data-vote-line]" | "[data-vote-tie]") => {
  await expect(board.locator("[data-vote-waiting]")).toHaveText(
    /^Waiting on: [^,]+, [^,]+, [^,]+, [^,]+\.$/,
    { timeout: WAIT_MS },
  );
  await expect(board.locator("[data-vote-for]")).toHaveCount(0);
  const frame = board.locator(".bt-last-choice");
  await expect(frame).toBeInViewport({ ratio: 1 });
  await expect(board.locator(first)).toBeInViewport({ ratio: 1 });
  await expect(board.locator("[data-vote-waiting]")).toBeInViewport({ ratio: 1 });
  expect(await frame.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeLessThan(2);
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
const finishEnding = async (table: Table, line: string, end: () => Promise<void>) => {
  await stage(table, "closing");
  await expect(table.board.locator("[data-outcome-lead]")).toHaveText(DECIDED);
  await expect(table.board.locator("[data-outcome-caption]")).toHaveText(line);
  await expect(table.board.locator("main.bt-board button")).toHaveCount(0);
  await end();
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
    const game = await playToVote(browser, testInfo, {
      layout: "four-pads",
      onBoard: holdLineEnd,
    });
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
      // The fourth hero's Swear comes through another iPad's offer, so the presser's pick counts.
      tick(game, 30_100);
      const swear = game.pad.locator('[data-vote-for="hero-d"]');
      await actOn(game.pad, swear.getByRole("button", { name: "Swear the oath" }));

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
      // A real board has been pressed before play, which lets the browser start audio.
      await board.locator("body").click({ position: { x: 5, y: 5 } });
      await actOn(game.pad, offer.getByRole("button", { name: "Shatter the shard" }));

      await toEnding(game, "closing");
      await expect(board.locator("audio[data-outcome-audio]")).toHaveAttribute(
        "data-outcome-audio",
        "finale-win.shattered~vo-01",
      );
      await expect(board.locator("[data-outcome-caption]")).toHaveText(SHATTERED);
      // EV-11: past 4 s on the host's clock, with the clip still playing, the line holds.
      await expect.poll(async () => (await clipState(board)).playing).toBe(true);
      tick(game, 4_500);
      await holdsFor(500, () => stage(game, "closing"));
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
      // EV-06: the clip plays to its end, and the board's report of that end moves the beat on.
      await finishEnding(game, SHATTERED, async () => {
        await expect
          .poll(async () => (await clipState(board)).ended, { timeout: WAIT_MS })
          .toBe(true);
        await stage(game, "closing");
        expect(await releaseLineEnd(board)).toBeGreaterThan(0);
      });
      expect(shownEvents(game.session.databasePath)).toBe(1);
    } finally {
      await closeAll(game);
    }
  });

  test("four heroes on one iPad: a quiet vote is one line, with nothing cut off", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await playToVote(browser, testInfo, {});
    try {
      tick(game, 30_100);
      await expectQuietBoard(game.board, "[data-vote-line]");
      await expect(game.board.locator("[data-vote-together]")).toBeInViewport({ ratio: 1 });
      await expect(game.board.locator("[data-vote-option]")).toHaveCount(2);
      // The shared iPad keeps each hero's own two buttons, and draws no offer.
      await expect(votes(game.pad)).toHaveCount(8);
      await expect(game.pad.locator("[data-vote-for]")).toHaveCount(0);

      await voteAll(game, [SHATTER, SHATTER, SWEAR, SWEAR]);
      await expect(game.board.locator("[data-vote-tie]")).toHaveText(TIE, { timeout: WAIT_MS });
      tick(game, 30_100);
      await expectQuietBoard(game.board, "[data-vote-tie]");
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

    const resume = { databasePath, seed: SEED, onBoard: holdLineEnd };
    const again = await resumeGame(browser, testInfo, resume);
    let flagged: string[] = [];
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
      flagged = endingFlags(databasePath);
      expect(flagged).toHaveLength(1);
    } finally {
      await closeAll(again);
    }

    // A restart on the ending's line: the same ending, and still one outcome scene.
    const last = await resumeGame(browser, testInfo, resume);
    try {
      await stage(last, "closing");
      const line = await last.board.locator("[data-outcome-caption]").textContent();
      const shattered = flagged[0] === "flag:seal-broken";
      expect(line).toBe(shattered ? SHATTERED : HOLDS);
      // EV-13: the flag is in the state log once, on the beat shown again and on the next one.
      expect(endingFlags(databasePath)).toEqual(flagged);
      await finishEnding(last, line ?? "", async () => {
        await endLine(last, shattered ? "finale-win.shattered~vo-01" : "finale-win.oath~vo-01");
        await stage(last, "scene");
        expect(endingFlags(databasePath)).toEqual(flagged);
      });
      expect(shownEvents(databasePath)).toBe(1);
    } finally {
      await closeAll(last);
    }
  });

  test("the Volume panel open on the vote comes back closed after a restart", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    // Volume needs a tower: the gear greys it out without one.
    const first = await playToVote(browser, testInfo, { tower: true });
    const { databasePath } = first.session;
    try {
      await first.pad.locator('[data-action="menu"]').click();
      await first.pad.locator('[data-menu] [data-gear-item="volume"]').click();
      await expect(first.board.locator('[data-panel="volume"]')).toBeVisible();
      await expect(first.board.locator("main.bt-board")).toHaveAttribute("data-paused", "true");
    } finally {
      await closeAll(first);
    }

    const again = await resumeGame(browser, testInfo, {
      databasePath,
      seed: SEED,
      goOnWithoutTower: true,
    });
    try {
      await expect(votes(again.pad)).toHaveCount(8, { timeout: WAIT_MS });
      await expect(again.pad.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(again.board.locator("[data-menu], [data-panel]")).toHaveCount(0);
      await expect(again.board.locator("main.bt-board")).toHaveAttribute("data-paused", "false");
      await expectToolbar(again.pad);
    } finally {
      await closeAll(again);
    }
  });

  test("a solo hero's offer is on the Story board, and the oath ending plays", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(300_000);
    const game = await playToVote(browser, testInfo, { heroes: 1, onBoard: holdLineEnd });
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
      await expect(deviceMain(game.pad).locator("[data-see-board]")).toHaveText(
        "See the Story board.",
      );
      await measureMockup(browser, testInfo, game.pad, {
        brief: BRIEF,
        tab: "s=4",
        device: "ipad",
        name: "ipad-holds",
      });
      await finishEnding(game, HOLDS, () => endLine(game, "finale-win.oath~vo-01"));
      expect(shownEvents(game.session.databasePath)).toBe(1);
    } finally {
      await closeAll(game);
    }
  });
});
