import {
  type Browser,
  expect,
  type Locator,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";
import {
  attackButton,
  battleButtons,
  battleSeed,
  checkHelp,
  chooseButton,
  closeAll,
  expectToolbar,
  FOUR,
  type Game,
  padsOf,
  playToBattle,
  pressStrike,
  quitToSession,
  resumeGame,
  strikeButton,
  tick,
  WAIT_MS,
} from "./support/battle.ts";
import { capturePair } from "./support/capturePair.ts";
import { actOn, deviceMain, holdsFor } from "./support/device.ts";
import { measureMockup } from "./support/mockupDiff.ts";

/**
 * C4/10 (UI-027, DEC-129, PT-20) and the C4/02 Playwright halves: the round picker on the iPads
 * through the real host. Two iPads share one group (one holds three heroes, the other holds one), so
 * "the other iPad" is real. Time is the host's fake wait clock: the silent seat's 30 s is moved
 * with `tick`, never waited for.
 */

const HOLD_MS = 400;
/** The iPad against a state of the C4/10 mockup. */
const compare = (browser: Browser, testInfo: TestInfo, pad: Page, tab: string, name: string) =>
  measureMockup(browser, testInfo, pad, {
    brief: "C4/10-round-picker",
    tab,
    device: "ipad",
    name,
  });
/** Wholly on screen without scrolling: below the top edge and above the bottom toolbar. */
const expectAboveToolbar = async (pad: Page, target: Locator) => {
  const box = await target.boundingBox();
  const bar = await pad.locator("main.bt-device footer.bt-bar--bottom").boundingBox();
  if (!box || !bar) throw new Error("The control or the toolbar is not drawn.");
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
};
const PICKER_HELP =
  "Choose Fight or Retreat, then each hero picks Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard. The round starts when everyone has picked.";

const board = (game: Pick<Game, "board">) => game.board;
const pickFor = (pad: Page) => pad.locator("main.bt-device [data-pick-for]");
/** How far the iPad's page runs past the room it has (#1401). */
const overflowOf = (pad: Page) =>
  pad.locator("main.bt-device [data-round-picker]").evaluate((picker) => {
    let box: Element | null = picker.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (!box) throw new Error("The iPad page has no scrolling body.");
    return box.scrollHeight - box.clientHeight;
  });

/** A silent hero with no other iPad is named on the Story board, never on an iPad (DEC-928). */
const boardPickFor = (board: Page) => board.locator("[data-board-pick-for]");
const waiting = (page: Page) => page.locator("[data-battle-waiting]");
const heroName = async (board: Page, heroId: string) =>
  (await board.locator(`[data-battle-hero="${heroId}"] .bt-row__title`).innerText()).trim();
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
      await capturePair(testInfo, {
        board: board(game),
        pads: padsOf(game),
        pairId: "c4-10-ev04-choice",
      });
      await compare(browser, testInfo, pad, "choice", "c4-10-choice");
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
      await capturePair(testInfo, {
        board: board(game),
        pads: padsOf(game),
        pairId: "c4-10-ev04-actions",
      });
      // Ruling 6a (#1401): the shared iPad asks its three heroes at once, none under the toolbar.
      await expect(pad.locator("main.bt-device [data-hero-picker]")).toHaveCount(3);
      for (const button of await pad.locator("main.bt-device [data-hero-picker] button").all()) {
        await expectAboveToolbar(pad, button);
      }
      await compare(browser, testInfo, pad, "actions", "c4-10-actions");
      // #1401: a list opens on its preview and shuts again, and the host hears nothing of either.
      await pad.locator("main.bt-device [data-battle-cast]").first().click();
      await expect(pad.locator("main.bt-device [data-spell-list]")).toBeVisible();
      await pad
        .locator("main.bt-device [data-spell-list]")
        .getByRole("button", { name: "Back" })
        .click();
      await expect(pad.locator("main.bt-device [data-hero-picker]")).toHaveCount(3);
      await holdsFor(HOLD_MS, () =>
        expect(board(game).locator('[data-battle-hero][data-picked="true"]')).toHaveCount(0),
      );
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
      // DEC-331, DEC-560: the last picker's iPad alone, every standing hero's after 5 s.
      await expect(strikeButton(pad)).toHaveCount(1, { timeout: WAIT_MS });
      await expect(strikeButton(pad2)).toHaveCount(0);
      // #1472: the TV asks the last picker for the tap, not for a pick.
      const lastPicker = await heroName(board(game), "hero-c");
      await expect(waiting(board(game))).toHaveText(`${lastPicker}: Strike.`);
      await expect.poll(() => board(game).evaluate(() => window.__btAudio?.bed)).toBeNull();
      await expect(result(board(game))).toHaveCount(0);
      tick(game, 5_000);
      await expect(strikeButton(pad2)).toHaveCount(1, { timeout: WAIT_MS });
      await actOn(pad2, strikeButton(pad2));
      await expect(result(board(game))).toBeVisible({ timeout: WAIT_MS });
      await expect(
        pad2.locator('main.bt-device button[data-prompt-id^="battle-change--"]'),
      ).toHaveCount(0);
      await expect(pad2.locator("[data-see-board]")).toHaveText("See the Story board.");
    } finally {
      await closeAll(game);
    }
  });

  test("one iPad, several heroes: a second tap as the next hero appears picks nobody (#673)", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, { seed: battleSeed("double-tap") });
    const { pad } = game;
    try {
      await fightFrom(pad);
      // Ruling 6a (#1401): all four hands at once, with nothing to scroll to.
      const hands = pad.locator("main.bt-device [data-hands] [data-hero-picker]");
      await expect(hands).toHaveCount(4, { timeout: WAIT_MS });
      for (const button of await hands.locator("button").all()) {
        await expectAboveToolbar(pad, button);
      }
      expect(await overflowOf(pad)).toBe(0);
      await capturePair(testInfo, {
        board: board(game),
        pads: padsOf(game),
        pairId: "c4-10-four-hands",
      });
      // Too short for four hands: the iPad asks one hero at a time.
      await pad.setViewportSize({ width: 768, height: 700 });
      await expect(pad.locator("main.bt-device [data-hero-picker]")).toHaveCount(1);
      await expect(attackButton(pad, "hero-a")).toBeEnabled({ timeout: WAIT_MS });
      // Taps hero A's Attack, then taps hero B's the moment it takes that place on the page.
      await pad.evaluate(
        () =>
          new Promise<void>((resolve) => {
            const attackOf = (heroId: string) =>
              document.querySelector<HTMLButtonElement>(
                `main.bt-device [data-hero-picker="${heroId}"] button[data-prompt-id$="--attack"]`,
              );
            const watch = new MutationObserver(() => {
              const next = attackOf("hero-b");
              if (!next) return;
              watch.disconnect();
              next.click();
              resolve();
            });
            watch.observe(document.body, { childList: true, subtree: true });
            attackOf("hero-a")?.click();
          }),
      );
      const picked = (heroId: string) =>
        board(game).locator(`[data-battle-hero="${heroId}"][data-picked="true"]`);
      await expect(picked("hero-a")).toHaveCount(1, { timeout: WAIT_MS });
      await holdsFor(HOLD_MS, () => expect(picked("hero-b")).toHaveCount(0));
      // A moment later the same button answers a tap.
      await attack(pad, "hero-b");
      await expect(picked("hero-b")).toHaveCount(1);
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
      await capturePair(testInfo, {
        board: board(game),
        pads: padsOf(game),
        pairId: "c4-10-ev18-pick-for",
      });
      // The button and its note are wholly on screen, three heroes' picks above them (#673).
      await expectAboveToolbar(pad, pickFor(pad));
      await expectAboveToolbar(pad, pad.locator("[data-pick-note]"));
      await compare(browser, testInfo, pad, "pick-for", "c4-10-pick-for");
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

  test("EV-18: an iPad holding one hero who has picked, with Pick for, against `#pick-for`", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(480_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("silent-one"),
      layout: "four-pads",
    });
    const { pad } = game;
    try {
      await fightFrom(pad);
      // Three iPads pick; the fourth hero stays silent.
      for (const [at, page] of padsOf(game).slice(0, 3).entries()) {
        await attack(page, FOUR[at] as string);
      }
      tick(game, 30_000);
      await expect(pickFor(pad)).toHaveCount(1, { timeout: WAIT_MS });
      await expect(pad.locator("[data-pick-summary]")).toHaveText(/: Attack$/);
      await expectAboveToolbar(pad, pickFor(pad));
      await compare(browser, testInfo, pad, "pick-for", "c4-10-pick-for-one");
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
      await pressStrike(game);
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
      await pressStrike(game);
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

test.describe("C4/10 four iPads, one hero each", { tag: "@ipad-only" }, () => {
  const SITTING_OUT = "You are sitting out this battle. Watch the board.";
  const pickForHero = (pad: Page, heroId: string) =>
    pad.locator(`main.bt-device [data-pick-for="${heroId}"]`);
  const fourPads = (game: Game): [Page, Page, Page, Page] => {
    const [a, b, c, d] = padsOf(game);
    if (!a || !b || !c || !d) throw new Error("This game has no four iPads.");
    return [a, b, c, d];
  };

  test("EV-03, EV-06, EV-07, EV-08, EV-13 (#670): a sat-out hero's iPad has no picker, and is offered Pick for at 30 s", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("four-sat-out", "~test-hp:hero-a=9/9,hero-b=9/9,hero-c=9/9,hero-d=0/9"),
      layout: "four-pads",
    });
    const [a, b, c, d] = fourPads(game);
    try {
      await fightFrom(a);
      // The three standing heroes' pickers are open before anyone has picked.
      for (const page of [a, b, c]) {
        await expect(picker(page, "actions")).toBeVisible({ timeout: WAIT_MS });
      }
      await expect(d.locator("[data-ipad-sitting-out]")).toHaveText(SITTING_OUT);
      await expect(battleButtons(d)).toHaveCount(0);
      await expectToolbar(d);
      await attack(a, "hero-a");
      await attack(b, "hero-b");
      await expect(waiting(board(game))).toContainText("Waiting on:");
      tick(game, 29_900);
      await holdsFor(HOLD_MS, async () => {
        for (const page of [a, b, c, d]) await expect(pickFor(page)).toHaveCount(0);
      });
      // EV-07: the whole way here with no Menu and no help sheet.
      await expect(board(game).locator("main.bt-board")).toHaveAttribute("data-gear-opens", "0");
      for (const page of [a, b, c, d]) await expect(page.locator("[data-help]")).toHaveCount(0);
      // EV-08 on the sitting-out state.
      await checkHelp(d, "round-picker", PICKER_HELP);
      await expect(d.locator("[data-ipad-sitting-out]")).toHaveText(SITTING_OUT);
      tick(game, 100);
      const name = await heroName(board(game), "hero-c");
      for (const page of [a, b, d]) {
        await expect(pickFor(page)).toHaveCount(1, { timeout: WAIT_MS });
        await expect(pickForHero(page, "hero-c")).toHaveText(`Pick for ${name}`);
        await expect(page.locator("[data-pick-note]")).toHaveText(
          "Sets Guard, or a normal attack if they cannot Guard.",
        );
      }
      await expect(pickFor(c)).toHaveCount(0);
      await expect(d.locator("[data-ipad-sitting-out]")).toHaveText(SITTING_OUT);
      await expectToolbar(d);
      await expect(waiting(board(game))).toHaveText(`Waiting on: ${name}.`);
      await actOn(d, pickFor(d));
      await pressStrike(game);
      await expect(result(board(game))).toBeVisible({ timeout: WAIT_MS });
    } finally {
      await closeAll(game);
    }
  });

  /** Heroes C and D stay silent; iPad A picks for D, which sets `word`, and C's offer stays. */
  const twoSilent = async (game: Game, word: "Guard" | "Attack") => {
    const [a, b, c, d] = fourPads(game);
    await fightFrom(a);
    await attack(a, "hero-a");
    await attack(b, "hero-b");
    await expect(waiting(board(game))).toContainText("Waiting on:");
    tick(game, 30_000);
    for (const page of [a, b]) await expect(pickFor(page)).toHaveCount(2, { timeout: WAIT_MS });
    // Each silent hero's iPad offers the other, never its own.
    await expect(pickFor(c)).toHaveCount(1);
    await expect(pickForHero(c, "hero-d")).toHaveCount(1);
    await expect(pickFor(d)).toHaveCount(1);
    await expect(pickForHero(d, "hero-c")).toHaveCount(1);
    const late = (await pickForHero(b, "hero-d").getAttribute("data-prompt-id")) ?? "";
    const name = await heroName(board(game), "hero-d");
    await actOn(a, pickForHero(a, "hero-d"));
    // Only hero D is picked: the summary is on D's own iPad, C's button remains.
    await expect(d.locator("[data-pick-summary]")).toHaveText(`${name}: ${word}`);
    await expect(
      board(game).locator('[data-battle-hero="hero-d"][data-picked="true"]'),
    ).toHaveCount(1);
    await expect(
      board(game).locator('[data-battle-hero="hero-c"][data-picked="true"]'),
    ).toHaveCount(0);
    for (const page of [a, b]) {
      await expect(pickForHero(page, "hero-d")).toHaveCount(0);
      await expect(pickForHero(page, "hero-c")).toHaveCount(1);
    }
    // A second tap on the button that has gone changes nothing: the first press won.
    await sendAct(b, late, "battle");
    await holdsFor(HOLD_MS, async () => {
      await expect(d.locator("[data-pick-summary]")).toHaveText(`${name}: ${word}`);
      await expect(result(board(game))).toHaveCount(0);
    });
    await actOn(a, pickForHero(a, "hero-c"));
    await pressStrike(game);
    await expect(result(board(game))).toBeVisible({ timeout: WAIT_MS });
  };

  test("EV-14, EV-16 (#670): two silent seats give two buttons; Pick for a hero who can Guard sets Guard", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("two-silent-guard", "~test-virtue-ids:hero-d=guard"),
      layout: "four-pads",
    });
    try {
      await twoSilent(game, "Guard");
    } finally {
      await closeAll(game);
    }
  });

  test("EV-16, EV-20 (#670): Pick for a hero who cannot Guard sets a normal Attack", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(600_000);
    const game = await playToBattle(browser, testInfo, {
      seed: battleSeed("two-silent-attack"),
      layout: "four-pads",
    });
    try {
      await twoSilent(game, "Attack");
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
