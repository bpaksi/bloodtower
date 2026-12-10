import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const WEB_ROOT = resolve(import.meta.dirname, "../..");
const PUBLIC_ROOT = resolve(WEB_ROOT, "../../public");
const TITLE_CSS_PATH = resolve(WEB_ROOT, "styles/title-screen.css");

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, "u").exec(css);
  return match?.[1] ?? "";
}

describe("title screen drifting mist layer (#686)", () => {
  it("ships the crimson title hero artwork alongside hero.webp", () => {
    expect(existsSync(resolve(PUBLIC_ROOT, "landing/title-hero.jpg"))).toBe(true);
    expect(existsSync(resolve(PUBLIC_ROOT, "landing/bats/tower-mask.png"))).toBe(true);
  });

  it("enforces opacity cap (<= 0.35), 40-90s cycle, pointer-events: none, pause-on-hidden, and tower cutout", () => {
    const css = readFileSync(TITLE_CSS_PATH, "utf8");
    const mist = cssBlock(css, ".bt-title-mist");
    const far = cssBlock(css, ".bt-title-mist-layer--far");
    const near = cssBlock(css, ".bt-title-mist-layer--near");
    const paused = cssBlock(css, '.bt-title-mist[data-paused="true"] .bt-title-mist-layer');
    const tower = cssBlock(css, ".bt-title-mist-tower");

    const opacityMatch = /opacity:\s*([0-9.]+)/u.exec(mist);
    expect(opacityMatch).not.toBeNull();
    expect(Number(opacityMatch?.[1])).toBeLessThanOrEqual(0.35);
    expect(mist).toContain("pointer-events: none");

    for (const [label, block] of [
      ["far", far],
      ["near", near],
    ] as const) {
      const dur = /animation:\s*bt-title-mist-drift\s+(\d+)s\s+linear\s+infinite/u.exec(block);
      expect(dur, `${label} mist animation`).not.toBeNull();
      const seconds = Number(dur?.[1]);
      expect(seconds).toBeGreaterThanOrEqual(40);
      expect(seconds).toBeLessThanOrEqual(90);
    }

    expect(paused).toContain("animation-play-state: paused");
    expect(tower).toContain('url("/landing/bats/tower-mask.png")');
    expect(tower).toContain("pointer-events: none");
  });
});
