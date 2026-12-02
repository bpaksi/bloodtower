// Writes the after-merge record of a merged plan PR (Milestone 2 retrospective), run by the
// `after-merge` job in .github/workflows/merge-policy.yml from main's copy.
//
// For each issue the PR closes in a `Plan:` milestone it removes the `plan:*` labels and comments
// `plan-run: done in PR #<pr>, merged head <sha>`. On the PR it comments one of:
//   plan-run: after merge: …  only when the last `bt-build: closeout ready` comment names the
//                             merged head and no review posted after it, so nothing is left for a
//                             coordinator. "Reconcile first" reads this line as "handled".
//   merge-record: …           otherwise: a coordinator still has to run "After a merge".
// It files no issues and cleans no machine: the closeout did both at plan:ready.
//
// Usage: node scripts/after-merge.mjs <pr>
// Any gh failure throws, so the job fails (decision 0003). A re-run posts nothing twice.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { logSafe, REVIEW_LINE, TRUSTED, timeline } from "./merge-policy.mjs";

const CLOSEOUT = "bt-build: closeout ready:";
const CLOSEOUT_LINE =
  /^bt-build: closeout ready: head ([0-9a-f]{40}), follow-ups (.+?), cleaned (.+)$/;
const HANDLED = "plan-run: after merge";
const RECORD = "merge-record:";

const firstLine = (body) => (body ?? "").trim().split("\n")[0].trim();

/** Comments by someone with write access, or by this workflow's own token. */
const ours = (comment) =>
  TRUSTED.has(comment.authorAssociation) || comment.author?.login === "github-actions";

const startsAny = (comments, prefix) =>
  (comments ?? []).some((c) => ours(c) && firstLine(c.body).startsWith(prefix));

/** What is left for a coordinator, or the closeout's own follow-ups and cleanup. */
export const closeoutOf = (view) => {
  const entries = timeline(view).filter((entry) => TRUSTED.has(entry.authorAssociation));
  const at = entries.findLastIndex((entry) => firstLine(entry.body).startsWith(CLOSEOUT));
  if (at < 0) return { left: "no closeout comment" };
  const match = CLOSEOUT_LINE.exec(firstLine(entries[at].body));
  if (!match) return { left: "the last closeout comment can't be read" };
  const [, head, followUps, cleaned] = match;
  if (head !== view.headRefOid) return { left: `the last closeout was for head ${head}` };
  if (entries.slice(at + 1).some((entry) => REVIEW_LINE.test(firstLine(entry.body)))) {
    return { left: "a review posted after the closeout" };
  }
  return { followUps, cleaned };
};

export const runAfterMerge = (number, gh) => {
  const view = JSON.parse(
    gh([
      "pr",
      "view",
      String(number),
      "--json",
      "state,headRefOid,comments,reviews,closingIssuesReferences",
    ]),
  );
  if (view.state !== "MERGED") throw new Error(`#${number} is ${view.state}, not MERGED`);
  const issues = (view.closingIssuesReferences ?? [])
    .map(({ number: issue }) =>
      JSON.parse(
        gh(["issue", "view", String(issue), "--json", "number,state,labels,comments,milestone"]),
      ),
    )
    .filter((issue) => issue.milestone?.title?.startsWith("Plan:"));
  if (issues.length === 0) return `#${number}: closes no plan issue, nothing recorded`;

  for (const issue of issues) {
    for (const { name } of issue.labels ?? []) {
      if (name.startsWith("plan:")) {
        gh(["issue", "edit", String(issue.number), "--remove-label", name]);
      }
    }
    const done = `plan-run: done in PR #${number}, merged head ${view.headRefOid}`;
    if (!startsAny(issue.comments, done)) {
      const open =
        issue.state === "OPEN" ? `\n\nPR #${number} merged, but this issue is still open.` : "";
      gh(["issue", "comment", String(issue.number), "--body", `${done}${open}`]);
    }
  }

  if (startsAny(view.comments, HANDLED)) return `#${number}: already handled`;
  const closeout = closeoutOf(view);
  if (closeout.left) {
    if (!startsAny(view.comments, RECORD)) {
      gh([
        "pr",
        "comment",
        String(number),
        "--body",
        `${RECORD} merged at head ${view.headRefOid}; a coordinator still has to run "After a merge": ${closeout.left}.`,
      ]);
    }
    return `#${number}: left for a coordinator: ${closeout.left}`;
  }
  gh([
    "pr",
    "comment",
    String(number),
    "--body",
    `${HANDLED}: follow-ups ${closeout.followUps}, cleaned ${closeout.cleaned}\n\nWritten by the merge-policy workflow.`,
  ]);
  return `#${number}: recorded`;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const number = Number(process.argv[2]);
    if (process.argv.length !== 3 || !Number.isInteger(number) || number <= 0) {
      throw new Error("usage: after-merge.mjs <pr>");
    }
    const gh = (args) =>
      execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    console.log(`after-merge: ${logSafe(runAfterMerge(number, gh))}`);
  } catch (error) {
    console.error(`after-merge: ${logSafe(error.message)}`);
    process.exit(1);
  }
}
