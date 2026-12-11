import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BoardBackdrop, nextTowerGlowState } from "./BoardBackdrop.tsx";
import { BOARD_WINDOW_MASK_URL, WINDOW_GLOWS } from "./boardWindowMask.ts";

const BOARD_CSS_PATH = resolve(import.meta.dirname, "board.css");

describe("BoardBackdrop tower-ready window glow (#878)", () => {
  it("transitions dim -> flare on connect, stays ready when already connected, and dims on disconnect", () => {
    expect(nextTowerGlowState(false, false, "dim")).toBe("dim");
    expect(nextTowerGlowState(false, true, "dim")).toBe("flare");
    expect(nextTowerGlowState(true, true, "flare")).toBe("flare");
    expect(nextTowerGlowState(true, true, "ready")).toBe("ready");
    expect(nextTowerGlowState(true, true, "dim")).toBe("ready");
    expect(nextTowerGlowState(true, false, "ready")).toBe("dim");
    expect(nextTowerGlowState(true, false, "flare")).toBe("dim");
  });

  it("renders all four .bt-window-glow layers inside .bt-board-backdrop with dim/ready states", () => {
    const dimHtml = renderToStaticMarkup(<BoardBackdrop towerConnected={false} />);
    expect(dimHtml).toContain('class="bt-board-backdrop"');
    expect(dimHtml).toContain('data-tower-glow="dim"');
    expect(dimHtml).toContain(BOARD_WINDOW_MASK_URL);
    for (const glow of WINDOW_GLOWS) {
      expect(dimHtml).toContain(`data-group="${glow.group}"`);
      expect(dimHtml).toContain(glow.url);
    }

    const readyHtml = renderToStaticMarkup(<BoardBackdrop towerConnected={true} />);
    expect(readyHtml).toContain('data-tower-glow="ready"');
  });

  it("defines dim, flare, and reduced-motion static rules in board.css", () => {
    const css = readFileSync(BOARD_CSS_PATH, "utf8");
    expect(css).toContain('.bt-board > .bt-board-backdrop[data-tower-glow="dim"] .bt-window-glow');
    expect(css).toContain(
      '.bt-board > .bt-board-backdrop[data-tower-glow="flare"] .bt-window-glow',
    );
    expect(css).toContain("@keyframes bt-window-flare");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
