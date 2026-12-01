import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { checkForBob, forBobSection, run } from "./check-for-bob.mjs";

const TEMPLATE = readFileSync(
  new URL("../.github/pull_request_template.md", import.meta.url),
  "utf8",
);

/** The template's own For Bob section, as a PR body gets it when nobody fills it in. */
const UNFILLED = `## For Bob\n${forBobSection(TEMPLATE)}`;

const FILLED = [
  "## For Bob",
  "Decision asked: merge",
  "Time needed: ~5 min",
  "Already proven by CI (skip these): `node --test scripts/check-for-bob.test.mjs`",
  "Try it: `pnpm wt plan/703-for-bob-section` → `pnpm dev` (port from .wt.json) → http://localhost:4790/, desktop",
  "  1. Open a merge:bob PR without this section → expect merge-policy / for-bob to fail",
  "Look closely at: .github/workflows/merge-policy.yml, because it runs on pull_request_target",
  "Screenshots: none (no UI)",
].join("\n");

const body = (...sections) =>
  ["Closes #703", "", "## Summary", "- a change", ...sections].join("\n\n");

const check = (prBody, labels) => checkForBob({ body: prBody, labels, template: TEMPLATE });

describe("check-for-bob on merge:bob PRs", () => {
  it("fails when the section is missing", () => {
    const result = check(body(), ["merge:bob"]);
    assert.equal(result.ok, false);
    assert.match(result.reasons.join("\n"), /no "## For Bob" section/);
  });

  it("fails when the template's placeholders are left in", () => {
    const result = check(body(UNFILLED), ["merge:bob"]);
    assert.equal(result.ok, false);
    assert.match(result.reasons.join("\n"), /<x>/);
    assert.match(result.reasons.join("\n"), /Screenshots/);
  });

  it("fails when one placeholder is left in an otherwise filled section", () => {
    const partly = FILLED.replace("~5 min", "~<n> min");
    const result = check(body(partly), ["merge:bob"]);
    assert.equal(result.ok, false);
    assert.match(result.reasons.join("\n"), /Time needed.*<n>/);
  });

  it("fails when a field is deleted or left empty", () => {
    const noLook = FILLED.split("\n")
      .filter((line) => !line.startsWith("Look closely at:"))
      .join("\n");
    assert.match(check(body(noLook), ["merge:bob"]).reasons.join("\n"), /Look closely at/);
    const empty = FILLED.replace(/^Time needed:.*$/m, "Time needed:");
    assert.match(check(body(empty), ["merge:bob"]).reasons.join("\n"), /Time needed/);
  });

  it("passes a filled section", () => {
    assert.deepEqual(check(body(FILLED), ["merge:bob"]), {
      ok: true,
      tier: "merge:bob",
      reasons: [],
    });
  });

  it("passes a filled section followed by other sections and CRLF line ends", () => {
    const crlf = body(FILLED, "## Risks\n- none").replaceAll("\n", "\r\n");
    assert.equal(check(crlf, ["merge:bob"]).ok, true);
  });

  it("ignores the template's HTML comments in the body", () => {
    const commented = FILLED.replace(
      "## For Bob",
      "## For Bob\n<!-- Required on merge:bob PRs. -->",
    );
    assert.equal(check(body(commented), ["merge:bob"]).ok, true);
  });

  it("uses the bob rule when merge:bob sits beside another merge:* label", () => {
    assert.equal(check(body(), ["merge:auto", "merge:bob"]).ok, false);
  });
});

describe("check-for-bob on other tiers", () => {
  it("passes a merge:auto PR with no section", () => {
    assert.deepEqual(check(body(), ["merge:auto"]), { ok: true, tier: "merge:auto", reasons: [] });
  });

  it("passes a merge:auto PR that left the template's section unfilled", () => {
    assert.equal(check(body(UNFILLED), ["merge:auto"]).ok, true);
  });

  it("passes a merge:trial PR with no section", () => {
    assert.equal(check(body(), ["merge:trial"]).ok, true);
  });

  it("fails a merge:trial PR that keeps the section but leaves placeholders", () => {
    const result = check(body(UNFILLED), ["merge:trial"]);
    assert.equal(result.ok, false);
    assert.match(result.reasons.join("\n"), /fill it in or delete it/);
  });

  it("fails a PR with no merge:* label, since the classifier has not labelled it", () => {
    const result = check(body(FILLED), ["kind:config"]);
    assert.equal(result.ok, false);
    assert.match(result.reasons.join("\n"), /no merge:\* label/);
  });
});

describe("check-for-bob template", () => {
  it("has a For Bob section that says when it is required", () => {
    const section = forBobSection(TEMPLATE);
    assert.notEqual(section, null);
    assert.match(section, /merge:bob/);
    assert.match(section, /merge:auto/);
  });

  it("throws when the template has no For Bob section", () => {
    assert.throws(
      () => checkForBob({ body: body(FILLED), labels: ["merge:bob"], template: "## Summary\n" }),
      /template has no "## For Bob" section/,
    );
  });
});

describe("check-for-bob run", () => {
  const gh = (view) => (args) => {
    assert.deepEqual(args, ["pr", "view", "7", "--json", "body,labels"]);
    return JSON.stringify(view);
  };
  const quiet = () => {};

  it("returns 0 for a filled merge:bob PR", () => {
    const view = { body: body(FILLED), labels: [{ name: "merge:bob" }] };
    assert.equal(run(["7"], { gh: gh(view), template: TEMPLATE, log: quiet, error: quiet }), 0);
  });

  it("returns 1 and says why for an unfilled merge:bob PR", () => {
    const errors = [];
    const view = { body: body(), labels: [{ name: "merge:bob" }] };
    const code = run(["7"], {
      gh: gh(view),
      template: TEMPLATE,
      log: quiet,
      error: (line) => errors.push(line),
    });
    assert.equal(code, 1);
    assert.match(errors.join("\n"), /#7.*For Bob/);
  });

  it("returns 1 when gh fails", () => {
    const errors = [];
    const failing = () => {
      throw new Error("HTTP 502");
    };
    const code = run(["7"], {
      gh: failing,
      template: TEMPLATE,
      log: quiet,
      error: (line) => errors.push(line),
    });
    assert.equal(code, 1);
    assert.match(errors.join("\n"), /HTTP 502/);
  });

  it("returns 1 for a bad PR number", () => {
    const code = run(["abc"], { gh: quiet, template: TEMPLATE, log: quiet, error: quiet });
    assert.equal(code, 1);
  });

  it("treats a null PR body as empty", () => {
    const view = { body: null, labels: [{ name: "merge:auto" }] };
    assert.equal(run(["7"], { gh: gh(view), template: TEMPLATE, log: quiet, error: quiet }), 0);
  });
});
