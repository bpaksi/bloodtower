import { expect, type Page, test } from "@playwright/test";
import {
  enterWithTower,
  holdHeroesFromTest,
  installSessionSocketHook,
  passChapterCard,
  startAcceptanceHost,
  waitForBoardAnimationsSettled,
} from "./support/acceptance.ts";
import { act, actByAction, deviceMain, enterBuildingWith } from "./support/device.ts";

const PORTRAIT = { viewport: { width: 768, height: 1024 }, hasTouch: true as const };
const TV_1024 = { width: 1024, height: 600 };
const VILLAGE = "N-egans-end";
const SETUP_IDS = ["seals-and-skulls", "place-heroes", "starting-purse"] as const;

/** Checks that a locator is visible and strictly inside the 1024×600 TV viewport. */
const expectInsideTv = async (page: Page, selector: string, label: string) => {
  const loc = page.locator(selector).first();
  await expect(loc, `${label} should be visible`).toBeVisible({ timeout: 20_000 });
  const box = await loc.boundingBox();
  expect(box, `${label} should have a bounding box`).not.toBeNull();
  if (!box) return;
  expect(box.x, `${label} left edge`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${label} top edge`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(TV_1024.width + 1);
  expect(box.y + box.height, `${label} bottom edge`).toBeLessThanOrEqual(TV_1024.height + 1);
};

const LONG_CHAPTER = "Chapter 2: The Long Shadow Over the Northern Marches";

/** Checks the top strip, chapter non-clipping, Moves bounds, rail text, objectives, bronze frame clearance, and corner flourish at 1024×600. */
const expectTvChromeAt1024 = async (board: Page, phase: string) => {
  await waitForBoardAnimationsSettled(board);
  await expectInsideTv(board, "[data-hud]", `${phase} top strip`);
  await expectInsideTv(board, "[data-chapter-title]", `${phase} chapter title`);
  await expectInsideTv(board, '[data-rail="left"]', `${phase} party HP rail`);
  await expectInsideTv(board, "[data-board-flourish]", `${phase} corner flourish`);

  const measure = () =>
    board.evaluate(() => {
      const strip = document.querySelector("[data-hud]");
      const stripRect = strip?.getBoundingClientRect();
      const frame = document.querySelector('[data-board-frame="v4.1"]')?.getBoundingClientRect();
      const chapter = document.querySelector("[data-chapter-title]") as HTMLElement | null;
      const flourish = document.querySelector("[data-board-flourish]")?.getBoundingClientRect();
      const moves = document.querySelector("[data-moves]") as HTMLElement | null;
      const movesRect =
        moves && !moves.classList.contains("bt-visually-hidden")
          ? moves.getBoundingClientRect()
          : null;
      const rail = document.querySelector('[data-rail="left"]');
      const railClipped = [...(rail?.querySelectorAll("*") ?? [])].some((el) => {
        const node = el as HTMLElement;
        return node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 2;
      });
      const objectives =
        document.querySelector("[data-objectives]")?.getBoundingClientRect() ?? null;
      return {
        stripRight: stripRect?.right ?? 0,
        stripBottom: stripRect?.bottom ?? 0,
        frameTop: frame?.top ?? 0,
        chapterClipped: chapter ? chapter.scrollWidth > chapter.clientWidth + 2 : true,
        movesRight: movesRect?.right ?? null,
        railClipped,
        objectivesBottom: objectives?.bottom ?? null,
        flourishRight: flourish?.right ?? 0,
        flourishBottom: flourish?.bottom ?? 0,
      };
    });

  const metrics = await measure();
  expect(metrics.chapterClipped, `${phase}: chapter title should not be clipped`).toBe(false);
  expect(metrics.stripRight, `${phase}: top strip stays within 1024px`).toBeLessThanOrEqual(
    TV_1024.width + 1,
  );
  if (metrics.movesRight !== null) {
    expect(metrics.movesRight, `${phase}: Moves stays within 1024px`).toBeLessThanOrEqual(
      TV_1024.width + 1,
    );
  }
  expect(metrics.railClipped, `${phase}: party HP rail text should not clip`).toBe(false);
  if (metrics.objectivesBottom !== null) {
    expect(metrics.objectivesBottom, `${phase}: objectives stay within 600px`).toBeLessThanOrEqual(
      TV_1024.height + 1,
    );
  }
  expect(
    metrics.stripBottom,
    `${phase}: top strip should not overlap bronze frame`,
  ).toBeLessThanOrEqual(metrics.frameTop + 2);
  expect(metrics.flourishRight, `${phase}: flourish aligned to right corner`).toBeGreaterThan(950);
  expect(metrics.flourishBottom, `${phase}: flourish aligned to bottom corner`).toBeGreaterThan(
    540,
  );

  // Verify a long chapter title never pushes Moves or strip items off the 1024×600 TV.
  const originalTitle = await board.evaluate((longTitle) => {
    const el = document.querySelector("[data-chapter-title]");
    const prev = el?.textContent ?? "";
    if (el) el.textContent = longTitle;
    return prev;
  }, LONG_CHAPTER);
  const longMetrics = await measure();
  await board.evaluate((prev) => {
    const el = document.querySelector("[data-chapter-title]");
    if (el) el.textContent = prev;
  }, originalTitle);
  expect(
    longMetrics.stripRight,
    `${phase} (long title): top strip stays within 1024px`,
  ).toBeLessThanOrEqual(TV_1024.width + 1);
  if (longMetrics.movesRight !== null) {
    expect(
      longMetrics.movesRight,
      `${phase} (long title): Moves stays within 1024px`,
    ).toBeLessThanOrEqual(TV_1024.width + 1);
  }
};

test("Wave 1 Block 3: 1024×600 TV readability across dawn, movement, village, and dusk + fallen-building Back (#1511, #1523, #1528)", async ({
  browser,
}, testInfo) => {
  test.setTimeout(240_000);
  const session = await startAcceptanceHost(testInfo, {
    seed: `w1b3~test-event:none~test-at:${VILLAGE}~test-hp:hero-a=9/9,hero-b=6/10`,
    lanHost: () => "192.0.2.10",
    seatTogether: true,
    fakeWait: true,
    holdMoves: true,
  });
  const context = await browser.newContext({ baseURL: session.baseURL, ...PORTRAIT });
  const pad = await context.newPage();
  const board = await context.newPage();
  try {
    await board.setViewportSize(TV_1024);
    await board.goto("/board");
    await installSessionSocketHook(pad);
    await pad.goto(`/join?code=${session.host.joinCode}`);

    await enterWithTower(pad);
    await act(pad, "continue-pick-story-test", "continue");
    await pad
      .locator('button[data-setting="party-size"][data-option="n-2"][data-action="set"]')
      .click();
    await act(pad, "continue-game-settings", "continue");
    await holdHeroesFromTest(pad, ["hero-a", "hero-b"]);
    await act(pad, "continue-claim-heroes", "continue");
    for (const id of SETUP_IDS) {
      await expect(deviceMain(pad)).toHaveAttribute("data-setup-step", id, { timeout: 20_000 });
      if (id === "starting-purse") await act(pad, "spin-setup-starting-purse", "spin");
      await act(pad, `continue-setup-${id}`, "continue");
    }
    await act(pad, "skip-opening", "skip");
    await passChapterCard(pad, session.waitClock);

    // 1. Dawn (roll) at 1024×600
    await expect(board.locator('[data-day-panel="roll"]')).toBeVisible({ timeout: 20_000 });
    await expect(board.locator('[data-day-phase="roll"]')).toHaveText("Dawn");
    await expectTvChromeAt1024(board, "dawn");

    // Advance dawn wait into Day 1 movement (turn)
    session.endMoves();
    await expect(board.locator('[data-day-phase="turn"]')).toHaveText("Turns", { timeout: 20_000 });
    await expect(board.locator("[data-day]")).toHaveText("Day 1");
    await expectInsideTv(board, "[data-moves]", "movement moves");
    await expectInsideTv(board, "[data-travel-plate]", "movement travel plate");
    await expectInsideTv(board, "[data-skull-cue]", "movement skull cue");
    await expectTvChromeAt1024(board, "movement");

    // 2. Village (place) via direct Enter on provably empty Turn 1 building (#1528)
    const directEnter = deviceMain(pad).locator(
      `button[data-prompt-id="enter--hero-a--${VILLAGE}"]`,
    );
    await expect(directEnter).toBeVisible({ timeout: 20_000 });
    await expect(directEnter).toContainText("Enter Village");
    await enterBuildingWith(pad, 0);

    await expect(board.locator("[data-building-board]")).toBeVisible({ timeout: 20_000 });
    await expect(board.locator("[data-building-board-arrival]")).toHaveText("Inside Village");
    await expect(deviceMain(pad).locator("[data-building-status]")).toContainText(
      "Inside Village · 3 moves left · 0 skulls",
    );
    await expectInsideTv(board, "[data-building-board]", "village panel");
    await expectInsideTv(board, "[data-moves]", "village moves");
    await expectTvChromeAt1024(board, "village");

    // Leave Village back to movement
    await actByAction(pad, "leave");
    await expect(board.locator("[data-travel-plate]")).toBeVisible({ timeout: 20_000 });

    // 3. Dusk (skull-put) at 1024×600 + fallen-building Back path (#1511)
    await pad
      .locator("[data-skull-presses]")
      .getByRole("button", { name: "Already dropped" })
      .click();
    await expect(board.locator('[data-day-phase="skull"]')).toHaveText("Dusk", { timeout: 20_000 });
    await expect(board.locator("#skull [data-skull-note]")).toContainText("advances automatically");
    await expectInsideTv(board, "#skull", "dusk skull panel");
    await expectTvChromeAt1024(board, "dusk");

    // Open A building fell -> pick a kingdom -> Back -> Back -> picker closed, no building fell
    await pad.locator("[data-fallen-open]").click();
    await expect(pad.locator('[data-fallen-pick="kingdom"]')).toBeVisible();
    await expect(pad.locator("[data-fallen-note]")).toContainText("Tap Back if no building fell");
    await pad.locator("[data-fallen-kingdom]").first().click();
    await expect(pad.locator('[data-fallen-pick="building"]')).toBeVisible();
    await pad.locator("[data-fallen-back]").click();
    await expect(pad.locator('[data-fallen-pick="kingdom"]')).toBeVisible();
    await pad.locator("[data-fallen-back]").click();
    await expect(pad.locator("[data-fallen-pick]")).toHaveCount(0);

    // Advance the 8s placement wait -> Day 2 starts cleanly with no false countdown text on iPad
    session.waitClock?.advance(8_000);
    await expect(board.locator("[data-day]")).toHaveText("Day 2", { timeout: 20_000 });
    session.endMoves();
    await expect(board.locator('[data-day-phase="turn"]')).toHaveText("Turns", { timeout: 20_000 });
    await expect(pad.locator("[data-skull-guidance]")).toHaveCount(0);
    await expect(pad.locator("[data-skull-consequences]")).toContainText("Corrections only");
  } finally {
    await context.close();
    await session.host.close();
  }
});
