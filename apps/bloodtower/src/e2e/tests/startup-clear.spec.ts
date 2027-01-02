import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  enterWithTower,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";
import { act, deviceMain } from "./support/device.ts";

/*
 * The TV before play at 1024 × 600: an open panel has the TV to itself (#1513), and Help and the
 * join QR cross neither the dialog nor its status line (#1522).
 */

const TV = { width: 1024, height: 600 } as const;
const IPAD = { width: 1032, height: 1376 } as const;

/** Whether two things on the TV share any pixel. */
const overlaps = async (first: Locator, second: Locator) => {
  const [a, b] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  if (!a || !b) throw new Error("Nothing drawn to measure.");
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
};

const expectCornerClear = async (tv: Page) => {
  const corner = tv.locator("[data-join-corner]");
  await expect(corner).toBeVisible();
  await expect.poll(() => overlaps(corner, tv.locator(".bt-dialog-frame"))).toBe(false);
  await expect.poll(() => overlaps(corner, tv.locator(".bt-next"))).toBe(false);
};

test(
  "before play, a panel has the TV to itself, and Help and the join QR keep clear",
  { tag: "@desktop-only" },
  async ({ browser }, testInfo) => {
    test.setTimeout(180_000);
    const session = await startAcceptanceHost(testInfo, { seed: "startup-clear" });
    const tvContext = await browser.newContext({ baseURL: session.baseURL, viewport: TV });
    const padContext = await browser.newContext({
      baseURL: session.baseURL,
      viewport: IPAD,
      hasTouch: true,
    });
    const snap = (tv: Page, name: string) => tv.screenshot({ path: testInfo.outputPath(name) });
    try {
      const tv = await tvContext.newPage();
      await tv.goto("/board");
      const pad = await padContext.newPage();
      await installSessionSocketHook(pad);
      await pad.goto(`/join?code=${session.host.joinCode}`);
      // With the Tower (the mock), so that Volume is on offer too.
      await enterWithTower(pad);
      const story = tv.locator('[data-startup-panel="pick-story"]');
      await expect(story).toBeVisible();

      for (const [item, title] of [
        ["game-board-setup", "Game board setup"],
        ["volume", "Volume"],
        ["tv-delay", "TV delay"],
      ] as const) {
        await pad.locator('[data-bottom-bar] [data-action="menu"]').click();
        await pad.locator(`[data-menu] [data-gear-item="${item}"]`).click();
        await expect(tv.locator(".bt-startup-sheet")).toBeVisible();
        await expect(story).toHaveCount(0);
        await expect(tv.locator("[data-join-corner]")).toHaveCount(0);
        // Both screens name the task, and the TV shows all of it at a size to read.
        const panel = tv.locator(`.bt-startup-sheet > [data-panel="${item}"]`);
        await expect(panel.getByRole("heading", { level: 2 })).toHaveText(title);
        await expect(pad.getByRole("heading", { level: 1 })).toHaveText(title);
        const fit = await panel.evaluate((node) => {
          const box = node.getBoundingClientRect();
          return {
            inside:
              box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
            clipped:
              node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1,
            fontSize: Number.parseFloat(getComputedStyle(node).fontSize),
          };
        });
        expect(fit).toMatchObject({ inside: true, clipped: false });
        expect(fit.fontSize).toBeGreaterThanOrEqual(16);
        await snap(tv, `${item}.png`);
        await pad.locator("[data-gear-panel] > button.bt-primary").click();
        await expect(story).toBeVisible();
      }

      const help = pad.locator('[data-bottom-bar] [data-action="help"]');
      await help.click();
      const banner = tv.locator("[data-shared-help]");
      await expect(banner).toBeVisible();
      await expect(tv.locator(".bt-next")).toBeHidden();
      await expect.poll(() => overlaps(banner, tv.locator(".bt-dialog-frame"))).toBe(false);
      await snap(tv, "help.png");
      await pad.locator("[data-help] .bt-menu-close").click();
      await expect(banner).toHaveCount(0);
      await expect(tv.locator(".bt-next")).toBeVisible();

      await act(pad, "continue-pick-story-test", "continue");
      await expect(deviceMain(pad)).toHaveAttribute("data-screen", "game-settings");
      await expectCornerClear(tv);
      await snap(tv, "hero-count.png");
      await pad.locator('button[data-setting="party-size"][data-option="n-2"]').click();
      await act(pad, "continue-game-settings", "continue");
      await expect(tv.locator('[data-startup-panel="claim-heroes"]')).toBeVisible();
      await expectCornerClear(tv);
      // The Party dialog sits in the middle of the TV, not pinned to one side (#1522).
      const frame = await tv.locator(".bt-dialog-frame").boundingBox();
      if (!frame) throw new Error("Nothing drawn to measure.");
      expect(Math.abs(frame.x + frame.width / 2 - TV.width / 2)).toBeLessThanOrEqual(2);
      await snap(tv, "hero-selection.png");
    } finally {
      await tvContext.close();
      await padContext.close();
      await session.host.close();
    }
  },
);
