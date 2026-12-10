import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";

const WINDOW_MASK_PATH = resolve(
  import.meta.dirname,
  "../../../public/landing/window-mask/window-mask.png",
);

/** Decode an 8-bit PNG (grayscale, grayscale+alpha, RGB, or RGBA) into RGBA bytes. */
function decodePng(buf: Buffer): { width: number; height: number; rgba: Uint8Array } {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8) throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (channels === 0) throw new Error(`Unsupported PNG color type: ${colorType}`);

  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    if (type === "IDAT") idatChunks.push(buf.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * channels;
  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x] ?? 0;
      const a = x >= channels ? (pixels[rowOut + x - channels] ?? 0) : 0;
      const b = y > 0 ? (pixels[rowOut - stride + x] ?? 0) : 0;
      const c = x >= channels && y > 0 ? (pixels[rowOut - stride + x - channels] ?? 0) : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        recon = (val + pr) & 0xff;
      }
      pixels[rowOut + x] = recon;
    }
  }
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    if (channels === 4) {
      rgba[i * 4] = pixels[i * 4] ?? 0;
      rgba[i * 4 + 1] = pixels[i * 4 + 1] ?? 0;
      rgba[i * 4 + 2] = pixels[i * 4 + 2] ?? 0;
      rgba[i * 4 + 3] = pixels[i * 4 + 3] ?? 0;
    } else if (channels === 3) {
      rgba[i * 4] = pixels[i * 3] ?? 0;
      rgba[i * 4 + 1] = pixels[i * 3 + 1] ?? 0;
      rgba[i * 4 + 2] = pixels[i * 3 + 2] ?? 0;
      rgba[i * 4 + 3] = 255;
    } else if (channels === 2) {
      const g = pixels[i * 2] ?? 0;
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = pixels[i * 2 + 1] ?? 0;
    } else {
      const g = pixels[i] ?? 0;
      rgba[i * 4] = g;
      rgba[i * 4 + 1] = g;
      rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = 255;
    }
  }
  return { width, height, rgba };
}

test.describe("Title screen drifting mist (#686)", () => {
  test("renders non-interactive mist, keeps lit windows within +-2/255, and omits mist under reduced motion", {
    tag: "@desktop-only",
  }, async ({ browser, baseURL }) => {
    // 1. Normal motion at 1920x1080 (exact 1:1 with window-mask.png).
    const ctx = await browser.newContext({
      baseURL,
      viewport: { width: 1920, height: 1080 },
      reducedMotion: "no-preference",
    });
    try {
      const page = await ctx.newPage();
      await page.goto("/");
      await expect(page.locator('[data-screen="title"]')).toBeVisible();

      const mist = page.locator("[data-title-mist]");
      await expect(mist).toBeVisible();
      await expect(mist).toHaveAttribute("aria-hidden", "true");
      const mistStyles = await mist.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { pointerEvents: cs.pointerEvents, opacity: Number(cs.opacity) };
      });
      expect(mistStyles.pointerEvents).toBe("none");
      expect(mistStyles.opacity).toBeLessThanOrEqual(0.35);

      // Freeze CSS animations at t=0 and hide the SMIL SVG silhouette for a deterministic same-frame diff.
      await page.addStyleTag({
        content: "[data-window-silhouette] { visibility: hidden !important; }",
      });
      await page.evaluate(() => {
        for (const anim of document.getAnimations()) {
          anim.pause();
          anim.currentTime = 0;
        }
      });
      const shotWithMist = await page.screenshot({ fullPage: false });

      // Hide mist & tower-cutout and re-capture at the exact same flicker frame.
      await page.addStyleTag({
        content: "[data-title-mist], [data-title-mist-tower] { display: none !important; }",
      });
      const shotWithoutMist = await page.screenshot({ fullPage: false });

      const withMist = decodePng(shotWithMist);
      const withoutMist = decodePng(shotWithoutMist);
      const mask = decodePng(readFileSync(WINDOW_MASK_PATH));
      expect(withMist.width).toBe(mask.width);
      expect(withMist.height).toBe(mask.height);

      let checkedWindowPixels = 0;
      let maxDiff = 0;
      for (let i = 0; i < mask.width * mask.height; i++) {
        // Bright pixels in window-mask.png mark the lit tower window and lantern areas.
        const m = mask.rgba[i * 4] ?? 0;
        if (m < 128) continue;
        checkedWindowPixels += 1;
        for (let c = 0; c < 3; c++) {
          const diff = Math.abs(
            (withMist.rgba[i * 4 + c] ?? 0) - (withoutMist.rgba[i * 4 + c] ?? 0),
          );
          if (diff > maxDiff) maxDiff = diff;
        }
      }
      expect(checkedWindowPixels).toBeGreaterThan(500);
      expect(maxDiff).toBeLessThanOrEqual(2);
    } finally {
      await ctx.close();
    }

    // 2. Reduced motion: no mist element in the DOM at all.
    const reducedCtx = await browser.newContext({
      baseURL,
      viewport: { width: 1920, height: 1080 },
      reducedMotion: "reduce",
    });
    try {
      const page = await reducedCtx.newPage();
      await page.goto("/");
      await expect(page.locator('[data-screen="title"]')).toBeVisible();
      await expect(page.locator("[data-title-mist]")).toHaveCount(0);
      await expect(page.locator("[data-title-mist-tower]")).toHaveCount(0);
    } finally {
      await reducedCtx.close();
    }
  });
});
