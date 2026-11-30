// Merge-policy classifier (issue #702). Labels every PR `merge:auto`, `merge:trial` or
// `merge:bob`. This slice only labels: nothing here merges, and Bob still merges every PR.
//
// Tiers (Bob, 2026-11-30):
//   auto   every path is game-design, a brief or plan, the asset inventory, accepted pack
//          text, tests (no deleted or skipped test, no added `.fails`), or draft art with an
//          approving Low review on the head.
//   trial  `kind:code`, at most 300 changed lines, every path inside the issue's Touches, no
//          tower-safety, protocol, schema, migration or dependency file, not a gate step, and
//          Review A and Review B both APPROVE on the head.
//   bob    everything else. Always for agent and process files, `.github`, `scripts`, any
//          package.json, lockfiles, pins, final art, `needs-owner`, `plan:hitl`, and any PR
//          touching this policy. Paths are an allowlist: an unknown path is bob.
//
// Usage:
//   node scripts/merge-policy.mjs --dry-run <pr> [<pr> ...]   prints a tier table, writes nothing
//   node scripts/merge-policy.mjs --apply <pr>                sets the PR's merge:* label
//
// Both read PRs with `gh pr view`, `gh pr diff` and `gh issue view`, never `gh api` (Hammer's
// allowlist denies it). `--apply` runs only in .github/workflows/merge-policy.yml, from main's
// copy of this file, so a PR can't change how it is labelled.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const TIER_LABELS = ["merge:auto", "merge:trial", "merge:bob"];

const LABEL_STYLE = {
  "merge:auto": {
    color: "0e8a16",
    description: "Merge policy tier: auto (scripts/merge-policy.mjs)",
  },
  "merge:trial": {
    color: "fbca04",
    description: "Merge policy tier: trial (scripts/merge-policy.mjs)",
  },
  "merge:bob": {
    color: "b60205",
    description: "Merge policy tier: bob (scripts/merge-policy.mjs)",
  },
};

const TRIAL_MAX_LINES = 300;

const POLICY_FILES = [
  "scripts/merge-policy.mjs",
  "scripts/merge-policy.test.mjs",
  ".github/workflows/merge-policy.yml",
];

const BOB_LABELS = ["needs-owner", "plan:hitl", "needs-bob"];

/** Only these associations count as a reviewer's line (anyone can comment on a public PR). */
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const under = (path, tree) => path === tree || path.startsWith(`${tree}/`);
const basename = (path) => path.slice(path.lastIndexOf("/") + 1);
const segments = (path) => path.split("/");

/** Always bob, whatever else the PR holds. Returns why, or null. */
const alwaysBob = (path) => {
  if (POLICY_FILES.includes(path)) return `touches the merge policy (${path})`;
  const name = basename(path);
  if (["AGENTS.md", "CLAUDE.md", "GEMINI.md"].includes(name)) return `agent instructions (${path})`;
  for (const tree of [".claude", ".agents", ".github", "scripts"]) {
    if (under(path, tree)) return `${tree}/** (${path})`;
  }
  if (name === "package.json") return `package.json (${path})`;
  if (["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "pnpm-workspace.yaml"].includes(name)) {
    return `lockfile or workspace (${path})`;
  }
  if ([".npmrc", ".nvmrc"].includes(name)) return `pins (${path})`;
  return null;
};

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

const isTest = (path) =>
  TEST_FILE.test(path) ||
  /(^|\/)e2e\/tests\//.test(path) ||
  segments(path).includes("fixtures") ||
  segments(path).includes("__fixtures__");

/** Design and story records of Bob's rulings, and the pack text he accepted. */
const isDesign = (path) => under(path, "research/game-design");
const isPackText = (path) => /^packs\/[^/]+\/(pack|script|cast)\.ya?ml$/.test(path);
const isArt = (path) => /^packs\/[^/]+\/assets\//.test(path);

/** Briefs, plans and the inventory. Process docs (docs/sdlc.md, AGENTS.md, …) are not here. */
const DOC_TREES = ["docs/audits", "docs/deliveries", "docs/ui-mocks", "docs/research"];
const isDoc = (path) =>
  /^apps\/[^/]+\/(plans|docs)\//.test(path) ||
  path === "docs/assets/inventory.md" ||
  DOC_TREES.some((tree) => under(path, tree));

const isCode = (path) => /^(apps|packages)\/[^/]+\/src\//.test(path);

/** What a path is. Order matters: tests under src are tests, not code. */
const pathKind = (path) => {
  if (isDesign(path)) return "design";
  if (isTest(path)) return "test";
  if (isArt(path)) return "art";
  if (isPackText(path)) return "pack text";
  if (isDoc(path)) return "docs";
  if (isCode(path)) return "code";
  return null;
};

const AUTO_KINDS = new Set(["design", "test", "art", "pack text", "docs"]);

/** Files a trial PR may not touch. Returns why, or null. */
const sensitive = (path) => {
  const name = basename(path);
  const parts = segments(path);
  if (under(path, "packages/tower") || under(path, "apps/tower-poc")) return "tower safety";
  if (parts.includes("tower") || /^tower/i.test(name)) return "tower safety";
  if (parts.includes("protocols") || /protocol/i.test(name)) return "protocol";
  if (/schema/i.test(name)) return "schema";
  if (/migrat/i.test(path) || name.endsWith(".sql")) return "migration";
  return null;
};

/** Lines each file adds, from a unified diff. `null` in, `null` out. */
const addedLines = (diff) => {
  if (diff == null) return null;
  const added = new Map();
  let path = null;
  let header = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      header = true;
      path = line.replace(/^diff --git a\/.* b\//, "");
      continue;
    }
    if (header) {
      if (line.startsWith("+++ b/")) path = line.slice(6);
      if (line.startsWith("@@")) header = false;
      continue;
    }
    if (path && line.startsWith("+")) {
      if (!added.has(path)) added.set(path, []);
      added.get(path).push(line.slice(1));
    }
  }
  return added;
};

const SKIP_MARKER =
  /\b(?:it|test|describe|suite)\.(?:skip|only|todo|fails|fixme)\b|\btest\.fail\b|\bx(?:it|test|describe)\s*\(/;

const marksFinal = (path, line) =>
  (under(path, "packs") && /^\s*status:\s*final\b/.test(line)) ||
  (path === "docs/assets/inventory.md" && /\|\s*final\s*\|/.test(line));

const REVIEW_LINE =
  /^(Review A|Review B|Low review) \([^)]*\), head ([0-9a-f]{40}), verdict (APPROVE|REQUEST_CHANGES)\b/;

/** The latest verdict of each review kind on `head`, from trusted comments in order. */
const verdictsOn = (comments, head) => {
  const verdicts = {};
  for (const comment of comments ?? []) {
    if (!TRUSTED.has(comment.authorAssociation)) continue;
    const first = (comment.body ?? "").trim().split("\n")[0].trim();
    const match = REVIEW_LINE.exec(first);
    if (match && match[2] === head) verdicts[match[1]] = match[3];
  }
  return verdicts;
};

const result = (tier, reasons) => ({ tier, label: `merge:${tier}`, reasons });

const short = (paths) =>
  paths.length > 5
    ? `${paths.slice(0, 5).join(", ")} and ${paths.length - 5} more`
    : paths.join(", ");

/** Globs as PLAN-FORMAT.md writes them. A path with no wildcard is a file or a folder. */
const inGlob = (path, glob) => {
  if (!/[*?]/.test(glob)) {
    const tree = glob.replace(/\/$/, "");
    return path === tree || path.startsWith(`${tree}/`);
  }
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (glob.startsWith("**/", i)) {
      source += "(?:.*/)?";
      i += 2;
    } else if (glob.startsWith("**", i)) {
      source += ".*";
      i += 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`).test(path);
};

/** The paths in an issue body's `Touches:` line, or null when it has none. */
export const parseTouches = (body) => {
  const match = /^\s*Touches:\s*(.*)$/m.exec(body ?? "");
  if (!match) return null;
  return match[1]
    .split(",")
    .map((entry) => entry.replaceAll("`", "").trim().split(/\s+/)[0])
    .filter(Boolean);
};

/**
 * Tier for one PR. `pr` is { headSha, labels, files: [{path, additions, deletions, changeType}],
 * changedFiles?, diff (unified diff text, or null when it could not be read), comments: [{body,
 * authorAssociation}] in posting order, issue: {number, title, labels, touches} | null }.
 */
export const classify = (pr) => {
  const files = pr.files ?? [];
  if (files.length === 0) return result("bob", ["no changed files listed"]);
  if (pr.changedFiles != null && pr.changedFiles > files.length) {
    return result("bob", [`file list is incomplete (${files.length} of ${pr.changedFiles} files)`]);
  }

  const reasons = [];
  const labels = new Set([...(pr.labels ?? []), ...(pr.issue?.labels ?? [])]);
  for (const label of BOB_LABELS) if (labels.has(label)) reasons.push(`labelled ${label}`);

  for (const { path } of files) {
    const why = alwaysBob(path);
    if (why) reasons.push(why);
  }
  const unknown = files
    .map(({ path }) => path)
    .filter((path) => !alwaysBob(path) && !pathKind(path));
  if (unknown.length > 0) reasons.push(`not on the allowlist: ${short(unknown)}`);

  const added = addedLines(pr.diff);
  for (const [path, lines] of added ?? []) {
    if (lines.some((line) => marksFinal(path, line))) reasons.push(`marks final art (${path})`);
  }

  const tests = files.filter(({ path }) => pathKind(path) === "test");
  if (tests.length > 0) {
    if (added == null)
      reasons.push("the diff could not be read, so skipped tests can't be ruled out");
    for (const { path, changeType } of tests) {
      if (changeType === "DELETED") reasons.push(`deletes a test (${path})`);
      if ((added?.get(path) ?? []).some((line) => SKIP_MARKER.test(line))) {
        reasons.push(`adds a skipped, only or .fails test (${path})`);
      }
    }
  }
  if (reasons.length > 0) return result("bob", reasons);

  const kinds = new Set(files.map(({ path }) => pathKind(path)));
  const verdicts = verdictsOn(pr.comments, pr.headSha);

  if ([...kinds].every((kind) => AUTO_KINDS.has(kind))) {
    if (kinds.has("art") && verdicts["Low review"] !== "APPROVE") {
      return result("bob", ["art without an approving Low review on the head"]);
    }
    return result("auto", [`only ${[...kinds].sort().join(", ")}`]);
  }

  const lines = files.reduce((sum, { additions, deletions }) => sum + additions + deletions, 0);
  const issue = pr.issue;
  const trial = [];
  if (!issue) trial.push("code with no linked issue");
  else {
    if (!labels.has("kind:code")) trial.push("code, but the issue is not kind:code");
    if (/\bgate\b/i.test(issue.title ?? "")) trial.push(`issue #${issue.number} is a gate step`);
    if (issue.touches == null) trial.push(`issue #${issue.number} has no Touches line`);
    else {
      const outside = files
        .map(({ path }) => path)
        .filter((path) => !issue.touches.some((glob) => inGlob(path, glob)));
      if (outside.length > 0) trial.push(`outside Touches: ${short(outside)}`);
    }
  }
  if (lines > TRIAL_MAX_LINES) trial.push(`${lines} changed lines (trial cap ${TRIAL_MAX_LINES})`);
  if (kinds.has("art")) trial.push("code mixed with art");
  for (const { path } of files) {
    const why = sensitive(path);
    if (why) trial.push(`${why} file (${path})`);
  }
  for (const kind of ["Review A", "Review B"]) {
    if (verdicts[kind] !== "APPROVE") trial.push(`no ${kind} APPROVE on the head`);
  }
  if (trial.length > 0) return result("bob", trial);
  return result("trial", [
    `kind:code, ${lines} changed lines, inside Touches, Review A and B approve the head`,
  ]);
};

const PR_FIELDS =
  "number,headRefOid,body,labels,files,changedFiles,comments,reviews,closingIssuesReferences";

const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/i;

/** Reads one PR through `gh` (a function taking argv and returning stdout). */
export const loadPr = (number, gh) => {
  const view = JSON.parse(gh(["pr", "view", String(number), "--json", PR_FIELDS]));
  const issueNumber =
    view.closingIssuesReferences?.[0]?.number ?? Number(CLOSES.exec(view.body ?? "")?.[1] ?? 0);

  let issue = null;
  if (issueNumber) {
    try {
      const raw = JSON.parse(
        gh(["issue", "view", String(issueNumber), "--json", "number,title,body,labels"]),
      );
      issue = {
        number: raw.number,
        title: raw.title,
        labels: (raw.labels ?? []).map(({ name }) => name),
        touches: parseTouches(raw.body),
      };
    } catch (error) {
      console.error(
        `merge-policy: #${number}: could not read issue #${issueNumber}: ${error.message}`,
      );
    }
  }

  let diff = null;
  try {
    diff = gh(["pr", "diff", String(number)]);
  } catch (error) {
    console.error(`merge-policy: #${number}: could not read the diff: ${error.message}`);
  }

  const comments = [
    ...(view.comments ?? []).map((c) => ({ ...c, at: c.createdAt })),
    ...(view.reviews ?? []).map((r) => ({ ...r, at: r.submittedAt })),
  ]
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => (a.entry.at ?? "").localeCompare(b.entry.at ?? "") || a.index - b.index)
    .map(({ entry }) => ({ body: entry.body, authorAssociation: entry.authorAssociation }));

  return {
    number: view.number,
    headSha: view.headRefOid,
    labels: (view.labels ?? []).map(({ name }) => name),
    files: view.files ?? [],
    changedFiles: view.changedFiles,
    diff,
    comments,
    issue,
  };
};

const cell = (text) => text.replaceAll("|", "\\|");

/** A markdown table of the tier of each PR. Writes nothing. */
export const dryRun = (numbers, gh) => {
  const rows = numbers.map((number) => {
    const { label, reasons } = classify(loadPr(number, gh));
    return `| #${number} | ${label} | ${cell(reasons.join("; "))} |`;
  });
  return ["| PR | Tier | Why |", "| --- | --- | --- |", ...rows];
};

/**
 * Gives PR `number` the label `label` and drops its other merge:* labels. Creates any missing
 * merge:* label first. Touches no other label.
 */
export const applyLabels = (number, label, current, gh) => {
  const existing = new Set(
    JSON.parse(gh(["label", "list", "--search", "merge:", "--json", "name", "--limit", "100"])).map(
      ({ name }) => name,
    ),
  );
  for (const name of TIER_LABELS) {
    if (existing.has(name)) continue;
    const { color, description } = LABEL_STYLE[name];
    try {
      gh(["label", "create", name, "--color", color, "--description", description]);
    } catch (error) {
      // Another run made it first: that is the outcome we wanted.
      if (!/already exists/i.test(error.message)) throw error;
      console.log(`merge-policy: debug: label ${name} already exists`);
    }
  }
  const remove = current.filter((name) => TIER_LABELS.includes(name) && name !== label);
  if (current.includes(label) && remove.length === 0) return;
  const args = ["pr", "edit", String(number)];
  if (!current.includes(label)) args.push("--add-label", label);
  for (const name of remove) args.push("--remove-label", name);
  gh(args);
};

const realGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const prNumbers = (args) => {
  const numbers = args.map(Number);
  if (numbers.length === 0 || numbers.some((n) => !Number.isInteger(n) || n <= 0)) {
    throw new Error(`expected PR numbers, got: ${args.join(" ") || "nothing"}`);
  }
  return numbers;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  try {
    if (mode === "--dry-run") {
      for (const line of dryRun(prNumbers(rest), realGh)) console.log(line);
    } else if (mode === "--apply") {
      const [number] = prNumbers(rest);
      const pr = loadPr(number, realGh);
      const { label, reasons } = classify(pr);
      applyLabels(number, label, pr.labels, realGh);
      console.log(`#${number}: ${label}: ${reasons.join("; ")}`);
    } else {
      throw new Error("usage: merge-policy.mjs --dry-run <pr>... | --apply <pr>");
    }
  } catch (error) {
    console.error(`merge-policy: ${error.message}`);
    process.exit(1);
  }
}
