import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChromeBar } from "./ChromeBar.tsx";
import { IpadCorners } from "./IpadCorners.tsx";
import { JoinScreen } from "./JoinScreen.tsx";

const APP_ROOT = join(import.meta.dirname, "../../../..");
const MOCK_JPEG = "/ipad/b-engraved-ipad-move-map.jpg";

describe("DEC-233 theme B iPad corners", () => {
  it("draws four clean engraved corners, not windows on the move-map mock (#592)", () => {
    const html = renderToStaticMarkup(createElement(IpadCorners));
    expect(html).toContain('data-ipad-corners="theme-b"');
    expect(html).not.toContain(MOCK_JPEG);
    expect(html.match(/data-ipad-corner="/g)).toHaveLength(4);
    for (const corner of ["tl", "tr", "bl", "br"]) {
      expect(html).toContain(`data-ipad-corner="${corner}"`);
      expect(html).toContain(`/ipad/corners/corner-${corner}.png`);
    }
  });

  it("draws those corners from the bottom bar without taking the Story board frame", () => {
    const html = renderToStaticMarkup(createElement(ChromeBar, { live: false }));
    expect(html).toContain("data-bottom-bar");
    expect(html).toContain('data-ipad-corners="theme-b"');
    expect(html).not.toContain("dialog-frame");
    const board = readFileSync(join(import.meta.dirname, "../board/board.css"), "utf8");
    expect(board).toContain("/board/dialog-frame/dialog-frame.svg");
    expect(board).not.toContain(MOCK_JPEG);
    expect(board).not.toContain("/ipad/corners/");
    expect(board).not.toContain("data-ipad-corner");
  });

  it("serves the #220 JPEG unchanged", () => {
    const served = readFileSync(join(APP_ROOT, "public/ipad/b-engraved-ipad-move-map.jpg"));
    const mock = readFileSync(
      join(APP_ROOT, "../../docs/ui-mocks/weekend-w1/b-engraved-ipad-move-map.jpg"),
    );
    expect(createHash("sha256").update(served).digest("hex")).toBe(
      "92625a3660c9bffe189c66ca13636b75b9c56e2c7b890bd3ca4c7f8488dc4f6f",
    );
    expect(Buffer.compare(served, mock)).toBe(0);
  });

  it("styles #594 Theme B typography, chamfered buttons, join borders, and the medallion toolbar", () => {
    const joinHtml = renderToStaticMarkup(createElement(JoinScreen, { live: true, code: null }));
    expect(joinHtml).toMatch(/name="code"[^>]*border-2|border-2[^>]*name="code"/);
    expect(joinHtml).toMatch(/name="token"[^>]*border-2|border-2[^>]*name="token"/);

    const layout = readFileSync(join(import.meta.dirname, "../../app/layout.tsx"), "utf8");
    expect(layout).toContain("game-tokens.css");

    const globals = readFileSync(join(import.meta.dirname, "../../app/globals.css"), "utf8");
    expect(globals).toContain("var(--bt-grain)");
    expect(globals).toContain("var(--bt-font-body)");
    expect(globals).toContain("var(--bt-font-title)");
    expect(globals).toContain("var(--bt-font-label)");
    expect(globals).toContain("clip-path: polygon(");
    expect(globals).toContain(".bt-bottom-bar::before");
    expect(globals).toContain(".bt-bottom-bar .bt-medallion");
  });
});

const CORNER_DIR = join(APP_ROOT, "public/ipad/corners");
const ART_DIR = join(APP_ROOT, "plans/briefs/CU/18-corner-medallions/art");
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
/** Width, height, bit depth and colour type from a PNG's IHDR chunk. */
const pngHeader = (path: string) => {
  const bytes = readFileSync(path);
  expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
  expect(bytes.subarray(12, 16).toString("latin1")).toBe("IHDR");
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24],
    colourType: bytes[25],
  };
};

describe("CU/18 corner medallions (DEC-706, ART-080, UI-032)", () => {
  it("EV-01: the four corner PNGs are the approved art, 480x480 RGBA, in place", () => {
    const hashes = new Set<string>();
    for (const corner of ["tl", "tr", "bl", "br"]) {
      const served = join(CORNER_DIR, `corner-${corner}.png`);
      expect(sha256(served), `corner-${corner}.png`).toBe(
        sha256(join(ART_DIR, `corner-${corner}.png`)),
      );
      hashes.add(sha256(served));
      // Colour type 6 is RGBA.
      expect(pngHeader(served)).toEqual({ width: 480, height: 480, bitDepth: 8, colourType: 6 });
    }
    // No corner is a copy of another (a lower drawing in an upper corner would match it).
    expect(hashes.size).toBe(4);
    const html = renderToStaticMarkup(createElement(IpadCorners));
    expect(html.match(/data-ipad-corner="/g)).toHaveLength(4);
    for (const corner of ["tl", "tr", "bl", "br"]) {
      expect(html).toContain(`/ipad/corners/corner-${corner}.png`);
    }
    const shipped = [
      ...readdirSync(join(APP_ROOT, "public/ipad")),
      ...readdirSync(CORNER_DIR).map((name) => `corners/${name}`),
    ];
    expect(shipped.filter((name) => name.includes("glyph-"))).toEqual([]);
    expect(readdirSync(CORNER_DIR).sort()).toEqual([
      "corner-bl.png",
      "corner-br.png",
      "corner-tl.png",
      "corner-tr.png",
    ]);
  });

  it("EV-02: the corner size is a fixed 160px, with no clamp or vw", () => {
    const globals = readFileSync(join(import.meta.dirname, "../../app/globals.css"), "utf8");
    const lines = globals.split("\n").filter((line) => line.includes("--bt-ipad-corner:"));
    expect(lines).toHaveLength(1);
    expect(lines[0]?.trim()).toBe("--bt-ipad-corner: 160px;");
    expect(lines[0]).not.toMatch(/clamp\(|vw/);
  });

  it("EV-13: one var reads the safe-area inset; the lift is max(0, inset - 14)", () => {
    const globals = readFileSync(join(import.meta.dirname, "../../app/globals.css"), "utf8");
    expect(globals.match(/--bt-safe-bottom:\s*env\(safe-area-inset-bottom/g)).toHaveLength(1);
    expect(globals.match(/env\(safe-area-inset-bottom/g)).toHaveLength(1);
    expect(globals).toContain("--bt-lift: max(0px, calc(var(--bt-safe-bottom) - 14px));");
    for (const rule of [".bt-ipad-corner-bl {", ".bt-ipad-corner-br {"]) {
      const at = globals.indexOf(rule);
      expect(globals.slice(at, globals.indexOf("}", at))).toContain("bottom: var(--bt-lift);");
    }
  });

  it("EV-05, EV-15: the upper corners hold nothing; ? and gear stay out of the corner layer", () => {
    const html = renderToStaticMarkup(createElement(IpadCorners));
    for (const corner of ["tl", "tr", "bl", "br"]) {
      expect(html).toMatch(new RegExp(`<span[^>]*data-ipad-corner="${corner}"[^>]*></span>`));
    }
    expect(html).not.toContain("<button");
    expect(html).not.toContain("data-action");
    expect(html).not.toContain("data-medallion");
    expect(html).toContain('aria-hidden="true"');
  });
});
