// Unit tests for the file side of capturePair. They live outside `tests/` (Playwright's testDir)
// so Playwright never collects them; `pnpm -F bloodtower-e2e test` runs them with Vitest.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  missingExpected,
  pageShot,
  putShotRow,
  recordShots,
  type ShotRow,
  shotNames,
} from "../tests/support/capturePairRows.ts";

const REPO = resolve(import.meta.dirname, "../../../../..");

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

const row = (pairId: string, extra: Partial<ShotRow> = {}): ShotRow => ({
  pairId,
  project: "desktop",
  testName: "c4-battle.spec.ts › a battle",
  board: pageShot("storyboard", [], `desktop/${pairId}--board.png`),
  pads: [],
  ...extra,
});

const readRows = (dir: string): ShotRow[] =>
  JSON.parse(readFileSync(join(dir, "shots.json"), "utf8")).rows;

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

describe("putShotRow", () => {
  it("starts shots.json and adds one row per moment", async () => {
    const dir = tempDir();
    await putShotRow(dir, row("one"));
    await putShotRow(dir, row("two"));
    expect(readRows(dir).map((r) => r.pairId)).toEqual(["one", "two"]);
  });

  it("replaces the row of the same project and pairId, as its PNGs are overwritten", async () => {
    const dir = tempDir();
    const old = pageShot(
      "storyboard",
      [mark("c4.09-battle", "warn", true)],
      "desktop/p--board.png",
    );
    const now = pageShot(
      "storyboard",
      [mark("c4.09-battle", "beat", true)],
      "desktop/p--board.png",
    );
    await putShotRow(dir, row("p", { board: old }));
    await putShotRow(dir, row("p", { project: "ipad" }));
    await putShotRow(dir, row("p", { board: now }));
    const rows = readRows(dir);
    expect(rows.map((r) => `${r.project}/${r.pairId}`)).toEqual(["ipad/p", "desktop/p"]);
    expect(rows[1]?.board.variant).toBe("beat");
  });

  it("loses no row when many writers put rows at once", async () => {
    const dir = tempDir();
    const ids = Array.from({ length: 24 }, (_, n) => `pair-${n}`);
    await Promise.all(ids.map((id) => putShotRow(dir, row(id))));
    expect(
      readRows(dir)
        .map((r) => r.pairId)
        .sort(),
    ).toEqual([...ids].sort());
    expect(existsSync(join(dir, "shots.json.lock"))).toBe(false);
  });

  it("never breaks a held lock: it fails naming the folder, and leaves the file as it was", async () => {
    const dir = tempDir();
    await putShotRow(dir, row("kept"));
    mkdirSync(join(dir, "shots.json.lock"));
    const realNow = Date.now;
    const start = realNow();
    // Jump the clock past the give-up time on the second look, so the test does not wait 30 s.
    let calls = 0;
    Date.now = () => (calls++ === 0 ? start : start + 31_000);
    try {
      await expect(putShotRow(dir, row("lost"))).rejects.toThrow(/shots\.json\.lock.*delete/);
    } finally {
      Date.now = realNow;
    }
    expect(readRows(dir).map((r) => r.pairId)).toEqual(["kept"]);
    expect(existsSync(join(dir, "shots.json.lock"))).toBe(true);
  });
});

describe("recordShots", () => {
  const board = pageShot(
    "storyboard",
    [mark("c4.09-battle", "warn", true)],
    "desktop/s--board.png",
  );
  const moment = row("s", {
    board,
    expected: [{ screen: "c4.09-battle", variant: "no-such-state" }],
  });
  const pictures = [{ shot: board, body: Buffer.from("png") }];

  it("records the moment before the expectation is judged, and returns what no page showed", async () => {
    const dir = tempDir();
    const attached: string[] = [];
    const missing = await recordShots(moment, pictures, {
      dir,
      attach: async (name) => {
        attached.push(name);
      },
    });
    expect(missing).toEqual([{ screen: "c4.09-battle", variant: "no-such-state" }]);
    expect(attached).toEqual(["s--board.png"]);
    expect(readFileSync(join(dir, "desktop/s--board.png"), "utf8")).toBe("png");
    expect(readRows(dir)[0]?.expected).toEqual(moment.expected);
  });

  it("so check:shots reports a state the code no longer declares as Stale, and fails", async () => {
    const dir = tempDir();
    await recordShots(moment, pictures, { dir, attach: async () => {} });
    const run = spawnSync(process.execPath, ["scripts/check-shots.mjs", "--dir", dir], {
      cwd: REPO,
      encoding: "utf8",
    });
    expect(run.stderr).toMatch(/unregistered 0 · stale 1/);
    expect(run.stderr).toMatch(/stale c4\.09-battle#no-such-state: expected by desktop\/s/);
    expect(run.status).toBe(1);
  });

  it("writes nothing to disk without BT_SHOTS_DIR, but still attaches", async () => {
    const attached: string[] = [];
    await recordShots(row("t"), [{ shot: row("t").board, body: Buffer.from("x") }], {
      dir: undefined,
      attach: async (name) => {
        attached.push(name);
      },
    });
    expect(attached).toEqual(["t--board.png"]);
  });

  it("missingExpected counts a state on any page, pads included", () => {
    const pad = pageShot("device", [mark("shell.device", "play", true)], "desktop/s--ipad.png");
    expect(
      missingExpected(
        row("s", { pads: [pad], expected: [{ screen: "shell.device", variant: "play" }] }),
      ),
    ).toEqual([]);
  });
});
