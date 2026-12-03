import { expect, type Page, test } from "@playwright/test";
import {
  attackButton,
  battleSeed,
  checkHelp,
  chooseButton,
  closeAll,
  expectToolbar,
  type Game,
  playToBattle,
  quitToSession,
  resumeGame,
  shoot,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { actOn, deviceMain, holdsFor } from "./support/device.ts";

/**
 * C4/10 (UI-027, DEC-129, PT-20) and the C4/02 Playwright halves: the round picker on the iPads
 * through the real host. Two iPads share one group (one holds three heroes, the other holds one), so
 * "the other iPad" is real. Time is the host's fake wait clock: the silent seat's 30 s is moved
 * with `tick`, never waited for.
 */

const HOLD_MS = 400;
const PICKER_HELP =
  "Choose Fight or Retreat, then each hero picks Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard. The round starts when everyone has picked.";

const board = (game: Pick<Game, "board">) => game.board;
const pickFor = (pad: Page) => pad.locator("main.bt-device [data-pick-for]");
/** A silent hero with no other iPad is named on the Story board, never on an iPad (DEC-928). */
const boardPickFor = (board: Page) => board.locator("[data-board-pick-for]");
const waiting = (page: Page) => page.locator("[data-battle-waiting]");
const result = (page: Page) => page.locator("[data-battle-result]");
const picker = (pad: Page, state: string) =>
  pad.locator(`main.bt-device [data-round-picker="${state}"]`);

const second = (game: Game): Page => {
  if (!game.pad2) throw new Error("This game has no second iPad.");
  return game.pad2;
};

/** Fight on `pad`; the picks of every hero it holds, except the ones named. */
const fightFrom = async (pad: Page) => {
  await actOn(pad, chooseButton(pad, "fight"));
};
const attack = async (pad: Page, ...heroIds: string[]) => {
  for (const heroId of heroIds) await actOn(pad, attackButton(pad, heroId));
};

/** A raw press, as a late tap on a button that is already gone would send it. */
const sendAct = (page: Page, promptId: string, actionId: string) =>
  page.evaluate(
    ({ promptId: prompt, actionId: action }) => {
      const socket = (window as unknown as { __btSessionSocket?: WebSocket }).__btSessionSocket;
      if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("No session socket.");
      socket.send(
        JSON.stringify({
          v: 2,
          type: "act",
          payload: { promptId: prompt, actionId: action, args: {} },
        }),
      );
    },
    { promptId, actionId },
  );

test.describe("C4/10 Fight or Retreat, then the picks", { tag: "@ipad-only" }, () => {
  test("EV-01, EV-05, EV-06, EV-21: both buttons on every iPad, the first press decides, no Pick for", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("choice"),
      layout: "two-pads",
    });
    const { pad } = game;
    const pad2 = second(game);
    try {
      for (const page of [pad, pad2]) {
        await expect(chooseButton(page, "fight")).toBeEnabled({ timeout: WAIT_MS });
        await expect(chooseButton(page, "retreat")).toBeEnabled();
        await expect(
          page.locator('main.bt-device button[data-prompt-id^="battle-act--"]'),
        ).toHaveCount(0);
        await expectToolbar(page);
      }
      // C4/10 EV-04: the iPad at Fight or Retreat, for the mockup's `#choice`.
      await shoot(testInfo, "c4-10-ev04-choice", pad, board(game));
      // No one presses for 300 s: no Pick for, nothing chosen (EV-21).
      tick(game, 300_000);
      await holdsFor(HOLD_MS, async () => {
        await expect(pickFor(pad)).toHaveCount(0);
        await expect(pickFor(pad2)).toHaveCount(0);
        await expect(chooseButton(pad, "fight")).toBeEnabled();
        await expect(chooseButton(pad2, "retreat")).toBeEnabled();
      });
      // iPad B presses Retreat first; a Fight that arrives after it changes nothing (EV-05).
      const fightPrompt = (await chooseButton(pad, "fight").getAttribute("data-prompt-id")) ?? "";
      await actOn(pad2, chooseButton(pad2, "retreat"));
      await sendAct(pad, fightPrompt, "battle");
      await expect(
        board(game).locator('[data-battle-scene][data-battle-beat="retreat"]'),
      ).toBeVisible({
        timeout: WAIT_MS,
      });
      await expect(pad.locator("[data-group-chose]")).toHaveText("The group chose Retreat.");
      await expect(pad.locator('main.bt-device [data-battle-disabled="fight"]')).toBeDisabled();
      await expect(pad.locator('main.bt-device [data-battle-disabled="retreat"]')).toBeDisabled();
      await expect(pad.locator('main.bt-device button[data-prompt-id$="--fight"]')).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-02, EV-09: every hero picks at once, the board ticks each one, and a pick changes until the last", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("picks"),
      layout: "two-pads",
    });
    const { pad } = game;
    const pad2 = second(game);
    try {
      await fightFrom(pad);
      // Both pickers open from the one choice: neither waits for the other's pick.
      await expect(picker(pad, "actions")).toBeVisible({ timeout: WAIT_MS });
      await expect(picker(pad2, "actions")).toBeVisible({ timeout: WAIT_MS });
      await expect(waiting(board(game))).toContainText("Waiting on:");
      // C4/10 EV-04: the iPad's action picks, for the mockup's `#actions`.
      await shoot(testInfo, "c4-10-ev04-actions", pad, board(game));
      // Hero D picks Attack: the board ticks them, the iPad shows the summary and Change pick.
      await attack(pad2, "hero-d");
      await expect(
        board(game).locator('[data-battle-hero="hero-d"][data-picked="true"]'),
      ).toHaveCount(1);
      await expect(pad2.locator("[data-pick-summary]")).toHaveText(/: Attack$/);
      // Changing it brings the actions back, and the changed pick is the one used.
      await actOn(pad2, pad2.locator('main.bt-device button[data-prompt-id^="battle-change--"]'));
      await expect(attackButton(pad2, "hero-d")).toBeVisible();
      await expect(
        board(game).locator('[data-battle-hero="hero-d"][data-picked="true"]'),
      ).toHaveCount(0);
      await attack(pad2, "hero-d");
      await attack(pad, "hero-a", "hero-b");
      // The last pick runs the round at once: a result, no hold on "All picked", no Next (EV-10).
      await expect(
        pad2.locator('main.bt-device button[data-prompt-id^="battle-change--"]'),
      ).toHaveCount(1);
      await attack(pad, "hero-c");
      await expect(result(board(game))).toBeVisible({ timeout: WAIT_MS });
      await expect(
        pad2.locator('main.bt-device button[data-prompt-id^="battle-change--"]'),
      ).toHaveCount(0);
      await expect(pad2.locator("[data-see-board]")).toHaveText("See the Story board.");
    } finally {
      await closeAll(game);
    }
  });

  test("EV-22: with no Retreat to offer the picks open at once, and a round never asks Fight or Retreat", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("no-retreat", "~test-no-retreat"),
    });
    const { pad } = game;
    try {
      await expect(picker(pad, "actions")).toBeVisible({ timeout: WAIT_MS });
      await expect(
        pad.locator('main.bt-device button[data-prompt-id*="battle-choose"]'),
      ).toHaveCount(0);
      await expect(attackButton(pad, "hero-a")).toBeVisible();
    } finally {
      await closeAll(game);
    }
  });

  test("EV-23: Retreat asks a guard on their iPad first; with no guard the question is skipped", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const guarded = await playToBattle(browser, testInfo, {
      seed: battleSeed("guard", "~test-virtue-ids:hero-a=guard"),
      layout: "two-pads",
    });
    try {
      const pad = guarded.pad;
      await actOn(pad, chooseButton(pad, "retreat"));
      await expect(pad.locator('[data-retreat-guard="hero-a"]')).toBeVisible({ timeout: WAIT_MS });
      await expect(pad.locator('[data-retreat-guard="hero-a"]')).toHaveText(
        /^Does .+ cover the retreat\?$/,
      );
      await expect(pad.locator('main.bt-device button[data-prompt-id$="--yes"]')).toHaveText(
        "Cover the retreat",
      );
      await expect(pad.locator('main.bt-device button[data-prompt-id$="--no"]')).toHaveText(
        "No cover",
      );
      // The question is on the guard's iPad only; the board waits on them, with no retreat result yet.
      await expect(second(guarded).locator("[data-retreat-guard]")).toHaveCount(0);
      await expect(second(guarded).locator("[data-see-board]")).toBeVisible();
      await expect(waiting(board(guarded))).toContainText("Waiting on:");
      await expect(
        board(guarded).locator('[data-battle-scene][data-battle-beat="retreat"]'),
      ).toHaveCount(0);
      await actOn(pad, pad.locator('main.bt-device button[data-prompt-id$="--yes"]'));
      await expect(
        board(guarded).locator('[data-battle-scene][data-battle-beat="retreat"]'),
      ).toBeVisible({ timeout: WAIT_MS });
    } finally {
      await closeAll(guarded);
    }
    const plain = await playToBattle(browser, testInfo, { seed: battleSeed("no-guard") });
    try {
      await actOn(plain.pad, chooseButton(plain.pad, "retreat"));
      await expect(
        plain.board.locator('[data-battle-scene][data-battle-beat="retreat"]'),
      ).toBeVisible({ timeout: WAIT_MS });
      await expect(plain.pad.locator("[data-retreat-guard]")).toHaveCount(0);
    } finally {
      await closeAll(plain);
    }
  });
});

test.describe("C4/10 PT-20 the silent seat", { tag: "@ipad-only" }, () => {
  /** Fight; the three heroes on the first iPad pick; hero D, alone on the second, stays silent. */
  const toSilence = async (game: Game) => {
    await fightFrom(game.pad);
    await attack(game.pad, "hero-a", "hero-b", "hero-c");
    await expect(waiting(board(game))).toContainText("Waiting on:");
  };

  test("EV-13, EV-16, EV-17: nothing at 29.9 s; at 30 s the other iPad is offered Pick for the silent hero, not the hero's own", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("silent"),
      layout: "two-pads",
    });
    const { pad } = game;
    const pad2 = second(game);
    try {
      await toSilence(game);
      tick(game, 29_900);
      await holdsFor(HOLD_MS, async () => {
        await expect(pickFor(pad)).toHaveCount(0);
        await expect(pickFor(pad2)).toHaveCount(0);
      });
      tick(game, 100);
      await expect(pickFor(pad)).toHaveCount(1, { timeout: WAIT_MS });
      await expect(pickFor(pad)).toHaveText(/^Pick for .+/);
      await expect(pad.locator("[data-pick-note]")).toHaveText(
        "Sets Guard, or a normal attack if they cannot Guard.",
      );
      await expect(pickFor(pad2)).toHaveCount(0);
      // C4/10 EV-18: the iPad with the Pick for button, for the mockup's `#pick-for`.
      await shoot(testInfo, "c4-10-ev18-pick-for", pad, board(game));
      // The board still names the silent hero; nothing was picked without a press (Q-C4-11).
      await expect(waiting(board(game))).toContainText("Waiting on:");
      await expect(result(board(game))).toHaveCount(0);
      // The toolbar and this screen's help stay, and the button is still there after Close (EV-17).
      await expectToolbar(pad);
      await checkHelp(pad, "round-picker", PICKER_HELP);
      await expect(pickFor(pad)).toHaveCount(1);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-14, EV-20: pressing it picks for that hero, and the round runs", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("press"),
      layout: "two-pads",
    });
    const { pad } = game;
    try {
      await toSilence(game);
      tick(game, 30_000);
      await expect(pickFor(pad)).toHaveCount(1, { timeout: WAIT_MS });
      await actOn(pad, pickFor(pad));
      await expect(result(board(game))).toBeVisible({ timeout: WAIT_MS });
      await expect(pickFor(pad)).toHaveCount(0);
    } finally {
      await closeAll(game);
    }
  });

  test("EV-15: the button leaves the other iPad the moment the silent hero answers", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("answer"),
      layout: "two-pads",
    });
    const { pad } = game;
    const pad2 = second(game);
    try {
      await toSilence(game);
      tick(game, 30_000);
      await expect(pickFor(pad)).toHaveCount(1, { timeout: WAIT_MS });
      const stale = (await pickFor(pad).getAttribute("data-prompt-id")) ?? "";
      await attack(pad2, "hero-d");
      await expect(result(board(game))).toBeVisible({ timeout: WAIT_MS });
      await expect(pickFor(pad)).toHaveCount(0);
      // A late tap on the old button changes nothing and picks nothing.
      await sendAct(pad, stale, "battle");
      await holdsFor(HOLD_MS, () => expect(pickFor(pad)).toHaveCount(0));
    } finally {
      await closeAll(game);
    }
  });
});

test.describe("C4/10 survival: Continue after a restart", { tag: "@ipad-only" }, () => {
  test("EV-11, EV-12, EV-19: the picks are kept, the gear is closed, and the offer returns 30 s after Continue", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const seed = battleSeed("survive");
    const game = await playToBattle(browser, testInfo, { seed });
    let resumed: Awaited<ReturnType<typeof resumeGame>> | null = null;
    try {
      await fightFrom(game.pad);
      await attack(game.pad, "hero-a", "hero-b");
      // One iPad holds every hero, so no other iPad can show Pick for: the Story board names each
      // silent hero and offers nothing (DEC-928; Bob 2026-11-29).
      tick(game, 30_000);
      await expect(boardPickFor(game.board)).toHaveCount(2, { timeout: WAIT_MS });
      await expect(boardPickFor(game.board)).toHaveText([/^Waiting on \S/, /^Waiting on \S/]);
      await expect(pickFor(game.pad)).toHaveCount(0);
      const databasePath = game.session.databasePath;
      await quitToSession(game.pad);
      await closeAll(game);
      resumed = await resumeGame(browser, testInfo, { databasePath, seed });
      const { pad, board: resumedBoard, session } = resumed;
      await expect(picker(pad, "actions")).toBeVisible({ timeout: WAIT_MS });
      // The two picks are still ticked, and no stale offer shows at once (EV-19).
      await expect(
        resumedBoard.locator('[data-battle-hero="hero-a"][data-picked="true"]'),
      ).toHaveCount(1);
      await expect(
        resumedBoard.locator('[data-battle-hero="hero-b"][data-picked="true"]'),
      ).toHaveCount(1);
      await expect(boardPickFor(resumedBoard)).toHaveCount(0);
      // The gear comes back closed, the game is not paused, the toolbar is back (EV-12).
      await expect(resumedBoard.locator("[data-menu]")).toHaveCount(0);
      await expect(resumedBoard.locator("[data-panel]")).toHaveCount(0);
      await expect(deviceMain(pad)).toHaveAttribute("data-paused", "false");
      await expectToolbar(pad);
      // The clock restarts at 0: nothing at 29.9 s, the offer at 30 s.
      session.waitClock?.advance(29_900);
      await holdsFor(HOLD_MS, () => expect(boardPickFor(resumedBoard)).toHaveCount(0));
      session.waitClock?.advance(100);
      await expect(boardPickFor(resumedBoard)).toHaveCount(2, { timeout: WAIT_MS });
      await expect(pickFor(pad)).toHaveCount(0);
    } finally {
      if (resumed) {
        await resumed.context.close();
        await resumed.session.host.close();
      }
    }
  });
});
