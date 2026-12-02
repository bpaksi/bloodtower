import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runAfterMerge } from "./after-merge.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);

const comment = (body, over = {}) => ({ body, authorAssociation: "OWNER", ...over });
const closeout = (head = HEAD) =>
  comment(`bt-build: closeout ready: head ${head}, follow-ups #9, cleaned the worktree`);

/** A fake gh over one merged PR and its issues; `writes` collects every changing call. */
const fake = ({ comments = [closeout()], state = "MERGED", issues } = {}) => {
  const list = issues ?? [
    {
      number: 42,
      state: "CLOSED",
      labels: [{ name: "plan:ready" }, { name: "kind:code" }],
      comments: [],
      milestone: { title: "Plan: x" },
    },
  ];
  const writes = [];
  const gh = (args) => {
    const [noun, verb, number] = args;
    if (verb === "view" && noun === "pr") {
      return JSON.stringify({
        state,
        headRefOid: HEAD,
        comments,
        reviews: [],
        closingIssuesReferences: list.map((issue) => ({ number: issue.number })),
      });
    }
    if (verb === "view") return JSON.stringify(list.find((i) => i.number === Number(number)));
    writes.push(args);
    return "";
  };
  return { gh, writes };
};

const prComments = (writes) => writes.filter((w) => w[0] === "pr").map((w) => w.at(-1));

describe("runAfterMerge", () => {
  it("closes out the issue and marks the PR handled when the closeout names the merged head", () => {
    const { gh, writes } = fake();
    runAfterMerge(7, gh);
    assert.deepEqual(writes[0], ["issue", "edit", "42", "--remove-label", "plan:ready"]);
    assert.deepEqual(writes[1], [
      "issue",
      "comment",
      "42",
      "--body",
      `plan-run: done in PR #7, merged head ${HEAD}`,
    ]);
    assert.match(
      prComments(writes)[0],
      /^plan-run: after merge: follow-ups #9, cleaned the worktree/,
    );
    assert.equal(writes.length, 3);
  });

  for (const [name, comments] of [
    ["there is no closeout", []],
    ["the closeout was for an older head", [closeout(OLD)]],
    [
      "a review posted after the closeout",
      [closeout(), comment(`Review B (Claude on Hammer), head ${HEAD}, verdict APPROVE`)],
    ],
    ["only an untrusted comment claims a closeout", [{ ...closeout(), authorAssociation: "NONE" }]],
  ]) {
    it(`leaves the PR unhandled when ${name}`, () => {
      const { gh, writes } = fake({ comments });
      runAfterMerge(7, gh);
      const [body] = prComments(writes);
      assert.match(body, /^merge-record: /);
      assert.doesNotMatch(body, /^plan-run: after merge/);
    });
  }

  it("posts nothing twice on a re-run", () => {
    const { gh, writes } = fake({
      comments: [
        closeout(),
        comment("plan-run: after merge: follow-ups #9", {
          authorAssociation: "NONE",
          author: { login: "github-actions" },
        }),
      ],
      issues: [
        {
          number: 42,
          state: "CLOSED",
          labels: [],
          comments: [comment(`plan-run: done in PR #7, merged head ${HEAD}`)],
          milestone: { title: "Plan: x" },
        },
      ],
    });
    runAfterMerge(7, gh);
    assert.deepEqual(writes, []);
  });

  it("records nothing for a PR that closes no plan issue", () => {
    const { gh, writes } = fake({
      issues: [{ number: 5, state: "CLOSED", labels: [], comments: [], milestone: null }],
    });
    runAfterMerge(7, gh);
    assert.deepEqual(writes, []);
  });

  it("fails on a PR that isn't merged, and writes nothing", () => {
    const { gh, writes } = fake({ state: "OPEN" });
    assert.throws(() => runAfterMerge(7, gh), /not MERGED/);
    assert.deepEqual(writes, []);
  });

  it("lets a gh failure fail the run", () => {
    assert.throws(() => {
      runAfterMerge(7, () => {
        throw new Error("gh: boom");
      });
    }, /boom/);
  });
});
