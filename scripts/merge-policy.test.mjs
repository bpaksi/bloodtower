import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyLabels, classify, dryRun, loadPr, parseTouches } from "./merge-policy.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);

const file = (path, additions = 1, deletions = 0, changeType = "MODIFIED") => ({
  path,
  additions,
  deletions,
  changeType,
});

const review = (kind, verdict, head = HEAD, authorAssociation = "OWNER") => ({
  body: `${kind} (Claude on Hammer), head ${head}, verdict ${verdict}\n\nBlocking: none`,
  authorAssociation,
});

const BOTH_APPROVE = [
  { body: `Review A (Grok Bot), head ${HEAD}, verdict APPROVE`, authorAssociation: "OWNER" },
  review("Review B", "APPROVE"),
];

const CODE_ISSUE = {
  number: 42,
  title: "Battle reward screen",
  labels: ["kind:code"],
  touches: ["apps/bloodtower/src/web/**", "apps/bloodtower/src/engine/battle.ts"],
};

/** A PR with no diff text unless one is given: added lines are only read from `diff`. */
const pr = (over = {}) => ({
  number: 1,
  headSha: HEAD,
  labels: [],
  files: [],
  diff: "",
  comments: [],
  issue: null,
  ...over,
});

const tier = (over) => classify(pr(over)).tier;

/** A unified diff that adds `lines` to `path`. */
const adds = (path, ...lines) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,1 +1,2 @@",
    ...lines.map((line) => `+${line}`),
  ].join("\n");

describe("merge-policy auto tier", () => {
  it("is auto for game-design cards only", () => {
    assert.equal(tier({ files: [file("research/game-design/cards/DEC-099.md")] }), "auto");
  });

  it("is auto for briefs, plans and the asset inventory", () => {
    assert.equal(
      tier({
        files: [
          file("apps/bloodtower/plans/briefs/C4/02-battle/plan.md"),
          file("apps/bloodtower/plans/catchup/design-freeze.md"),
          file("docs/assets/inventory.md"),
        ],
      }),
      "auto",
    );
  });

  it("is auto for accepted pack text", () => {
    assert.equal(tier({ files: [file("packs/test/pack.yaml")] }), "auto");
  });

  it("is bob for a process doc", () => {
    const result = classify(pr({ files: [file("docs/sdlc.md")] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /docs\/sdlc\.md/);
  });

  it("is auto for tests only", () => {
    assert.equal(
      tier({
        files: [
          file("apps/bloodtower/src/e2e/tests/c3-day.spec.ts", 4, 37),
          file("apps/bloodtower/src/e2e/tests/support/device.ts", 82),
          file("apps/bloodtower/src/engine/battle.test.ts", 10, 2),
        ],
        diff: adds("apps/bloodtower/src/engine/battle.test.ts", 'it("pays gold", () => {});'),
      }),
      "auto",
    );
  });

  it("is bob for a tests-only PR that deletes a test file", () => {
    const result = classify(
      pr({ files: [file("apps/bloodtower/src/engine/battle.test.ts", 0, 40, "DELETED")] }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /deletes a test/);
  });

  for (const marker of ["it.skip(", "test.skip(", "describe.skip(", "it.fails(", "test.only("]) {
    it(`is bob for a tests-only PR that adds ${marker}`, () => {
      const path = "apps/bloodtower/src/engine/battle.test.ts";
      assert.equal(
        tier({ files: [file(path)], diff: adds(path, `  ${marker}"pays gold", () => {});`) }),
        "bob",
      );
    });
  }

  it("is bob for a tests-only PR whose diff could not be read", () => {
    const result = classify(
      pr({ files: [file("apps/bloodtower/src/engine/battle.test.ts")], diff: null }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /diff/);
  });

  it("is auto for draft art with an approving Low review on the head", () => {
    assert.equal(
      tier({
        files: [file("packs/test/assets/still.quest-keep.webp"), file("packs/test/pack.yaml")],
        diff: adds("packs/test/pack.yaml", "    status: draft"),
        comments: [review("Low review", "APPROVE")],
      }),
      "auto",
    );
  });

  it("is bob for draft art without an approving Low review on the head", () => {
    const art = [file("packs/test/assets/still.quest-keep.webp")];
    assert.equal(tier({ files: art }), "bob");
    assert.equal(tier({ files: art, comments: [review("Low review", "APPROVE", OLD)] }), "bob");
    assert.equal(tier({ files: art, comments: [review("Low review", "REQUEST_CHANGES")] }), "bob");
  });

  it("ignores a review line from someone outside the repo", () => {
    assert.equal(
      tier({
        files: [file("packs/test/assets/still.quest-keep.webp")],
        comments: [review("Low review", "APPROVE", HEAD, "NONE")],
      }),
      "bob",
    );
  });

  it("uses the latest review of each kind on the head", () => {
    const art = [file("packs/test/assets/still.quest-keep.webp")];
    const approveThenBlock = [
      review("Low review", "APPROVE"),
      review("Low review", "REQUEST_CHANGES"),
    ];
    assert.equal(tier({ files: art, comments: approveThenBlock }), "bob");
    assert.equal(tier({ files: art, comments: [...approveThenBlock].reverse() }), "auto");
  });

  it("is bob for final art", () => {
    const result = classify(
      pr({
        files: [file("packs/test/assets/still.quest-keep.webp"), file("packs/test/pack.yaml")],
        diff: adds("packs/test/pack.yaml", "    status: final"),
        comments: [review("Low review", "APPROVE")],
      }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /final art/);
  });

  it("is bob when the inventory marks a row final", () => {
    assert.equal(
      tier({
        files: [file("docs/assets/inventory.md")],
        diff: adds("docs/assets/inventory.md", "| still.keep | still | C3-14 | final | none |"),
      }),
      "bob",
    );
  });
});

describe("merge-policy trial tier", () => {
  const codePr = (over = {}) =>
    pr({
      files: [file("apps/bloodtower/src/web/app/battle.tsx", 120, 30)],
      issue: CODE_ISSUE,
      comments: BOTH_APPROVE,
      ...over,
    });

  it("is trial for small kind:code inside Touches with both reviews approving the head", () => {
    assert.deepEqual(classify(codePr()), {
      tier: "trial",
      label: "merge:trial",
      reasons: ["kind:code, 150 changed lines, inside Touches, Review A and B approve the head"],
    });
  });

  it("allows tests and docs next to the code", () => {
    assert.equal(
      classify(
        codePr({
          files: [
            file("apps/bloodtower/src/web/app/battle.tsx", 100),
            file("apps/bloodtower/src/web/app/battle.test.tsx", 50),
          ],
        }),
      ).tier,
      "trial",
    );
  });

  it("caps the size at 300 changed lines", () => {
    const at = codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", 200, 100)] });
    const over = codePr({ files: [file("apps/bloodtower/src/web/app/battle.tsx", 200, 101)] });
    assert.equal(classify(at).tier, "trial");
    const result = classify(over);
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /301 changed lines/);
  });

  it("is bob for a file outside the issue's Touches", () => {
    const result = classify(codePr({ files: [file("apps/bloodtower/src/engine/session.ts")] }));
    assert.equal(result.tier, "bob");
    assert.match(
      result.reasons.join("\n"),
      /outside Touches: apps\/bloodtower\/src\/engine\/session\.ts/,
    );
  });

  it("is bob with no linked issue", () => {
    assert.equal(classify(codePr({ issue: null })).tier, "bob");
  });

  it("is bob when the issue is not kind:code", () => {
    assert.equal(
      classify(codePr({ issue: { ...CODE_ISSUE, labels: ["kind:config"] } })).tier,
      "bob",
    );
  });

  it("is bob for a gate step", () => {
    assert.equal(
      classify(codePr({ issue: { ...CODE_ISSUE, title: "Gate G1: Bob signs off the battle" } }))
        .tier,
      "bob",
    );
  });

  it("is bob without both approvals on the head", () => {
    assert.equal(classify(codePr({ comments: [BOTH_APPROVE[0]] })).tier, "bob");
    assert.equal(classify(codePr({ comments: [BOTH_APPROVE[1]] })).tier, "bob");
    assert.equal(
      classify(codePr({ comments: [BOTH_APPROVE[0], review("Review B", "APPROVE", OLD)] })).tier,
      "bob",
    );
  });

  for (const path of [
    "apps/bloodtower/src/server/tower/host.ts",
    "apps/bloodtower/src/protocols/v2/views.ts",
    "apps/bloodtower/src/server/db/schema.ts",
    "apps/bloodtower/src/server/db/migrations.ts",
    "apps/bloodtower/src/web/package.json",
  ]) {
    it(`is bob for a sensitive file: ${path}`, () => {
      const issue = { ...CODE_ISSUE, touches: ["apps/bloodtower/src/**"] };
      assert.equal(classify(codePr({ issue, files: [file(path)] })).tier, "bob");
    });
  }
});

describe("merge-policy bob tier", () => {
  it("sends an unknown path to bob", () => {
    const result = classify(pr({ files: [file("somewhere/new.txt")] }));
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /somewhere\/new\.txt/);
  });

  it("makes a mixed PR bob when one path is bob", () => {
    assert.equal(
      tier({
        files: [
          file("research/game-design/cards/DEC-001.md"),
          file("scripts/e2e-waits-allowlist.json"),
        ],
      }),
      "bob",
    );
  });

  for (const path of [
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    ".claude/skills/plan-run/SKILL.md",
    ".agents/hooks.json",
    ".github/workflows/check.yml",
    "scripts/wt.mjs",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/pinned-versions.json",
  ]) {
    it(`always sends ${path} to bob`, () => {
      assert.equal(tier({ files: [file(path)] }), "bob");
    });
  }

  for (const path of [
    "scripts/merge-policy.mjs",
    "scripts/merge-policy.test.mjs",
    ".github/workflows/merge-policy.yml",
  ]) {
    it(`sends a PR touching the policy (${path}) to bob`, () => {
      const result = classify(pr({ files: [file(path)] }));
      assert.equal(result.tier, "bob");
      assert.match(result.reasons.join("\n"), /merge policy/);
    });
  }

  for (const label of ["needs-owner", "plan:hitl"]) {
    it(`always sends a PR or issue labelled ${label} to bob`, () => {
      const files = [file("research/game-design/cards/DEC-001.md")];
      assert.equal(tier({ files, labels: [label] }), "bob");
      assert.equal(
        tier({ files, issue: { ...CODE_ISSUE, labels: ["kind:design", label] } }),
        "bob",
      );
    });
  }

  it("is bob for a PR with no files", () => {
    assert.equal(tier({ files: [] }), "bob");
  });

  it("is bob when the file list is shorter than the PR's changed-file count", () => {
    const result = classify(
      pr({ files: [file("research/game-design/cards/DEC-001.md")], changedFiles: 101 }),
    );
    assert.equal(result.tier, "bob");
    assert.match(result.reasons.join("\n"), /1 of 101 files/);
  });
});

describe("parseTouches", () => {
  it("reads the comma-separated Touches line and drops notes and backticks", () => {
    assert.deepEqual(
      parseTouches(
        "Depends on: none\nTouches: `scripts/merge-policy.mjs`, scripts/merge-policy.test.mjs (new), .github/workflows/**\n",
      ),
      ["scripts/merge-policy.mjs", "scripts/merge-policy.test.mjs", ".github/workflows/**"],
    );
  });

  it("is null with no Touches line", () => {
    assert.equal(parseTouches("Depends on: none"), null);
  });
});

/** A fake `gh` that answers from a table and records every call. */
const fakeGh = (answers) => {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const key = args.slice(0, 3).join(" ");
    if (!(key in answers)) throw new Error(`unexpected gh ${args.join(" ")}`);
    const answer = answers[key];
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
  return { gh, calls };
};

const viewOf = (number, over = {}) => ({
  number,
  headRefOid: HEAD,
  body: "Closes #42",
  labels: [],
  files: [file("apps/bloodtower/src/web/app/battle.tsx", 10)],
  comments: BOTH_APPROVE,
  reviews: [],
  closingIssuesReferences: [{ number: 42 }],
  ...over,
});

const issueOf = {
  number: 42,
  title: CODE_ISSUE.title,
  body: "Depends on: none\nTouches: apps/bloodtower/src/web/**\n",
  labels: [{ name: "kind:code" }],
};

describe("loadPr and dryRun", () => {
  it("reads a PR with gh pr view, gh issue view and gh pr diff, never gh api", () => {
    const { gh, calls } = fakeGh({
      "pr view 7": viewOf(7),
      "issue view 42": issueOf,
      "pr diff 7": "",
    });
    const loaded = loadPr(7, gh);
    assert.equal(loaded.issue.number, 42);
    assert.deepEqual(loaded.issue.touches, ["apps/bloodtower/src/web/**"]);
    assert.deepEqual(loaded.issue.labels, ["kind:code"]);
    assert.equal(classify(loaded).tier, "trial");
    assert.ok(calls.every((args) => args[0] !== "api"));
  });

  it("finds the issue from Closes #n when GitHub lists no closing reference", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7, { closingIssuesReferences: [] }),
      "issue view 42": issueOf,
      "pr diff 7": "",
    });
    assert.equal(loadPr(7, gh).issue.number, 42);
  });

  it("counts review lines posted as PR reviews too", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7, {
        comments: [BOTH_APPROVE[0]],
        reviews: [{ ...BOTH_APPROVE[1], submittedAt: "2026-11-30T00:00:00Z" }],
      }),
      "issue view 42": issueOf,
      "pr diff 7": "",
    });
    assert.equal(classify(loadPr(7, gh)).tier, "trial");
  });

  it("keeps the diff null when gh pr diff fails, so tests-only goes to bob", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7, {
        files: [file("apps/bloodtower/src/engine/battle.test.ts")],
        closingIssuesReferences: [],
        body: "",
      }),
      "pr diff 7": new Error("HTTP 406: diff too large"),
    });
    const loaded = loadPr(7, gh);
    assert.equal(loaded.diff, null);
    assert.equal(classify(loaded).tier, "bob");
  });

  it("prints one table row per PR", () => {
    const { gh } = fakeGh({
      "pr view 7": viewOf(7),
      "issue view 42": issueOf,
      "pr diff 7": "",
      "pr view 8": viewOf(8, {
        files: [file("docs/sdlc.md")],
        closingIssuesReferences: [],
        body: "",
      }),
      "pr diff 8": "",
    });
    const lines = dryRun([7, 8], gh);
    assert.equal(lines[0], "| PR | Tier | Why |");
    assert.match(lines[2], /^\| #7 \| merge:trial \| kind:code/);
    assert.match(lines[3], /^\| #8 \| merge:bob \| .*docs\/sdlc\.md/);
  });
});

describe("applyLabels", () => {
  it("creates missing merge labels, adds the tier and removes the other merge labels only", () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args.join(" "));
      if (args[0] === "label" && args[1] === "list") {
        return JSON.stringify([{ name: "merge:bob" }, { name: "kind:code" }]);
      }
      return "";
    };
    applyLabels(7, "merge:trial", ["merge:bob", "kind:code"], gh);
    assert.deepEqual(calls, [
      "label list --search merge: --json name --limit 100",
      "label create merge:auto --color 0e8a16 --description Merge policy tier: auto (scripts/merge-policy.mjs)",
      "label create merge:trial --color fbca04 --description Merge policy tier: trial (scripts/merge-policy.mjs)",
      "pr edit 7 --add-label merge:trial --remove-label merge:bob",
    ]);
  });

  it("does nothing when the PR already has exactly its tier", () => {
    const calls = [];
    const gh = (args) => {
      calls.push(args.join(" "));
      return JSON.stringify([
        { name: "merge:auto" },
        { name: "merge:trial" },
        { name: "merge:bob" },
      ]);
    };
    applyLabels(7, "merge:bob", ["merge:bob"], gh);
    assert.deepEqual(calls, ["label list --search merge: --json name --limit 100"]);
  });
});
