import { expect, test } from "@playwright/test";

test("landing page has fire flicker, window silhouette, and manual Play/Replay intro popover", async ({
  page,
}, testInfo) => {
  const baseURL = testInfo.project.use.baseURL ?? "http://127.0.0.1:4788";
  // Headless Chromium builds omit proprietary H.264 decoding; stub media play() so the
  // playback state machine (manual start, hold-on-final-frame, replay) can be verified cleanly
  // while still verifying the real HTTP 206 video/mp4 response below.
  await page.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value() {
        this.dispatchEvent(new Event("play"));
        return Promise.resolve();
      },
    });
  });

  await page.goto("/");
  await expect(page.locator('[data-screen="title"]')).toBeVisible();

  // Backdrop fire flicker layers (a-d) and cloaked window silhouette are mounted and served.
  await expect(page.locator(".bt-title-backdrop > .bt-title-window-glow")).toHaveCount(4);
  const silhouette = page.locator(".bt-title-backdrop > [data-window-silhouette]");
  await expect(silhouette).toHaveCount(1);
  const silhouetteSrc = await silhouette.getAttribute("src");
  expect(silhouetteSrc).toBe("/landing/window-mask/window-silhouette.svg");
  const svgRes = await page.request.get(new URL(silhouetteSrc ?? "", baseURL).href);
  expect(svgRes.status()).toBe(200);
  expect(svgRes.headers()["content-type"]).toContain("image/svg+xml");

  // Intro movie does NOT autoplay on load.
  await expect(page.locator("[data-intro-popover]")).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);

  const playBtn = page.locator('[data-action="intro-play"]');
  const replayBtn = page.locator('[data-action="intro-replay"]');
  await expect(playBtn).toBeVisible();
  await expect(replayBtn).toBeVisible();

  // Clicking Play intro opens the popover over the backdrop without navigating to /board.
  await playBtn.click();
  await expect(page).toHaveURL(/\/$/);
  const popover = page.locator("[data-intro-popover]");
  await expect(popover).toBeVisible();

  const video = popover.locator("video");
  await expect(video).toBeVisible();
  expect(await video.getAttribute("src")).toBe("/landing/intro.mp4");
  expect(await video.getAttribute("autoplay")).toBeNull();

  // Static server serves the MP4 with video/mp4 and byte-range support.
  const mp4Res = await page.request.get(new URL("/landing/intro.mp4", baseURL).href, {
    headers: { Range: "bytes=0-15" },
  });
  expect(mp4Res.status()).toBe(206);
  expect(mp4Res.headers()["content-type"]).toBe("video/mp4");

  // When the video ends, the popover holds on the final frame until Replay or Close.
  await video.evaluate((el: HTMLVideoElement) => {
    el.dispatchEvent(new Event("ended"));
  });
  await expect(popover).toBeVisible();
  await expect(popover).toHaveAttribute("data-intro-state", "ended");
  await expect(popover.locator('[data-action="intro-replay"]')).toBeVisible();
  await expect(popover.locator('[data-action="intro-close"]')).toBeVisible();

  // Replay resets currentTime to 0 and keeps the popover open.
  await popover.locator('[data-action="intro-replay"]').click();
  await expect(popover).toBeVisible();
  await expect(popover).toHaveAttribute("data-intro-state", "playing");
  const timeAfterReplay = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(timeAfterReplay).toBeLessThan(1);

  // Close dismisses the popover and stays on /.
  await popover.locator('[data-action="intro-close"]').click();
  await expect(popover).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});
