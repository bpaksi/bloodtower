import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import {
  ALLOWED_HERO_COUNTS,
  classifyWinRate,
  formatTuningReport,
  runTuningPass,
  WIN_RATE_FLOOR,
  WIN_RATE_HIGH_FLAG,
} from "./tuningPass.ts";

const REPORT_PATH = resolve(import.meta.dirname, "../../sim/c5-06-balance-report.md");

describe("C5-06 tuning pass (EV-01, EV-02, EV-03)", () => {
  it("enforces DEC-959 party sizes (2, 3, 4; no solo) and win-rate classification", () => {
    expect(ALLOWED_HERO_COUNTS).toEqual([2, 3, 4]);
    expect(WIN_RATE_FLOOR).toBe(0.8);
    expect(WIN_RATE_HIGH_FLAG).toBe(0.95);
    expect(classifyWinRate(0.79)).toBe("lift");
    expect(classifyWinRate(0.8)).toBe("in-band");
    expect(classifyWinRate(0.95)).toBe("in-band");
    expect(classifyWinRate(0.96)).toBe("flag-high");
  });

  it("runs all 300 games (100 each at 2, 3, and 4 heroes) with zero hangs (EV-01, EV-03)", () => {
    const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);
    const report = runTuningPass(catalog.stories, { gamesPerCell: 100, seedPrefix: "c5-06" });

    expect(report.totalGames).toBe(300);
    expect(report.length).toBe("standard");
    expect(report.difficulty).toBe("normal");
    expect(report.cells.map((c) => c.heroCount)).toEqual([2, 3, 4]);
    for (const cell of report.cells) {
      expect(cell.games).toBe(100);
      expect(cell.hungs).toBe(0);
      expect(cell.wins + cell.losses).toBe(100);
    }
    expect(report.anyHung).toBe(false);
    expect(report.hungSeeds).toEqual([]);

    const md = formatTuningReport(report);
    expect(md).toContain("300 total (100 each at 2, 3, and 4 heroes)");
    expect(md).toContain("no solo");
    expect(md).toContain("80% floor");
    expect(md).toContain("> ~95% flagged, not tuned down");
    expect(md).toContain("length and falls reported with no pass/fail band");
  }, 120_000);

  it("commits the C5-06 balance report under apps/bloodtower/src/sim/ (EV-01, EV-02)", () => {
    expect(existsSync(REPORT_PATH)).toBe(true);
    const content = readFileSync(REPORT_PATH, "utf8");
    expect(content).toContain("300 total (100 each at 2, 3, and 4 heroes)");
    expect(content).toContain("Hangs (EV-03):** 0");
    expect(content).not.toMatch(/^\|\s*1\s*\|/m);
  });
});
