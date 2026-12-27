import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  enterWithoutTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, untilScreen } from "./support/device.ts";

/**
 * #1180: everyone follows a settings choice on the TV. Two iPads work one Game settings page, by touch
 * and by keyboard; the TV shows the row in hand with all its values, and the Help one of them opened.
 */

/** A capture once the entrances are over. A waiting die turns for ever, so only ones that end count. */
const shoot = async (page: Page, testInfo: TestInfo, name: string) => {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (one) =>
          one.playState !== "running" || one.effect?.getComputedTiming().endTime === Infinity,
      ),
  );
  // Everything the TV means to say fits: its dialog drops no line.
  await expect(page.locator("[data-fit-hidden]")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath(name) });
};

const TV = { width: 1920, height: 1080 };

const open = async (browser: Browser, testInfo: TestInfo) => {
  const session = await startAcceptanceHost(testInfo, {
    seed: "shared-settings",
    // Long enough for a reload to come back as the same seat.
    graceMs: 10_000,
  });
  const contexts = await Promise.all([
    browser.newContext({
      baseURL: session.baseURL,
      viewport: { width: 1180, height: 820 },
      hasTouch: true,
    }),
    browser.newContext({
      baseURL: session.baseURL,
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
    }),
    browser.newContext({ baseURL: session.baseURL, viewport: TV }),
  ]);
  const [one, two, tv] = await Promise.all(contexts.map((context) => context.newPage()));
  if (!one || !two || !tv) throw new Error("No page.");
  await tv.goto("/board");
  for (const pad of [one, two]) await installSessionSocketHook(pad);
  await one.goto(`/join?code=${session.host.joinCode}`);
  await enterWithoutTower(one);
  await act(one, "continue-pick-story-test", "continue");
  await untilScreen(one, "game-settings");
  await two.goto(`/join?code=${session.host.joinCode}`);
  await untilScreen(two, "game-settings");
  const close = async () => {
    for (const context of contexts) await context.close();
    await session.host.close();
  };
  return { session, one, two, tv, close };
};

const stage = (tv: Page) => tv.locator("[data-setting-focus]");

test.describe("#1095 one setting per iPad page and progressive TV subtitle", {
  tag: "@ipad-only",
}, () => {
  test("one setting per page, selected state, no Continue, Back stays, and TV subtitle fills in", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, tv, close } = await open(browser, testInfo);
    try {
      // Page 1: Party size only, no Continue button, TV shows story header with no unchosen subtitle.
      await expect(one.locator('.bt-pick[data-setting="party-size"]')).toBeVisible();
      await expect(one.locator('.bt-pick[data-setting="hints"]')).toHaveCount(0);
      await expect(one.locator('button[data-prompt-id="continue-game-settings"]')).toHaveCount(0);
      await expect(tv.locator("[data-settings-story]")).not.toBeEmpty();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveCount(0);
      await expect(stage(tv)).toHaveAttribute("data-setting", "party-size");
      await shoot(tv, testInfo, "tv-party.png");
      await shoot(one, testInfo, "ipad-landscape.png");

      // Picking 3 players advances to page 2 (Hints) and fills the TV subtitle.
      await one.locator('button[data-setting="party-size"][data-option="n-3"]').tap();
      await expect(one.locator('.bt-pick[data-setting="hints"]')).toBeVisible();
      await expect(one.locator('.bt-pick[data-setting="party-size"]')).toHaveCount(0);
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players");
      await expect(stage(tv)).toHaveAttribute("data-setting", "hints");
      await shoot(tv, testInfo, "tv-hints.png");

      // Back returns to page 1 with 3 players visibly selected.
      await one.getByRole("button", { name: "Back" }).tap();
      await expect(one.locator('.bt-pick[data-setting="party-size"]')).toBeVisible();
      await expect(
        one.locator('button[data-setting="party-size"][data-option="n-3"]'),
      ).toHaveAttribute("aria-pressed", "true");

      // Pick 2 players, then Hints On -> TV shows full subtitle briefly before advancing to claim-heroes.
      await one.locator('button[data-setting="party-size"][data-option="n-2"]').tap();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("2 players");
      await one.locator('button[data-setting="hints"][data-option="on"]').tap();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("2 players · Hints on");
      await untilScreen(one, "claim-heroes");
      await expect(tv.locator("[data-join-corner]")).toHaveCount(1);
      await expect(tv.locator("[data-hero-carousel]")).toBeVisible();
      await shoot(tv, testInfo, "tv-claim-carousel.png");
    } finally {
      await close();
    }
  });

  test("TV subtitle ignores other iPads' Help, Menu open/close, joins, and TV reload until Hints is picked", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { session, one, two, tv, close } = await open(browser, testInfo);
    const threeContext = await browser.newContext({
      baseURL: session.baseURL,
      viewport: { width: 768, height: 1024 },
      hasTouch: true,
    });
    try {
      // iPad 1 picks 3 players and moves to Hints (nothing picked on Hints yet).
      await one.locator('button[data-setting="party-size"][data-option="n-3"]').tap();
      await expect(one.locator('.bt-pick[data-setting="hints"]')).toBeVisible();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players");

      // iPad 2 opens and closes Help.
      await two.locator('[data-action="help"]').tap();
      await expect(tv.locator("[data-shared-help]")).toBeVisible();
      await two.locator("[data-help] .bt-menu-close").tap();
      await expect(tv.locator("[data-shared-help]")).toHaveCount(0);
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players");

      // iPad 2 opens Menu -> Look up and presses Done.
      await two.getByRole("button", { name: "Menu" }).tap();
      await two.getByRole("button", { name: "Look up" }).tap();
      await two.getByRole("button", { name: "Done" }).tap();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players");

      // A third iPad joins while iPad 1 is still sitting on Hints.
      const three = await threeContext.newPage();
      await three.goto(`/join?code=${session.host.joinCode}`);
      await untilScreen(three, "game-settings");
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players");

      // Reloading the TV keeps the chosen subtitle without inventing Hints.
      await tv.reload();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players");

      // Only once iPad 1 explicitly picks Hints On does the TV show "3 players · Hints on".
      await one.locator('button[data-setting="hints"][data-option="on"]').tap();
      await expect(tv.locator("[data-settings-subtitle]")).toHaveText("3 players · Hints on");
      await untilScreen(one, "claim-heroes");
    } finally {
      await threeContext.close();
      await close();
    }
  });

  test("Help on an iPad is Help on the TV, and goes with its step", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, two, tv, close } = await open(browser, testInfo);
    try {
      const shared = tv.locator("[data-shared-help]");
      await expect(shared).toHaveCount(0);
      await one.locator('[data-action="help"]').tap();
      const sheet = one.locator("[data-help]");
      await expect(shared).toHaveAttribute("data-shared-help", "story-settings");
      const words = (await sheet.locator("p").first().textContent()) ?? "";
      await expect(shared).toContainText(words);
      await expect(sheet).toContainText("The TV shows this to everyone.");
      await expect(two.locator("[data-help]")).toHaveCount(0);
      await shoot(tv, testInfo, "tv-help.png");
      await shoot(one, testInfo, "ipad-help.png");

      // A reload finds the sheet open again, as the TV still has it. Escape closes both.
      await one.reload();
      await expect(sheet).toBeVisible();
      await one.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(shared).toHaveCount(0);

      // The table moves on while Help is up: both let it go.
      await one.locator('[data-action="help"]').tap();
      await expect(shared).toHaveCount(1);
      await act(two, "continue-game-settings", "continue");
      await untilScreen(one, "claim-heroes");
      await expect(shared).toHaveCount(0);
      await expect(sheet).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("a Close pressed while the iPad is cut off takes the TV's Help down once it is back", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, tv, close } = await open(browser, testInfo);
    try {
      const sheet = one.locator("[data-help]");
      await one.locator('[data-action="help"]').tap();
      await expect(tv.locator("[data-shared-help]")).toBeVisible();
      await expect(sheet).toContainText("The TV shows this to everyone.");
      // Cut the line, and press Close as soon as the page knows.
      await one.evaluate(
        () =>
          new Promise<void>((done) => {
            const { __btSessionSocket: socket } = window as unknown as {
              __btSessionSocket: WebSocket;
            };
            socket.addEventListener("close", () => {
              requestAnimationFrame(() => {
                document.querySelector<HTMLElement>("[data-help] .bt-menu-close")?.click();
                done();
              });
            });
            socket.close();
          }),
      );
      await expect(sheet).toHaveCount(0);
      await expect(tv.locator("[data-shared-help]")).toHaveCount(0, { timeout: 15_000 });
      await expect(sheet).toHaveCount(0);
    } finally {
      await close();
    }
  });

  test("in play too: the TV shows the asking iPad's Help over the story and pauses nothing", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { one, two, tv, close } = await open(browser, testInfo);
    try {
      await act(one, "continue-game-settings", "continue");
      await holdHeroesFromTest(one, ["hero-a", "hero-b"]);
      await holdHeroesFromTest(two, ["hero-c", "hero-d"]);
      await act(one, "continue-claim-heroes", "continue");
      for (const id of ["seals-and-skulls", "place-heroes"]) {
        await act(one, `continue-setup-${id}`, "continue");
      }
      await act(one, "spin-setup-starting-purse", "spin");
      await act(one, "continue-setup-starting-purse", "continue");
      await act(one, "skip-opening", "skip");
      await expect(tv.locator("main.bt-board")).toHaveAttribute("data-board-mode", "play");
      await two.locator('[data-action="help"]').tap();
      const shared = tv.locator("[data-shared-help]");
      await expect(shared).toBeVisible();
      await expect(two.locator("[data-help] p")).toHaveText(
        (await shared.innerText()).replace(/^\?\s*/, ""),
      );
      await expect(tv.locator("main.bt-board")).toHaveAttribute("data-paused", "false");
      await expect(one.locator("[data-help]")).toHaveCount(0);
      await shoot(tv, testInfo, "tv-play-help.png");
      await two.locator("[data-help] .bt-menu-close").tap();
      await expect(shared).toHaveCount(0);
    } finally {
      await close();
    }
  });
});
