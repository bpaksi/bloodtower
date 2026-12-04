import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { WINDOW_GLOWS } from "../board/boardWindowMask.ts";

const WEB_ROOT = resolve(import.meta.dirname, "../..");
const PUBLIC_ROOT = resolve(WEB_ROOT, "../../public");
const TITLE_CSS_PATH = resolve(WEB_ROOT, "styles/title-screen.css");

/** Decode an 8-bit RGBA PNG into raw RGBA bytes (4 bytes per pixel). */
function decodeRgbaPng(filePath: string): { width: number; height: number; rgba: Uint8Array } {
  const buf = readFileSync(filePath);
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8 || colorType !== 6) {
    throw new Error(
      `Expected 8-bit RGBA PNG at ${filePath}, got depth=${bitDepth} type=${colorType}`,
    );
  }
  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    if (type === "IDAT") {
      idatChunks.push(buf.subarray(offset + 8, offset + 8 + length));
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idatChunks));
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x] ?? 0;
      const a = x >= 4 ? (rgba[rowOut + x - 4] ?? 0) : 0;
      const b = y > 0 ? (rgba[rowOut - stride + x] ?? 0) : 0;
      const c = x >= 4 && y > 0 ? (rgba[rowOut - stride + x - 4] ?? 0) : 0;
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
      rgba[rowOut + x] = recon;
    }
  }
  return { width, height, rgba };
}

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, "u").exec(css);
  return match?.[1] ?? "";
}

describe("landing page window-flicker layering (#876)", () => {
  it.fails("isolates .bt-title-backdrop without wrapping mix-blend-mode children in a parent filter", () => {
    const css = readFileSync(TITLE_CSS_PATH, "utf8");
    const backdrop = cssBlock(css, ".bt-title-backdrop");
    const heroLayer = cssBlock(css, ".bt-title-backdrop::before");

    expect(backdrop).toContain("isolation: isolate");
    expect(backdrop).not.toMatch(/\bfilter\s*:/u);
    expect(heroLayer).toMatch(/\bfilter\s*:/u);
  });

  it.fails("keeps transparent (alpha=0) pixels at RGB (0,0,0) in every window-glow PNG", () => {
    for (const glow of WINDOW_GLOWS) {
      const filePath = resolve(PUBLIC_ROOT, glow.url.slice(1));
      const { rgba } = decodeRgbaPng(filePath);
      let dirtyTransparent = 0;
      let litPixels = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i + 3] === 0) {
          if (rgba[i] !== 0 || rgba[i + 1] !== 0 || rgba[i + 2] !== 0) {
            dirtyTransparent++;
          }
        } else {
          litPixels++;
        }
      }
      expect(litPixels, `${glow.url} still has lit halo pixels`).toBeGreaterThan(0);
      expect(dirtyTransparent, `${glow.url} has non-zero RGB on alpha=0 pixels`).toBe(0);
    }
  });
});
