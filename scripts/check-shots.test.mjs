import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { diffShots, runCheckShots } from "./check-shots.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");

const catalog = [
  { screen: "c4.09-battle", variant: "choice" },
  { screen: "c4.09-battle", variant: "warn" },
  { screen: "shell.device", variant: "play" },
];

const page = (role, marks) => ({
  role,
  screenId: marks.at(-1)?.screen ?? null,
  variant: marks.at(-1)?.variant ?? null,
  meta: null,
  png: "x.png",
  source: null,
  mockupRef: null,
  marks,
});

const row = (pairId, boardMarks, padMarks = [], expected) => ({
  pairId,
  project: "desktop",
  testName: "t",
  board: page("storyboard", boardMarks),
  pads: [page("device", padMarks)],
  ...(expected ? { expected } : {}),
});

describe("diffShots", () => {
  it("sorts declared states into covered and uncovered, from every mark on every page", () => {
    const result = diffShots(catalog, [
      row(
        "one",
        [{ screen: "c4.09-battle", variant: "choice" }],
        [{ screen: "shell.device", variant: "play" }],
      ),
    ]);
    assert.deepEqual(
      result.covered.map((s) => `${s.screen}#${s.variant}:${s.pairs.join(",")}`),
      ["c4.09-battle#choice:desktop/one", "shell.device#play:desktop/one"],
    );
    assert.deepEqual(result.uncovered, [{ screen: "c4.09-battle", variant: "warn" }]);
    assert.deepEqual(result.unregistered, []);
    assert.deepEqual(result.stale, []);
  });

  it("calls a captured state the code does not declare unregistered", () => {
    const result = diffShots(catalog, [
      row(
        "one",
        [{ screen: "c4.09-battle", variant: "gone" }],
        [{ screen: "shell.device", variant: "play" }],
      ),
    ]);
    assert.deepEqual(
      result.unregistered.map((s) => [s.screen, s.variant, s.pairs]),
      [["c4.09-battle", "gone", ["desktop/one"]]],
    );
  });

  it("calls a page with no mark at all unregistered", () => {
    const result = diffShots(catalog, [row("bare", [{ screen: "c4.09-battle", variant: "warn" }])]);
    assert.deepEqual(
      result.unregistered.map((s) => [s.screen, s.variant, s.pairs]),
      [[null, null, ["desktop/bare (device)"]]],
    );
  });

  it("calls an expected state the code no longer declares stale", () => {
    const result = diffShots(catalog, [
      row(
        "one",
        [{ screen: "c4.09-battle", variant: "choice" }],
        [{ screen: "shell.device", variant: "play" }],
        [{ screen: "c4.09-battle", variant: "old-look" }],
      ),
    ]);
    assert.deepEqual(result.stale, [
      { screen: "c4.09-battle", variant: "old-look", pairs: ["desktop/one"] },
    ]);
  });
});

describe("runCheckShots", () => {
  const withDir = (shots, fn) => {
    const dir = mkdtempSync(join(tmpdir(), "bt-check-shots-"));
    try {
      if (shots) writeFileSync(join(dir, "shots.json"), JSON.stringify(shots));
      return fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("keeps a copy of the catalog in the shots folder and passes with only uncovered states", () => {
    const shots = {
      rows: [
        row(
          "one",
          [
            { screen: "shell.story-board", variant: "move" },
            { screen: "c4.09-battle", variant: "choice" },
          ],
          [{ screen: "shell.device", variant: "play" }],
        ),
      ],
    };
    withDir(shots, (dir) => {
      const { code, lines } = runCheckShots(ROOT, dir);
      assert.equal(code, 0, lines.join("\n"));
      assert.ok(existsSync(join(dir, "expected-screens.json")));
      const copy = JSON.parse(readFileSync(join(dir, "expected-screens.json"), "utf8"));
      assert.ok(copy.screens.some((s) => s.screen === "c4.09-battle"));
      assert.match(lines.join("\n"), /covered 3 .* uncovered \d+ .* unregistered 0 .* stale 0/);
    });
  });

  it("fails on unregistered or stale, and with --strict-uncovered on uncovered", () => {
    const bad = { rows: [row("one", [{ screen: "c4.09-battle", variant: "gone" }])] };
    withDir(bad, (dir) => assert.equal(runCheckShots(ROOT, dir).code, 1));
    const good = { rows: [row("one", [{ screen: "c4.09-battle", variant: "choice" }], [])] };
    good.rows[0].pads = [];
    withDir(good, (dir) => {
      assert.equal(runCheckShots(ROOT, dir).code, 0);
      assert.equal(runCheckShots(ROOT, dir, { strictUncovered: true }).code, 1);
    });
  });

  it("fails and says how to make shots.json when there is none", () => {
    withDir(null, (dir) => {
      const { code, lines } = runCheckShots(ROOT, dir);
      assert.equal(code, 1);
      assert.match(lines.join("\n"), /BT_SHOTS_DIR/);
    });
  });
});
