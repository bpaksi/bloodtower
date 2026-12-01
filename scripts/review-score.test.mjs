import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  listMerged,
  parseArgs,
  parseFoundBy,
  parseOutcome,
  parseReviewLine,
  parseRoundLog,
  report,
  score,
} from "./review-score.mjs";

const HEAD = "a".repeat(40);
const NEXT = "b".repeat(40);

/** A PR body whose Round log has the given finding rows (`Round | Head | Finding | Found by | Outcome | Tests added`). */
const bodyWith = (...rows) =>
  [
    "Closes #42",
    "",
    "## Follow-ups",
    "None",
    "",
    "## Round log",
    "| Round | Head | Finding | Found by | Outcome | Tests added |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
  ].join("\n");

// The table every PR used before #701 (copied from PR #722's body).
const OLD_BODY = [
  "## Round log",
  "| Round | Head | Findings fixed (reviewer) | Tests added |",
  "| --- | --- | --- | --- |",
  "| 1 | `e6727418b21bb1453dd03b65c164ce12eda967dd` | — | — |",
  "| 2 | `f7a0e6eada4ef22fe28c3e2ea454a4aff36ecab5` | Low review (Gemini Neon on Hammer): (1) the guard runs first | — (skill text) |",
].join("\n");

const comment = (body, authorAssociation = "OWNER") => ({ body, authorAssociation });

const pr = (number, body, comments = [], reviews = []) => ({
  number,
  body,
  comments,
  reviews,
  mergedAt: "2026-11-30T12:00:00Z",
});

describe("parseFoundBy", () => {
  it("reads the short names and the review header names", () => {
    assert.deepEqual(parseFoundBy("A"), ["A"]);
    assert.deepEqual(parseFoundBy("Review B (Gemini Neon on Hammer)"), ["B"]);
    assert.deepEqual(parseFoundBy("Low review"), ["Low"]);
    assert.deepEqual(parseFoundBy("ci"), ["CI"]);
    assert.deepEqual(parseFoundBy("Verifier"), ["verifier"]);
    assert.deepEqual(parseFoundBy("bob"), ["Bob"]);
    assert.deepEqual(parseFoundBy("Grok"), ["A"]);
  });

  it("splits a finding raised by two sources and drops repeats", () => {
    assert.deepEqual(parseFoundBy("A, B"), ["A", "B"]);
    assert.deepEqual(parseFoundBy("Review A + Review B"), ["A", "B"]);
    assert.deepEqual(parseFoundBy("B and CI"), ["B", "CI"]);
    assert.deepEqual(parseFoundBy("A, A"), ["A"]);
  });

  it("keeps an unknown source by name, and is empty for a dash", () => {
    assert.deepEqual(parseFoundBy("Gamewright"), ["Gamewright"]);
    assert.deepEqual(parseFoundBy("—"), []);
    assert.deepEqual(parseFoundBy(""), []);
  });

  it("is empty for N/A in any case or spacing, not a split into N and A", () => {
    assert.deepEqual(parseFoundBy("N/A"), []);
    assert.deepEqual(parseFoundBy("n/a"), []);
    assert.deepEqual(parseFoundBy("N / A"), []);
  });

  it("strips Markdown backticks and brackets around names", () => {
    assert.deepEqual(parseFoundBy("`A`, `B`"), ["A", "B"]);
    assert.deepEqual(parseFoundBy("[A], [B]"), ["A", "B"]);
  });
});

describe("parseOutcome", () => {
  it("reads the three outcomes and their wordings", () => {
    assert.equal(parseOutcome("fixed"), "fixed");
    assert.equal(parseOutcome("Fixed in `b1c2d3e`"), "fixed");
    assert.equal(parseOutcome("dismissed: not a bug"), "dismissed");
    assert.equal(parseOutcome("follow-up #740"), "follow-up");
    assert.equal(parseOutcome("Follow up"), "follow-up");
    assert.equal(parseOutcome("`fixed`"), "fixed");
  });

  it("is open for anything else", () => {
    assert.equal(parseOutcome(""), "open");
    assert.equal(parseOutcome("—"), "open");
    assert.equal(parseOutcome("pending"), "open");
  });
});

describe("parseRoundLog", () => {
  it("reads one finding per row and skips a round with none", () => {
    const log = parseRoundLog(
      bodyWith(
        "| 1 | `aaaaaaa` | — | — | — | — |",
        "| 2 | `bbbbbbb` | Guard ran after writes (SKILL.md:76) | Low | fixed | 2 |",
        "| 2 | `bbbbbbb` | Haiku may miss step 4 | Low | follow-up #741 | — |",
      ),
    );
    assert.equal(log.format, "provenance");
    assert.deepEqual(log.findings, [
      {
        round: "2",
        finding: "Guard ran after writes (SKILL.md:76)",
        foundBy: ["Low"],
        outcome: "fixed",
      },
      { round: "2", finding: "Haiku may miss step 4", foundBy: ["Low"], outcome: "follow-up" },
    ]);
  });

  it("skips a clean-round row whose Found by is N/A", () => {
    const log = parseRoundLog(
      bodyWith("| 1 | `aaaaaaa` | — | N/A | — | — |", "| 2 | `bbbbbbb` | — | n / a | — | — |"),
    );
    assert.deepEqual(log, { format: "provenance", findings: [] });
  });

  it("reads a dismissed finding", () => {
    const log = parseRoundLog(
      bodyWith("| 1 | `aaaaaaa` | Race on reconnect | B | dismissed: not a bug | — |"),
    );
    assert.deepEqual(log.findings, [
      { round: "1", finding: "Race on reconnect", foundBy: ["B"], outcome: "dismissed" },
    ]);
  });

  it("reads a finding found by two reviewers", () => {
    const log = parseRoundLog(
      bodyWith("| 1 | `aaaaaaa` | DEC-928 solo pick missing | A, B | fixed | 1 |"),
    );
    assert.deepEqual(log.findings[0].foundBy, ["A", "B"]);
  });

  it("keeps an escaped pipe inside a finding cell", () => {
    const log = parseRoundLog(
      bodyWith("| 1 | `aaaaaaa` | inventory `\\| final (…) \\|` cell missed | Low | fixed | 1 |"),
    );
    assert.equal(log.findings[0].finding, "inventory `| final (…) |` cell missed");
    assert.deepEqual(log.findings[0].foundBy, ["Low"]);
  });

  it("finds the columns by name, whatever their order", () => {
    const body = [
      "## Round log",
      "| Round | Head | Found by | Outcome | Finding |",
      "| --- | --- | --- | --- | --- |",
      "| 1 | `a` | CI | fixed | e2e shard 2 red |",
    ].join("\n");
    assert.deepEqual(parseRoundLog(body).findings, [
      { round: "1", finding: "e2e shard 2 red", foundBy: ["CI"], outcome: "fixed" },
    ]);
  });

  it("stops at the next heading", () => {
    const body = [
      bodyWith("| 1 | `a` | x | A | fixed | — |"),
      "## Later",
      "| 9 | `z` | y | B | fixed | — |",
    ].join("\n");
    assert.equal(parseRoundLog(body).findings.length, 1);
  });

  it("counts the old table as no provenance, not as an error", () => {
    assert.deepEqual(parseRoundLog(OLD_BODY), { format: "old", findings: [] });
  });

  it("counts a PR with no Round log as no provenance", () => {
    assert.deepEqual(parseRoundLog("Closes #1\n\n## Summary\n- x"), {
      format: "none",
      findings: [],
    });
    assert.deepEqual(parseRoundLog(null), { format: "none", findings: [] });
    assert.deepEqual(parseRoundLog("## Round log\n\nnothing yet"), {
      format: "none",
      findings: [],
    });
  });
});

describe("parseReviewLine", () => {
  it("reads the three review headers", () => {
    assert.deepEqual(
      parseReviewLine(`Review A (Grok Bot), head ${HEAD}, verdict APPROVE\n\nBody`),
      { reviewer: "A", head: HEAD, verdict: "APPROVE" },
    );
    assert.deepEqual(
      parseReviewLine(`Review B (Claude on Hammer), head ${HEAD}, verdict REQUEST_CHANGES`),
      { reviewer: "B", head: HEAD, verdict: "REQUEST_CHANGES" },
    );
    assert.deepEqual(
      parseReviewLine(`Low review (Gemini Neon on Hammer), head ${HEAD}, verdict APPROVE`),
      { reviewer: "Low", head: HEAD, verdict: "APPROVE" },
    );
  });

  it("ignores other comments and a header that isn't the first line", () => {
    assert.equal(parseReviewLine("bt-build: closeout ready: head abc"), null);
    assert.equal(parseReviewLine(`Note\nReview A (Grok Bot), head ${HEAD}, verdict APPROVE`), null);
    assert.equal(parseReviewLine(""), null);
  });

  it("reads a header after leading blank lines", () => {
    assert.deepEqual(parseReviewLine(`\n\nReview A (Grok Bot), head ${HEAD}, verdict APPROVE`), {
      reviewer: "A",
      head: HEAD,
      verdict: "APPROVE",
    });
  });
});

describe("score", () => {
  const prs = [
    pr(
      10,
      bodyWith(
        "| 1 | `a` | DEC-928 solo pick missing | A, B | fixed | 1 |",
        "| 1 | `a` | Unhandled reject in save | B | fixed | 1 |",
        "| 1 | `a` | Race on reconnect | B | dismissed: not a bug | — |",
        "| 2 | `b` | e2e shard red | CI | fixed | — |",
        "| 2 | `b` | Copy tweak | Bob | follow-up #750 | — |",
      ),
      [
        comment(`Review A (Grok Bot), head ${HEAD}, verdict REQUEST_CHANGES`),
        comment(`Review B (Claude on Hammer), head ${HEAD}, verdict REQUEST_CHANGES`),
        comment(`Review A (Grok Bot), head ${NEXT}, verdict APPROVE`),
        comment("bt-build: closeout ready"),
      ],
      [{ ...comment(`Review B (Claude on Hammer), head ${NEXT}, verdict APPROVE`) }],
    ),
    pr(11, OLD_BODY, [
      comment(`Low review (Gemini Neon on Hammer), head ${HEAD}, verdict APPROVE`),
    ]),
    pr(12, "Closes #9\n\nno log"),
  ];

  it("counts per reviewer: raised, fixed, dismissed, follow-up and found by nobody else", () => {
    const { rows } = score(prs);
    const byName = Object.fromEntries(rows.map((row) => [row.reviewer, row]));
    assert.deepEqual(byName.A, {
      reviewer: "A",
      reviews: 2,
      requestChanges: 1,
      raised: 1,
      fixed: 1,
      dismissed: 0,
      followUp: 0,
      only: 0,
    });
    assert.deepEqual(byName.B, {
      reviewer: "B",
      reviews: 2,
      requestChanges: 1,
      raised: 3,
      fixed: 2,
      dismissed: 1,
      followUp: 0,
      only: 2,
    });
    assert.equal(byName.Low.reviews, 1);
    assert.equal(byName.Low.raised, 0);
    assert.equal(byName.CI.only, 1);
    assert.equal(byName.Bob.followUp, 1);
    assert.equal(byName.verifier.raised, 0);
  });

  it("sorts the PRs by provenance", () => {
    const { withLog, old, none } = score(prs);
    assert.deepEqual(withLog, [10]);
    assert.deepEqual(old, [11]);
    assert.deepEqual(none, [12]);
  });

  it("counts a repeated review of one head once, and ignores outsiders", () => {
    const { rows } = score([
      pr(20, "", [
        comment(`Review A (Grok Bot), head ${HEAD}, verdict REQUEST_CHANGES`),
        comment(`Review A (Grok Bot), head ${HEAD}, verdict REQUEST_CHANGES`),
        comment(`Review B (Someone), head ${HEAD}, verdict REQUEST_CHANGES`, "NONE"),
      ]),
    ]);
    const byName = Object.fromEntries(rows.map((row) => [row.reviewer, row]));
    assert.equal(byName.A.reviews, 1);
    assert.equal(byName.A.requestChanges, 1);
    assert.equal(byName.B.reviews, 0);
  });

  it("takes the newest verdict by time across comments and reviews", () => {
    const at = (entry, key, time) => ({ ...entry, [key]: time });
    const changes = `Review B (Claude on Hammer), head ${HEAD}, verdict REQUEST_CHANGES`;
    const approve = `Review B (Claude on Hammer), head ${HEAD}, verdict APPROVE`;
    // An older REQUEST_CHANGES review, then a newer APPROVE comment: APPROVE wins.
    const newerComment = score([
      pr(
        21,
        "",
        [at(comment(approve), "createdAt", "2026-11-30T10:05:00Z")],
        [at(comment(changes), "submittedAt", "2026-11-30T10:00:00Z")],
      ),
    ]).rows.find((row) => row.reviewer === "B");
    assert.equal(newerComment.reviews, 1);
    assert.equal(newerComment.requestChanges, 0);
    // An older APPROVE comment, then a newer REQUEST_CHANGES review: REQUEST_CHANGES wins.
    const newerReview = score([
      pr(
        22,
        "",
        [at(comment(approve), "createdAt", "2026-11-30T10:00:00Z")],
        [at(comment(changes), "submittedAt", "2026-11-30T10:05:00Z")],
      ),
    ]).rows.find((row) => row.reviewer === "B");
    assert.equal(newerReview.reviews, 1);
    assert.equal(newerReview.requestChanges, 1);
    // Two comments posted out of list order: the later time wins.
    const outOfOrder = score([
      pr(23, "", [
        at(comment(approve), "createdAt", "2026-11-30T10:05:00Z"),
        at(comment(changes), "createdAt", "2026-11-30T10:00:00Z"),
      ]),
    ]).rows.find((row) => row.reviewer === "B");
    assert.equal(outOfOrder.requestChanges, 0);
  });

  it("adds a row for a source outside the known six", () => {
    const { rows } = score([pr(30, bodyWith("| 1 | `a` | Lore clash | Loremaster | fixed | — |"))]);
    assert.equal(rows.at(-1).reviewer, "Loremaster");
    assert.equal(rows.at(-1).only, 1);
  });
});

describe("report", () => {
  it("prints the counts line and one table row per reviewer", () => {
    const lines = report(
      score([pr(10, bodyWith("| 1 | `a` | x | A, B | fixed | — |")), pr(11, OLD_BODY), pr(12, "")]),
    );
    assert.match(lines[0], /^Merged PRs read: 3\. With a provenance Round log: 1 \(#10\)\./);
    assert.match(lines[0], /No provenance: 2 \(old table #11; no Round log #12\)\./);
    assert.ok(
      lines.includes(
        "| Reviewer | Reviews | Request changes | Blockers raised | Fixed | Dismissed | Follow-up | Found by nobody else |",
      ),
    );
    assert.ok(lines.includes("| A | 0 | 0 | 1 | 1 | 0 | 0 | 0 |"));
    assert.ok(lines.includes("| CI | — | — | 0 | 0 | 0 | 0 | 0 |"));
  });
});

describe("parseArgs", () => {
  it("defaults to the last 20 merged PRs", () => {
    assert.deepEqual(parseArgs([]), { limit: 20, since: null });
  });

  it("reads --limit and --since", () => {
    assert.deepEqual(parseArgs(["--limit", "5", "--since", "2026-11-24"]), {
      limit: 5,
      since: "2026-11-24",
    });
  });

  it("rejects a bad value or an unknown flag", () => {
    assert.throws(() => parseArgs(["--limit", "0"]), /--limit/);
    assert.throws(() => parseArgs(["--limit"]), /--limit/);
    assert.throws(() => parseArgs(["--since", "last week"]), /--since/);
    assert.throws(() => parseArgs(["--repo", "x"]), /unknown/);
  });
});

describe("listMerged", () => {
  it("reads merged PRs with one gh pr list call, never gh api", () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args);
      return JSON.stringify([pr(10, "")]);
    };
    const prs = listMerged({ limit: 20, since: null }, gh);
    assert.equal(prs.length, 1);
    assert.deepEqual(calls, [
      [
        "pr",
        "list",
        "--state",
        "merged",
        "--limit",
        "20",
        "--json",
        "number,mergedAt,body,comments,reviews",
      ],
    ]);
  });

  it("adds a merged-since search for --since", () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args);
      return "[]";
    };
    listMerged({ limit: 50, since: "2026-11-24" }, gh);
    assert.deepEqual(calls[0].slice(-2), ["--search", "merged:>=2026-11-24"]);
    assert.ok(calls.every((args) => args[0] !== "api"));
  });

  it("lets a gh failure throw, so the command fails", () => {
    const gh = () => {
      throw new Error("HTTP 401");
    };
    assert.throws(() => listMerged({ limit: 20, since: null }, gh), /HTTP 401/);
  });
});
