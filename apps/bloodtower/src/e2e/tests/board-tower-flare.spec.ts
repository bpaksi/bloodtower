import { type BrowserContext, expect, test } from "@playwright/test";
import {
  enterWithTowerKeepSound,
  installSessionSocketHook,
  startAcceptanceHost,
} from "./support/acceptance.ts";

test.describe("Board window glow tower-ready flare (#878)", () => {
  test(
    "holds dim until the Dark Tower connects, then flares and runs candle flicker on /board",
    { tag: "@desktop-only" },
    async ({ browser }, testInfo) => {
      test.setTimeout(120_000);
      const session = await startAcceptanceHost(testInfo, { seed: "tower-flare-878" });
      const contexts: BrowserContext[] = [];
      try {
        const boardCtx = await browser.newContext({
          baseURL: session.baseURL,
          viewport: { width: 1920, height: 1080 },
          reducedMotion: "no-preference",
        });
        contexts.push(boardCtx);
        const board = await boardCtx.newPage();
        await board.goto("/board");

        const backdrop = board.locator(".bt-board-backdrop");
        const glows = board.locator(".bt-board-backdrop > .bt-window-glow");
        await expect(backdrop).toHaveAttribute("data-tower-glow", "dim");
        await expect(glows).toHaveCount(4);

        const dimStyle = await glows.first().evaluate((el) => {
          const cs = getComputedStyle(el);
          return { opacity: Number(cs.opacity), animationName: cs.animationName };
        });
        expect(dimStyle.opacity).toBeLessThanOrEqual(0.3);
        expect(dimStyle.animationName).toBe("none");

        // Join an iPad and connect the mock Dark Tower.
        const padCtx = await browser.newContext({
          baseURL: session.baseURL,
          viewport: { width: 768, height: 1024 },
          hasTouch: true,
        });
        contexts.push(padCtx);
        const pad = await padCtx.newPage();
        await installSessionSocketHook(pad);
        await pad.goto(`/join?code=${session.host.joinCode}`);
        await expect(pad).toHaveURL(/\/device/);

        await enterWithTowerKeepSound(pad);

        // Once connected, the board settles to "ready" (after the 1.2s flare) and runs candle flicker.
        await expect(backdrop).toHaveAttribute("data-tower-glow", "ready", { timeout: 10_000 });
        const readyStyle = await glows.first().evaluate((el) => {
          const cs = getComputedStyle(el);
          return { opacity: Number(cs.opacity), animationName: cs.animationName };
        });
        expect(readyStyle.opacity).toBeGreaterThanOrEqual(0.6);
        expect(readyStyle.animationName).toBe("bt-window-flicker");
      } finally {
        for (const ctx of contexts) await ctx.close();
        await session.host.close();
      }
    },
  );

  test(
    "respects prefers-reduced-motion: static dim-to-bright step with no animation",
    { tag: "@desktop-only" },
    async ({ browser }, testInfo) => {
      test.setTimeout(120_000);
      const session = await startAcceptanceHost(testInfo, { seed: "tower-flare-reduced-878" });
      const contexts: BrowserContext[] = [];
      try {
        const boardCtx = await browser.newContext({
          baseURL: session.baseURL,
          viewport: { width: 1920, height: 1080 },
          reducedMotion: "reduce",
        });
        contexts.push(boardCtx);
        const board = await boardCtx.newPage();
        await board.goto("/board");

        const backdrop = board.locator(".bt-board-backdrop");
        const glows = board.locator(".bt-board-backdrop > .bt-window-glow");
        await expect(backdrop).toHaveAttribute("data-tower-glow", "dim");
        const dimStyle = await glows.first().evaluate((el) => {
          const cs = getComputedStyle(el);
          return { opacity: Number(cs.opacity), animationName: cs.animationName };
        });
        expect(dimStyle.opacity).toBeLessThanOrEqual(0.3);
        expect(dimStyle.animationName).toBe("none");

        const padCtx = await browser.newContext({
          baseURL: session.baseURL,
          viewport: { width: 768, height: 1024 },
          hasTouch: true,
        });
        contexts.push(padCtx);
        const pad = await padCtx.newPage();
        await installSessionSocketHook(pad);
        await pad.goto(`/join?code=${session.host.joinCode}`);
        await expect(pad).toHaveURL(/\/device/);

        await enterWithTowerKeepSound(pad);

        await expect(backdrop).toHaveAttribute("data-tower-glow", "ready", { timeout: 10_000 });
        const readyStyle = await glows.first().evaluate((el) => {
          const cs = getComputedStyle(el);
          return { opacity: Number(cs.opacity), animationName: cs.animationName };
        });
        expect(readyStyle.opacity).toBeGreaterThanOrEqual(0.85);
        expect(readyStyle.animationName).toBe("none");
      } finally {
        for (const ctx of contexts) await ctx.close();
        await session.host.close();
      }
    },
  );
});
