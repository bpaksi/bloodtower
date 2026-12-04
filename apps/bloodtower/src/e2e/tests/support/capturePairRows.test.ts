import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendShotRow, pageShot, type ShotRow, shotNames } from "./capturePairRows.ts";

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "bt-shots-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mark = (screen: string, variant: string, leaf: boolean) => ({
  screen,
  variant,
  role: "storyboard",
  meta: leaf ? '{"round":1}' : null,
  source: `apps/bloodtower/src/web/components/board/${screen}.tsx`,
  mockupRef: leaf ? "apps/bloodtower/plans/briefs/C4/09-battle-board/mockup.html" : null,
  leaf,
});

const row = (pairId: string): ShotRow => ({
  pairId,
  project: "desktop",
  testName: "c4-battle.spec.ts › a battle",
  board: pageShot("storyboard", [], `desktop/${pairId}--board.png`),
  pads: [],
});

describe("shotNames", () => {
  it("names one pad --ipad and several --ipad-N, under the project's folder", () => {
    expect(shotNames("desktop", "c4-09-ev04-battle", 1)).toEqual({
      board: "desktop/c4-09-ev04-battle--board.png",
      pads: ["desktop/c4-09-ev04-battle--ipad.png"],
    });
    expect(shotNames("ipad", "c4-10-ev04-choice", 2).pads).toEqual([
      "ipad/c4-10-ev04-choice--ipad-1.png",
      "ipad/c4-10-ev04-choice--ipad-2.png",
    ]);
  });
});

describe("pageShot", () => {
  it("names the innermost mark and keeps every mark on the page for coverage", () => {
    const shot = pageShot(
      "storyboard",
      [mark("shell.story-board", "move", false), mark("c4.09-battle", "warn", true)],
      "desktop/x--board.png",
    );
    expect(shot).toMatchObject({
      role: "storyboard",
      screenId: "c4.09-battle",
      variant: "warn",
      meta: { round: 1 },
      png: "desktop/x--board.png",
      mockupRef: "apps/bloodtower/plans/briefs/C4/09-battle-board/mockup.html",
    });
    expect(shot.marks).toEqual([
      { screen: "shell.story-board", variant: "move" },
      { screen: "c4.09-battle", variant: "warn" },
    ]);
  });

  it("writes null, shown as unavailable, for a page with no mark", () => {
    expect(pageShot("device", [], "phone/x--ipad.png")).toMatchObject({
      role: "device",
      screenId: null,
      variant: null,
      meta: null,
      marks: [],
    });
  });

  it("keeps meta it cannot parse as text, never dropping it", () => {
    const bad = { ...mark("c4.09-battle", "warn", true), meta: "{not json" };
    expect(pageShot("storyboard", [bad], "x.png").meta).toEqual({ raw: "{not json" });
  });
});

describe("appendShotRow", () => {
  it("starts shots.json and appends one row per call", async () => {
    const dir = tempDir();
    await appendShotRow(dir, row("one"));
    await appendShotRow(dir, row("two"));
    const shots = JSON.parse(readFileSync(join(dir, "shots.json"), "utf8"));
    expect(shots.rows.map((r: ShotRow) => r.pairId)).toEqual(["one", "two"]);
  });

  it("loses no row when many writers append at once", async () => {
    const dir = tempDir();
    const ids = Array.from({ length: 24 }, (_, n) => `pair-${n}`);
    await Promise.all(ids.map((id) => appendShotRow(dir, row(id))));
    const shots = JSON.parse(readFileSync(join(dir, "shots.json"), "utf8"));
    expect(shots.rows.map((r: ShotRow) => r.pairId).sort()).toEqual([...ids].sort());
  });
});
