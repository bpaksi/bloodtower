import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { bugStub, chapterOf, renderViewer, runShotsViewer, viewerRows } from "./shots-viewer.mjs";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const MOCKUP = "apps/bloodtower/plans/briefs/C4/09-battle-board/mockup.html";

const catalog = [
  {
    screen: "c4.09-battle",
    variant: "warn",
    role: "storyboard",
    componentFile: "apps/bloodtower/src/web/components/board/BattleScene.tsx",
    mockupRef: MOCKUP,
  },
  {
    screen: "c4.09-battle",
    variant: "victory",
    role: "storyboard",
    componentFile: "apps/bloodtower/src/web/components/board/BattleScene.tsx",
    mockupRef: null,
  },
  {
    screen: "shell.device",
    variant: "play",
    role: "device",
    componentFile: "apps/bloodtower/src/web/components/device/CoreDeviceScreen.tsx",
    mockupRef: null,
  },
];

const page = (role, screenId, variant, png, extra = {}) => ({
  role,
  screenId,
  variant,
  meta: null,
  png,
  source: null,
  mockupRef: null,
  marks: screenId ? [{ screen: screenId, variant }] : [],
  ...extra,
});

const shot = {
  pairId: "c4-10-ev04-choice",
  project: "ipad",
  testName: "c4-round.spec.ts › C4/10 › EV-01",
  board: page("storyboard", "c4.09-battle", "warn", "ipad/c4-10-ev04-choice--board.png", {
    meta: { round: 1 },
    source: "apps/bloodtower/src/web/components/board/BattleScene.tsx",
    mockupRef: MOCKUP,
  }),
  pads: [
    page("device", "shell.device", "play", "ipad/c4-10-ev04-choice--ipad-1.png"),
    page("device", "shell.device", "play", "ipad/c4-10-ev04-choice--ipad-2.png"),
  ],
  mockupRef: MOCKUP,
};

describe("viewerRows", () => {
  it("makes one row per captured moment and one per uncovered state", () => {
    const rows = viewerRows(catalog, [shot]);
    assert.deepEqual(
      rows.map((row) => [row.status, row.screen, row.variant]),
      [
        ["covered", "c4.09-battle", "warn"],
        ["uncovered", "c4.09-battle", "victory"],
      ],
    );
    assert.equal(rows[0].pads.length, 2);
  });

  it("calls a moment with a state the code does not declare unregistered", () => {
    const odd = { ...shot, board: page("storyboard", "c4.09-battle", "gone", "b.png") };
    assert.equal(viewerRows(catalog, [odd])[0].status, "unregistered");
  });

  it("groups by chapter from the screen key; other keys are shell", () => {
    assert.equal(chapterOf("c4.09-battle"), "C4");
    assert.equal(chapterOf("c3.12-event"), "C3");
    assert.equal(chapterOf("shell.device"), "shell");
    assert.equal(chapterOf("cu.15-purse-spin"), "shell");
    assert.equal(chapterOf(null), "shell");
  });
});

describe("bugStub", () => {
  it("carries the screen, meta, component, test, both PNG paths and the mockup", () => {
    const stub = bugStub(viewerRows(catalog, [shot])[0]);
    for (const part of [
      "Screen: c4.09-battle#warn",
      'Meta: {"round":1}',
      "Component: apps/bloodtower/src/web/components/board/BattleScene.tsx",
      "Test: c4-round.spec.ts › C4/10 › EV-01",
      "Board PNG: ipad/c4-10-ev04-choice--board.png",
      "iPad PNG: ipad/c4-10-ev04-choice--ipad-1.png, ipad/c4-10-ev04-choice--ipad-2.png",
      `Mockup: ${MOCKUP}`,
    ]) {
      assert.ok(stub.includes(part), `${part}\n---\n${stub}`);
    }
  });

  it("writes unavailable for what an uncovered row does not have", () => {
    const stub = bugStub(viewerRows(catalog, [])[2]);
    assert.match(stub, /Screen: shell\.device#play/);
    assert.match(stub, /Meta: unavailable/);
    assert.match(stub, /Test: unavailable/);
    assert.match(stub, /Board PNG: unavailable/);
    assert.match(stub, /Mockup: unavailable/);
    assert.match(stub, /CoreDeviceScreen\.tsx/);
  });
});

describe("renderViewer", () => {
  const html = renderViewer(viewerRows(catalog, [shot]), { root: "/repo" });

  it("shows the board and every pad side by side, by relative path", () => {
    assert.match(html, /<img[^>]+src="ipad\/c4-10-ev04-choice--board\.png"/);
    assert.match(html, /src="ipad\/c4-10-ev04-choice--ipad-1\.png"/);
    assert.match(html, /src="ipad\/c4-10-ev04-choice--ipad-2\.png"/);
  });

  it("offers chapter, screen and coverage filters", () => {
    assert.match(html, /<select[^>]+data-filter="chapter"/);
    assert.match(html, /<select[^>]+data-filter="screen"/);
    assert.match(html, /<select[^>]+data-filter="status"/);
    for (const status of ["covered", "uncovered", "unregistered"]) {
      assert.match(html, new RegExp(`<option value="${status}"`));
    }
  });

  it("links the mockup in the repo, and has a Copy bug stub button per row", () => {
    assert.ok(html.includes(`href="file:///repo/${MOCKUP}"`), html);
    assert.equal(html.match(/data-copy-stub/g)?.length, 2);
  });

  it("escapes text from the run", () => {
    const evil = { ...shot, testName: '<script>alert("x")</script>' };
    const page = renderViewer(viewerRows(catalog, [evil]), { root: "/repo" });
    assert.ok(!page.includes('<script>alert("x")'));
    assert.ok(page.includes("&lt;script&gt;"));
  });
});

describe("runShotsViewer", () => {
  it("writes index.html and the catalog copy next to shots.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "bt-viewer-"));
    try {
      writeFileSync(join(dir, "shots.json"), JSON.stringify({ rows: [shot] }));
      const { code, lines } = runShotsViewer(ROOT, dir);
      assert.equal(code, 0, lines.join("\n"));
      assert.ok(existsSync(join(dir, "expected-screens.json")));
      const html = readFileSync(join(dir, "index.html"), "utf8");
      assert.match(html, /^<!doctype html>/);
      assert.match(lines.join("\n"), /index\.html/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails and says how to make shots.json when there is none", () => {
    const dir = mkdtempSync(join(tmpdir(), "bt-viewer-"));
    try {
      const { code, lines } = runShotsViewer(ROOT, dir);
      assert.equal(code, 1);
      assert.match(lines.join("\n"), /BT_SHOTS_DIR/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
