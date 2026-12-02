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

  it("ignores angle brackets inside inline code and fenced blocks (#780)", () => {
    const coded = FILLED.replace(
      "Look closely at: .github/workflows/merge-policy.yml,",
      "Look closely at: `gh pr merge <n> --disable-auto` and ``a <x> b``, then <x> in ``` `<branch>` ```,",
    )
      .replace("Time needed: ~5 min", "Time needed: ~5 min, see `~<n> min`")
      .replace("  1. Open", "```sh\ngh pr merge <n> --squash\npnpm wt <branch>\n```\n  1. Open");
    const result = check(body(coded), ["merge:bob"]);
    assert.equal(result.ok, false);
    // Only the bare <x> outside code is left; every placeholder in code is ignored.
    assert.deepEqual(result.reasons.slice(1), ['"Look closely at" still holds placeholder <x>']);
    const clean = coded.replace("then <x> in", "then in");
    assert.deepEqual(check(body(clean), ["merge:bob"]).reasons, []);
  });

  it("still fails the template's placeholders outside code and its own code span left unchanged", () => {
    const bare = FILLED.replace("~5 min", "~<n> min");
    assert.match(check(body(bare), ["merge:bob"]).reasons.join("\n"), /Time needed.*<n>/);
    const templateSpan = FILLED.replace("`pnpm wt plan/703-for-bob-section`", "`pnpm wt <branch>`");
    assert.match(check(body(templateSpan), ["merge:bob"]).reasons.join("\n"), /Try it.*<branch>/);
    const unfilled = check(body(UNFILLED), ["merge:bob"]).reasons.join("\n");
    for (const token of ["<x>", "<n>", "<branch>", "<URL>", "<step>"]) {
      assert.ok(unfilled.includes(token), token);
    }
  });

  it("fails the template's code span however it is quoted (#807)", () => {
    const spans = [
      "``pnpm wt <branch>``",
      "`pnpm wt <branch> `",
      "`` `pnpm wt <branch>` ``",
      "```pnpm  wt <branch>```",
    ];
    for (const span of spans) {
      const quoted = FILLED.replace("`pnpm wt plan/703-for-bob-section`", span);
      const reasons = check(body(quoted), ["merge:bob"]).reasons;
      assert.deepEqual(reasons.slice(1), ['"Try it" still holds placeholder <branch>'], span);
    }
  });

  it("reads a line starting with a three-backtick code span as a span, not a fence (#807)", () => {
    const withLine = (line) =>
      check(body(FILLED.replace("  1. Open", `${line}\n  1. Open`)), ["merge:bob"]);
    assert.deepEqual(withLine("``` `<n>` ``` is the PR number").reasons, []);
    assert.match(withLine("``` `<n>` ``` then <x>").reasons.join("\n"), /placeholder <x>/);
    // Inside a fence, such a line doesn't close it.
    assert.deepEqual(withLine("```sh\n``` `a` ```\necho <n>\n```").reasons, []);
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

  it("keeps going past a # line inside a fenced code block", () => {
    for (const fence of ["```", "~~~"]) {
      const fenced = FILLED.replace(
        "  1. Open",
        `${fence}sh\n# start the dev server\n## not a heading\npnpm dev\n${fence}\n  1. Open`,
      );
      assert.deepEqual(check(body(fenced), ["merge:bob"]).reasons, [], fence);
    }
  });

  it("ignores a For Bob heading inside a fenced code block elsewhere", () => {
    const fence = (text) => `\`\`\`md\n${text}\n\`\`\``;
    assert.deepEqual(check(body(fence(UNFILLED), FILLED), ["merge:bob"]).reasons, []);
    const result = check(body(fence(FILLED)), ["merge:bob"]);
    assert.equal(result.ok, false);
    assert.match(result.reasons.join("\n"), /no "## For Bob" section/);
  });

  it("ignores a For Bob heading inside an HTML comment", () => {
    const commented = `<!--\n${UNFILLED}\n-->`;
    assert.equal(check(body(commented), ["merge:trial"]).ok, true);
    assert.equal(check(body(commented), ["merge:bob"]).ok, false);
  });

  it("reads a field filled on the lines after its label", () => {
    const below = FILLED.replace(
      "Look closely at: .github/workflows/merge-policy.yml, because it runs on pull_request_target",
      "Look closely at:\n- `.github/workflows/merge-policy.yml`: runs on pull_request_target",
    ).replace(
      "Screenshots: none (no UI)",
      "Screenshots:\n![actual](https://example.com/a.png) ![mockup](https://example.com/m.png)",
    );
    assert.deepEqual(check(body(below), ["merge:bob"]).reasons, []);
  });

  it("still fails a field whose following lines are blank", () => {
    const blank = FILLED.replace("Screenshots: none (no UI)", "Screenshots:\n\n   \n");
    assert.match(check(body(blank), ["merge:bob"]).reasons.join("\n"), /"Screenshots:" is empty/);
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

  it("throws when the template's For Bob section has no fields", () => {
    assert.throws(
      () =>
        checkForBob({
          body: body(FILLED),
          labels: ["merge:bob"],
          template: "## For Bob\n<!-- emptied -->\n",
        }),
      /no fields/,
    );
  });

  it("throws when the template has no For Bob section", () => {
    assert.throws(
      () => checkForBob({ body: body(FILLED), labels: ["merge:bob"], template: "## Summary\n" }),
      /template has no "## For Bob" section/,
    );
  });
});

describe("check-for-bob run", () => {
  const SCRIPT = { path: "scripts/tool.mjs", additions: 1, deletions: 0, changeType: "MODIFIED" };
  const CARD = {
    path: "research/game-design/cards/DEC-099.md",
    additions: 1,
    deletions: 0,
    changeType: "MODIFIED",
  };
  /** A `gh` that answers the calls the classifier and this check make, for one PR #7. */
  const gh =
    ({ body: prBody, files, labels = [], kind = "kind:config" }) =>
    (args) => {
      const [noun, verb] = args;
      if (noun === "pr" && verb === "view") {
        return JSON.stringify({
          number: 7,
          headRefOid: "a".repeat(40),
          body: prBody,
          labels: labels.map((name) => ({ name })),
          files,
          changedFiles: files.length,
          comments: [],
          reviews: [],
          closingIssuesReferences: [],
        });
      }
      if (noun === "pr" && verb === "diff") return "";
      if (noun === "issue" && verb === "view") {
        return JSON.stringify({
          number: 703,
          title: "For Bob",
          body: "Touches: scripts/**",
          labels: [{ name: kind }],
        });
      }
      throw new Error(`unexpected gh ${args.join(" ")}`);
    };
  const quiet = () => {};

  it("returns 0 for a filled merge:bob PR", () => {
    const view = { body: body(FILLED), files: [SCRIPT] };
    assert.equal(run(["7"], { gh: gh(view), template: TEMPLATE, log: quiet, error: quiet }), 0);
  });

  it("judges the tier the classifier computes, not a stale merge:* label", () => {
    const stale = { body: body(), files: [SCRIPT], labels: ["merge:auto"] };
    assert.equal(run(["7"], { gh: gh(stale), template: TEMPLATE, log: quiet, error: quiet }), 1);
    const auto = { body: body(), files: [CARD], labels: ["merge:bob"], kind: "kind:design" };
    assert.equal(run(["7"], { gh: gh(auto), template: TEMPLATE, log: quiet, error: quiet }), 0);
  });

  it("returns 1 and says why for an unfilled merge:bob PR", () => {
    const errors = [];
    const view = { body: body(), files: [SCRIPT] };
    const code = run(["7"], {
      gh: gh(view),
      template: TEMPLATE,
      log: quiet,
      error: (line) => errors.push(line),
    });
    assert.equal(code, 1);
    assert.match(errors.join("\n"), /#7.*For Bob/);
  });

  // Issue #747: a tier change caused only by a comment (a review moving the PR to trial)
  // doesn't re-run this check, so its result says what does.
  it("says the check follows the next push or body edit, not a comment", () => {
    const cases = [
      { body: body(FILLED), files: [SCRIPT] },
      { body: body(), files: [SCRIPT] },
    ];
    for (const view of cases) {
      const lines = [];
      const keep = (line) => lines.push(line);
      run(["7"], { gh: gh(view), template: TEMPLATE, log: keep, error: keep });
      assert.match(lines.join("\n"), /next push or PR body edit/);
      assert.match(lines.join("\n"), /comment/);
    }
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

  // Issue #794: reasons quote body lines, so a lone `\r`, a newline or `::` in the body must not
  // reach the log as a workflow command.
  it("prints body text from reasons and errors log-safe", () => {
    const hostile = [
      "## For Bob",
      "Decision asked: merge",
      "Time needed: ~5 min",
      "Already proven by CI (skip these): unit tests",
      "Try it: run it",
      "  1. step\r::add-mask::secret <n>",
      "  2. step\n::error::b <n>",
      "Look closely at: the script",
      "  a\u2028::error::b <n>",
      "Screenshots: none",
      "x:::warning:: <n>",
    ].join("\n");
    const errors = [];
    const code = run(["7"], {
      gh: gh({ body: body(hostile), files: [SCRIPT] }),
      template: TEMPLATE,
      log: quiet,
      error: (line) => errors.push(line),
    });
    assert.equal(code, 1);
    assert.ok(errors.length > 2, errors.join("\n"));
    for (const line of errors) {
      assert.equal(line.split(/[\r\n\u0085\u2028\u2029]/).length, 1, JSON.stringify(line));
      assert.ok(!line.includes("::"), line);
    }
    assert.match(errors.join("\n"), /\\u000d:\\:add-mask/);

    const thrown = [];
    const failing = () => {
      throw new Error("HTTP 502\r::error::x\n::add-mask::y");
    };
    assert.equal(
      run(["7"], { gh: failing, template: TEMPLATE, log: quiet, error: (l) => thrown.push(l) }),
      1,
    );
    assert.equal(thrown.length, 1);
    assert.equal(thrown[0].split(/[\r\n]/).length, 1, thrown[0]);
    assert.ok(!thrown[0].includes("::"), thrown[0]);
  });

  it("returns 1 for a bad PR number", () => {
    const code = run(["abc"], { gh: quiet, template: TEMPLATE, log: quiet, error: quiet });
    assert.equal(code, 1);
  });

  it("treats a null PR body as empty", () => {
    const view = { body: null, files: [CARD] };
    assert.equal(run(["7"], { gh: gh(view), template: TEMPLATE, log: quiet, error: quiet }), 0);
  });
});
