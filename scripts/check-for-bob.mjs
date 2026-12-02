// For Bob section check (issue #703). A PR that Bob must review says how to review and test it,
// in the PR template's `## For Bob` section. This check fails:
//   merge:bob    when the section is missing, a field is gone or empty, or a template
//                placeholder is left in.
//   merge:trial  only when the section is kept but not filled in (it may be deleted).
//   merge:auto   never (the section may be deleted).
// The tier comes from running the merge-policy classifier (scripts/merge-policy.mjs) on the PR,
// the same answer the label job writes, so this check doesn't wait on or race that job.
// The fields and placeholders come from the template itself, so the check follows the template.
// Angle brackets inside a PR's own code (inline spans, fenced blocks) aren't placeholders (#780).
//
// Usage: node scripts/check-for-bob.mjs <pr>
// Reads the PR with `gh pr view`, `gh pr diff` and `gh issue view`, never `gh api`, and writes
// nothing. It runs in .github/workflows/merge-policy.yml from main's copy of this file, the
// classifier and the template, so a PR can't loosen the check it is judged by.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classify, loadPr, logSafe } from "./merge-policy.mjs";

const HEADING = /^##\s+For Bob\s*$/i;
const NEXT_HEADING = /^#{1,2}\s/;
const FIELD = /^([A-Z][^:]*):[ \t]*(.*)$/;
const PLACEHOLDER = /<[^<>\n]+>/g;

// As in CommonMark, a backtick fence has no more backticks on its line; otherwise it's a code span.
const FENCE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
// An inline code span on one line: a run of backticks, then text, then a run of the same length.
const CODE_SPAN = /(?<!`)(`+)(?!`)(.*?[^`])\1(?!`)/g;
/** A code span's text without its quoting: outer backticks and spaces off, inner spaces single. */
const spanText = (span) => span.replace(/^[`\s]+|[`\s]+$/g, "").replace(/\s+/g, " ");

const lines = (text) => (text ?? "").replaceAll("\r\n", "\n").split("\n");
const stripComments = (text) => text.replace(/<!--[\s\S]*?-->/g, "");

/**
 * For each line, whether it is outside a fenced code block (the fence lines count as inside),
 * so a `# comment` or a quoted `## For Bob` in a code block is not a heading or a field.
 */
const outsideFences = (all) => {
  let fence = null;
  return all.map((line) => {
    const match = FENCE.exec(line);
    if (fence == null) {
      if (!match) return true;
      fence = match[1];
      return false;
    }
    if (match && match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
    return false;
  });
};

/** The text under a `## For Bob` heading up to the next heading (comments kept), or null. */
export const forBobSection = (markdown) => {
  const all = lines(markdown);
  const outside = outsideFences(all);
  const start = all.findIndex((line, i) => outside[i] && HEADING.test(line.trim()));
  if (start === -1) return null;
  const end = all.findIndex((line, i) => i > start && outside[i] && NEXT_HEADING.test(line));
  return all.slice(start + 1, end === -1 ? all.length : end).join("\n");
};

/**
 * Each field's value: the rest of its label's line plus the lines below it up to the next
 * field, blank lines dropped. A field filled on the lines under its label (bullets, steps,
 * pasted screenshots) counts. Labels inside a code block don't start a field.
 */
const fieldValues = (text, labels) => {
  const all = lines(text);
  const outside = outsideFences(all);
  const labelOf = (line, i) =>
    outside[i]
      ? labels.find((label) => line.toLowerCase().startsWith(`${label.toLowerCase()}:`))
      : undefined;
  const values = new Map();
  let current = null;
  all.forEach((line, i) => {
    const label = labelOf(line, i);
    if (label !== undefined && !values.has(label)) {
      current = [line.slice(label.length + 1)];
      values.set(label, current);
    } else if (current) current.push(line);
  });
  const joined = new Map();
  for (const [label, parts] of values) {
    joined.set(
      label,
      parts
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n"),
    );
  }
  return joined;
};

/** The template's fields (label → template value) and its placeholder tokens. */
const rulesFrom = (template) => {
  const section = forBobSection(template);
  if (section == null) throw new Error('the PR template has no "## For Bob" section');
  const text = stripComments(section);
  const labels = lines(text)
    .map((line) => FIELD.exec(line)?.[1]?.trim())
    .filter(Boolean);
  if (labels.length === 0) throw new Error('the PR template\'s "## For Bob" section has no fields');
  const fields = fieldValues(text, labels);
  const placeholders = new Set(text.match(PLACEHOLDER) ?? []);
  const codeSpans = new Set((text.match(CODE_SPAN) ?? []).map(spanText));
  return { fields, placeholders, codeSpans };
};

/**
 * The text of each body line the placeholder scan reads (issue #780). Angle brackets in code are
 * the PR's own (`gh pr merge <n>`), not the template's, so lines in a fenced block are dropped and
 * inline code spans are cut out, except a code span with the template's own text
 * (`pnpm wt <branch>`, however it's quoted), which still holds the template's placeholder.
 */
const proseLines = (all, codeSpans) => {
  const outside = outsideFences(all);
  return all
    .filter((_, i) => outside[i])
    .map((line) => line.replace(CODE_SPAN, (span) => (codeSpans.has(spanText(span)) ? span : " ")));
};

/** Why a body's For Bob section is not filled in; empty when it is. */
const unfilled = (section, { fields, placeholders, codeSpans }) => {
  const reasons = [];
  const text = lines(stripComments(section));
  const values = fieldValues(text.join("\n"), [...fields.keys()]);
  for (const [label, templateValue] of fields) {
    const value = values.get(label);
    if (value === undefined) {
      reasons.push(`"${label}:" is missing`);
      continue;
    }
    if (value === "") reasons.push(`"${label}:" is empty`);
    else if (value === templateValue) reasons.push(`"${label}:" still holds the template text`);
  }
  for (const line of proseLines(text, codeSpans)) {
    const left = (line.match(PLACEHOLDER) ?? []).filter((token) => placeholders.has(token));
    if (left.length === 0) continue;
    const label = FIELD.exec(line)?.[1]?.trim() ?? line.trim();
    reasons.push(`"${label}" still holds placeholder ${left.join(", ")}`);
  }
  return reasons;
};

/**
 * Judges one PR. `body` is the PR body, `labels` its label names, `template` the PR template's
 * text. Returns { ok, tier, reasons }. Throws when the template has no For Bob section.
 */
export const checkForBob = ({ body, labels, template }) => {
  const rules = rulesFrom(template);
  const names = new Set(labels ?? []);
  const tier = ["merge:bob", "merge:trial", "merge:auto"].find((name) => names.has(name)) ?? null;
  const result = (reasons) => ({ ok: reasons.length === 0, tier, reasons });
  if (tier == null) {
    return result(["no merge:* label: the merge-policy classifier has not labelled this PR"]);
  }
  if (tier === "merge:auto") return result([]);

  // A section commented out with <!-- --> counts as deleted.
  const section = forBobSection(stripComments(body ?? ""));
  if (section == null) {
    if (tier === "merge:trial") return result([]);
    return result([
      'no "## For Bob" section: a merge:bob PR says what Bob decides and how to try it',
    ]);
  }
  const reasons = unfilled(section, rules);
  if (reasons.length === 0) return result([]);
  const hint =
    tier === "merge:trial"
      ? "the For Bob section is kept but not filled: fill it in or delete it"
      : "the For Bob section is not filled in";
  return result([hint, ...reasons]);
};

// Issue #747: only PR events run this check. A comment that changes the tier (a review moving
// the PR to trial) relabels the PR, but GITHUB_TOKEN's label write starts no workflow, so this
// result stays until the next push or body edit. Re-running it from the comment would need
// `actions: write`, so the check keeps its read-only token and says this instead.
const RERUN_NOTE =
  "This judges the tier at this run. A comment that changes the tier (a review moving the PR " +
  "to trial) doesn't re-run it; the next push or PR body edit does.";

const realGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const readTemplate = () =>
  readFileSync(new URL("../.github/pull_request_template.md", import.meta.url), "utf8");

/**
 * CLI body. Returns the exit code: 0 when the PR passes, 1 when it fails or anything errors.
 * The reasons and errors can hold PR body text (a field label, a placeholder, a line with a lone
 * `\r`), so they are printed through logSafe (#794) and can't write a workflow command into the
 * job's log. The other lines are fixed text, the PR number and the tier.
 */
export const run = (
  args,
  { gh = realGh, template, log = console.log, error = console.error } = {},
) => {
  try {
    const number = Number(args[0]);
    if (args.length !== 1 || !Number.isInteger(number) || number <= 0) {
      throw new Error(`usage: check-for-bob.mjs <pr>, got: ${args.join(" ") || "nothing"}`);
    }
    // Classify here rather than read the merge:* label, so this job needs no ordering against
    // the label job and judges the tier that PR state gives now.
    const { label } = classify(loadPr(number, gh));
    const view = JSON.parse(gh(["pr", "view", String(number), "--json", "body"]));
    const { ok, tier, reasons } = checkForBob({
      body: view.body ?? "",
      labels: [label],
      template: template ?? readTemplate(),
    });
    if (ok) {
      log(`#${number}: ${tier}: For Bob check passes`);
      log(RERUN_NOTE);
      return 0;
    }
    error(`#${number}: ${tier ?? "no tier"}: For Bob check fails`);
    for (const reason of reasons) error(`  - ${logSafe(reason)}`);
    error(RERUN_NOTE);
    return 1;
  } catch (caught) {
    error(`check-for-bob: ${logSafe(caught.message)}`);
    return 1;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(run(process.argv.slice(2)));
}
