import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { checkE2eWaits } from "./check-e2e-waits.mjs";

const TESTS = "apps/bloodtower/src/e2e/tests";
const ALLOWLIST = "scripts/e2e-waits-allowlist.json";

let root;

const writeRel = (rel, text) => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};

const spec = (name, body) => writeRel(`${TESTS}/${name}`, body);

const allow = (list) => writeRel(ALLOWLIST, `${JSON.stringify(list, null, 2)}\n`);

const inTest = (lines) =>
  [
    'import { expect, test } from "@playwright/test";',
    "",
    'test("x", async ({ page }) => {',
    ...lines.map((line) => `  ${line}`),
    "});",
    "",
  ].join("\n");

const check = () => checkE2eWaits(root);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "e2e-waits-"));
  mkdirSync(join(root, TESTS), { recursive: true });
  allow({});
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("EV-09: a new sleep or a read after a press fails", () => {
  it("(a) a waitForTimeout fails with the file, rule and line", () => {
    spec("a.spec.ts", inTest(["await page.waitForTimeout(100);"]));
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /apps\/bloodtower\/src\/e2e\/tests\/a\.spec\.ts/);
    assert.match(errors[0], /\bwait\b/);
    assert.match(errors[0], /line 4\b/);
  });

  it("(b) a count straight after a click fails with the file, rule and line", () => {
    spec(
      "b.spec.ts",
      inTest([
        'const button = page.locator("button");',
        'const rows = page.locator("tr");',
        "await button.click();",
        "const n = await rows.count();",
      ]),
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tests\/b\.spec\.ts/);
    assert.match(errors[0], /read-after-press/);
    assert.match(errors[0], /line 7\b/);
  });

  it("(c) an await expect between the press and the read passes", () => {
    spec(
      "c.spec.ts",
      inTest([
        'const button = page.locator("button");',
        'const rows = page.locator("tr");',
        'const main = page.locator("main");',
        "await button.click();",
        'await expect(main).toHaveAttribute("data-screen", "x");',
        "const n = await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("(d) act then a read passes", () => {
    spec(
      "d.spec.ts",
      inTest([
        'const rows = page.locator("tr");',
        'await act(pad, "p", "a");',
        "const n = await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });
});

describe("what counts as a press, a wait and a read", () => {
  it("every press kind followed by a plain read fails", () => {
    spec(
      "presses.spec.ts",
      [
        "const a = async () => { await btn.tap(); await rows.allInnerTexts(); };",
        "const b = async () => { await clickAct(pad, 'p', 'a'); await el.getAttribute('x'); };",
        "const c = async () => { await pressOnce(pad); await el.textContent(); };",
        'const d = async () => { ws.send(JSON.stringify({ type: "act", id: 1 })); await el.isVisible(); };',
        "",
      ].join("\n"),
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /read-after-press 4 > 0 allowed/);
  });

  it("a send that is not an act is not a press", () => {
    spec(
      "send.spec.ts",
      inTest(['ws.send(JSON.stringify({ type: "hello" }));', "await el.isVisible();"]),
    );
    assert.deepEqual(check(), []);
  });

  it("a read in another function than the press passes", () => {
    spec(
      "scope.spec.ts",
      [
        "const press = async () => {",
        "  await btn.click();",
        "};",
        "async function look() {",
        "  return rows.count();",
        "}",
        "",
      ].join("\n"),
    );
    assert.deepEqual(check(), []);
  });

  it("a press inside a block still taints the read after the block", () => {
    spec(
      "block.spec.ts",
      inTest([
        "for (const b of buttons) {",
        "  await b.click();",
        "}",
        "const n = await rows.count();",
      ]),
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /read-after-press 1 > 0 allowed \(line 7\)/);
  });

  it("a press in a block that returns or throws does not taint the read after it", () => {
    spec(
      "exit.spec.ts",
      inTest([
        "if (early) {",
        "  await btn.click();",
        "  return;",
        "}",
        "if (bad) {",
        "  await btn.click();",
        '  throw new Error("x");',
        "}",
        "const n = await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("a wait inside a plain block clears the press for the read after the block", () => {
    spec(
      "blockwait.spec.ts",
      inTest([
        "await btn.click();",
        "{",
        '  await untilScreen(pad, "y");',
        "}",
        "const n = await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("each wait helper clears the press", () => {
    const waits = [
      'await untilScreen(pad, "x");',
      "await expect.poll(() => 1).toBe(1);",
      "await expect(async () => {}).toPass();",
      "await page.waitForFunction(() => true);",
      'await actOn(pad, page.locator("b"));',
      'await actByAction(pad, "go");',
      "await pressOpen(pad);",
      "await pressBetween(pad);",
      "await holdsFor(100, () => {});",
      'await tableChanged(board, "x");',
    ];
    spec(
      "waits.spec.ts",
      waits
        .map((wait) => `const f = async () => { await btn.click(); ${wait} await rows.count(); };`)
        .join("\n"),
    );
    assert.deepEqual(check(), []);
  });

  it("presses, sleeps and reads in comments and strings do not count", () => {
    spec(
      "quiet.spec.ts",
      inTest([
        "// await page.waitForTimeout(100);",
        "/* await btn.click(); await rows.count(); */",
        'const s = "await btn.click(); page.waitForTimeout(1)";',
        // A template with a `${}` holding a brace in a string.
        ["const t = `$", "{'{'} await btn.click(); page.waitForTimeout(1)`;"].join(""),
        "const r = /waitForTimeout\\(/;",
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("support/device.ts is exempt and non-ts files are skipped", () => {
    spec("support/device.ts", inTest(["await btn.click();", "await page.waitForTimeout(1);"]));
    spec("notes.json", '{ "x": "page.waitForTimeout(1)" }');
    assert.deepEqual(check(), []);
  });

  it("finds files in subfolders", () => {
    spec("support/walk.ts", inTest(["await page.waitForTimeout(1);"]));
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tests\/support\/walk\.ts: wait 1 > 0 allowed/);
  });
});

describe("#683 item 1: raw act sends count as presses in the calling function", () => {
  it("sendAct and sendActFromTest followed by a plain read fail", () => {
    spec(
      "wrappers.spec.ts",
      [
        "const a = async () => { await sendAct(pad, 'gear', 'pick', {}); await rows.count(); };",
        "const b = async () => { await sendActFromTest(pad, press); await el.textContent(); };",
        "",
      ].join("\n"),
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /read-after-press 2 > 0 allowed \(lines 1, 2\)/);
  });

  it("sendBattlePress followed by a plain read fails", () => {
    spec(
      "battle.spec.ts",
      "const a = async () => { await sendBattlePress(pad, promptId); await rows.count(); };\n",
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /read-after-press 1 > 0 allowed \(line 1\)/);
  });

  it("a wrapper whose raw send sits in a pad.evaluate callback counts in the caller only", () => {
    spec(
      "raw.spec.ts",
      [
        "const sendAct = (pad, promptId, actionId) =>",
        "  pad.evaluate(({ promptId, actionId }) => {",
        "    const socket = window.__btSessionSocket;",
        '    socket.send(JSON.stringify({ v: 2, type: "act", payload: { promptId, actionId } }));',
        "    return socket.bufferedAmount.toString().length;",
        "  }, { promptId, actionId });",
        "async function sendActFromTest(pad, press) {",
        "  return rows.count();",
        "}",
        "test('x', async ({ pad }) => {",
        '  await sendAct(pad, "p", "a");',
        "  const n = await rows.count();",
        "});",
        "",
      ].join("\n"),
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /read-after-press 1 > 0 allowed \(line 12\)/);
  });

  it("a wrapper press followed by act, untilScreen or an expect passes", () => {
    spec(
      "wrapped.spec.ts",
      inTest([
        'await sendAct(pad, "p", "a");',
        'await untilScreen(pad, "x");',
        "const n = await rows.count();",
        'await sendActFromTest(pad, { promptId: "p", actionId: "a" });',
        'await expect(main).toHaveAttribute("data-screen", "y");',
        "const m = await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });
});

describe("#683 item 2: only a wait every path passes through clears a press", () => {
  const flagged = (name, lines, line) => {
    // Each call checks one fixture alone.
    rmSync(join(root, TESTS), { recursive: true, force: true });
    mkdirSync(join(root, TESTS), { recursive: true });
    spec(name, inTest(lines));
    const errors = check();
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0], new RegExp(`read-after-press 1 > 0 allowed \\(line ${line}\\)`));
  };

  it("a wait inside an if block does not clear the press after the block", () => {
    flagged(
      "if.spec.ts",
      [
        "await btn.click();",
        "if (x) {",
        '  await untilScreen(pad, "y");',
        "}",
        "await rows.count();",
      ],
      8,
    );
  });

  it("a wait inside a loop, switch or catch block does not clear the press", () => {
    flagged(
      "loop.spec.ts",
      [
        "await btn.click();",
        "for (const b of bs) {",
        "  await untilScreen(pad, b);",
        "}",
        "await rows.count();",
      ],
      8,
    );
    flagged(
      "while.spec.ts",
      [
        "await btn.click();",
        "while (x()) {",
        "  await untilScreen(pad, 'y');",
        "}",
        "await rows.count();",
      ],
      8,
    );
    flagged(
      "switch.spec.ts",
      [
        "await btn.click();",
        "switch (x) {",
        "  case 1: await untilScreen(pad, 'y'); break;",
        "}",
        "await rows.count();",
      ],
      8,
    );
    flagged(
      "catch.spec.ts",
      [
        "await btn.click();",
        "try {",
        "  await other();",
        "} catch {",
        "  await untilScreen(pad, 'y');",
        "}",
        "await rows.count();",
      ],
      10,
    );
  });

  it("a braced if followed by a braceless else still flushes its pending press", () => {
    flagged(
      "braceless-else-return.spec.ts",
      ["if (x) { await btn.click(); } else return;", "await rows.count();"],
      5,
    );
    flagged(
      "braceless-else-stmt.spec.ts",
      ["if (x) { await btn.click(); } else other();", "await rows.count();"],
      5,
    );
    flagged(
      "braceless-elseif-return.spec.ts",
      ["if (x) { await btn.click(); } else if (y) return;", "await rows.count();"],
      5,
    );
  });

  it("a wait in a braceless if does not clear the press", () => {
    flagged(
      "braceless-wait.spec.ts",
      ["await btn.click();", "if (x) await untilScreen(pad, 'y');", "await rows.count();"],
      6,
    );
    flagged(
      "braceless-else.spec.ts",
      [
        "await btn.click();",
        "if (x) other();",
        "else await untilScreen(pad, 'y');",
        "await rows.count();",
      ],
      7,
    );
  });

  it("a wait in the condition of an if always runs and clears the press", () => {
    spec(
      "cond.spec.ts",
      inTest([
        "await btn.click();",
        "if (await expect.poll(() => 1).toBe(1)) {",
        "  other();",
        "}",
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("a wait in every branch of an if / else if / else clears the press", () => {
    spec(
      "both.spec.ts",
      inTest([
        "await btn.click();",
        "if (x) {",
        "  await untilScreen(pad, 'a');",
        "} else if (y) {",
        "  await untilScreen(pad, 'b');",
        "} else {",
        "  await untilScreen(pad, 'c');",
        "}",
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("a wait in all but one branch, or with no else, does not clear the press", () => {
    flagged(
      "missing-else.spec.ts",
      [
        "await btn.click();",
        "if (x) {",
        "  await untilScreen(pad, 'a');",
        "} else if (y) {",
        "  other();",
        "} else {",
        "  await untilScreen(pad, 'c');",
        "}",
        "await rows.count();",
      ],
      12,
    );
  });

  it("a branch that returns or throws does not count against the others", () => {
    spec(
      "branch-exit.spec.ts",
      inTest([
        "await btn.click();",
        "if (x) {",
        "  return;",
        "} else {",
        "  await untilScreen(pad, 'c');",
        "}",
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("a press in a branch taints the read after the branch even when the other branch waits", () => {
    flagged(
      "branch-press.spec.ts",
      [
        "if (x) {",
        "  await btn.click();",
        "} else {",
        "  await untilScreen(pad, 'c');",
        "}",
        "await rows.count();",
      ],
      9,
    );
  });

  it("a braceless if return does not drop a press made earlier in the block", () => {
    flagged(
      "braceless-return.spec.ts",
      ["if (outer) {", "  await btn.click();", "  if (b) return;", "}", "await rows.count();"],
      8,
    );
    flagged(
      "braceless-throw.spec.ts",
      [
        "for (const b of bs) {",
        "  await b.click();",
        '  if (bad) throw new Error("x");',
        "}",
        "await rows.count();",
      ],
      8,
    );
  });

  it("a plain return after the press still ends the block", () => {
    spec(
      "plain-return.spec.ts",
      inTest([
        "if (outer) {",
        "  await btn.click();",
        "  if (b) other();",
        "  return;",
        "}",
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });
});

describe("#683 item 3: keyboard presses, double clicks and dispatched clicks", () => {
  it("every extra press kind followed by a plain read fails", () => {
    spec(
      "more.spec.ts",
      [
        "const a = async () => { await page.keyboard.press('Enter'); await rows.count(); };",
        "const b = async () => { await btn.press('Enter'); await el.getAttribute('x'); };",
        "const c = async () => { await btn.dblclick(); await el.textContent(); };",
        "const d = async () => { await btn.dispatchEvent('click'); await el.isVisible(); };",
        'const e = async () => { await btn.dispatchEvent("click", { bubbles: true }); await el.count(); };',
        "",
      ].join("\n"),
    );
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /read-after-press 5 > 0 allowed/);
  });

  it("a dispatchEvent of anything but a click is not a press", () => {
    spec(
      "dispatch.spec.ts",
      inTest([
        'window.dispatchEvent(new Event("resize"));',
        "await btn.dispatchEvent('focus');",
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });

  it("each extra press followed by a wait then a read passes", () => {
    spec(
      "more-ok.spec.ts",
      inTest([
        "await page.keyboard.press('Enter');",
        'await untilScreen(pad, "x");',
        "await rows.count();",
        "await btn.dblclick();",
        'await expect(main).toHaveAttribute("data-screen", "y");',
        "await rows.count();",
        "await btn.dispatchEvent('click');",
        'await act(pad, "p", "a");',
        "await rows.count();",
      ]),
    );
    assert.deepEqual(check(), []);
  });
});

describe("EV-10: the allowlist only shrinks", () => {
  const threeSleeps = inTest([
    "await page.waitForTimeout(1);",
    "await page.waitForTimeout(2);",
    "await page.waitForTimeout(3);",
  ]);

  it("an allowance of 2 fails with 3 > 2", () => {
    spec("s.spec.ts", threeSleeps);
    allow({ "s.spec.ts": { wait: 2 } });
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tests\/s\.spec\.ts: wait 3 > 2 allowed \(lines 4, 5, 6\)/);
  });

  it("an allowance of 3 passes", () => {
    spec("s.spec.ts", threeSleeps);
    allow({ "s.spec.ts": { wait: 3 } });
    assert.deepEqual(check(), []);
  });

  it("an allowance of 4 fails and names the line to lower", () => {
    spec("s.spec.ts", threeSleeps);
    allow({ "other.spec.ts": { wait: 0 }, "s.spec.ts": { wait: 4 } });
    spec("other.spec.ts", inTest([]));
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tests\/s\.spec\.ts: wait 3 < 4 allowed/);
    assert.match(errors[0], /scripts\/e2e-waits-allowlist\.json line 6/);
    assert.match(errors[0], /lower it to 3/);
  });

  it("a count that reaches 0 asks for the entry to go", () => {
    spec("s.spec.ts", inTest([]));
    allow({ "s.spec.ts": { wait: 1 } });
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /wait 0 < 1 allowed/);
    assert.match(errors[0], /remove it/);
  });

  it("a file missing from the allowlist is allowed 0", () => {
    spec("new.spec.ts", inTest(["await page.waitForTimeout(1);"]));
    allow({ "s.spec.ts": { wait: 3 } });
    spec("s.spec.ts", threeSleeps);
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /tests\/new\.spec\.ts: wait 1 > 0 allowed/);
  });

  it("an entry for a file that is gone fails", () => {
    allow({ "gone.spec.ts": { wait: 1 } });
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /gone\.spec\.ts.*no such file/);
  });

  it("an unknown rule or a bad count fails", () => {
    spec("s.spec.ts", inTest([]));
    allow({ "s.spec.ts": { sleep: 1, wait: -1 } });
    const errors = check();
    assert.equal(errors.length, 2);
    assert.match(errors.join("\n"), /unknown rule "sleep"/);
    assert.match(errors.join("\n"), /"wait" must be a whole number/);
  });

  it("an allowlist that is not JSON fails", () => {
    writeRel(ALLOWLIST, "{ nope");
    const errors = check();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /scripts\/e2e-waits-allowlist\.json: not valid JSON/);
  });
});
