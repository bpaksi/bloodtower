// For Bob section check (issue #703). A PR that Bob must review says how to review and test it,
// in the PR template's `## For Bob` section. This check fails:
//   merge:bob    when the section is missing, a field is gone or empty, or a template
//                placeholder is left in.
//   merge:trial  only when the section is kept but not filled in (it may be deleted).
//   merge:auto   never (the section may be deleted).
//   no merge:*   always: the classifier (scripts/merge-policy.mjs) labels first, so a PR with no
//                tier label means that step did not run.
//
// The fields and placeholders come from the template itself, so the check follows the template.
//
// Usage: node scripts/check-for-bob.mjs <pr>
// Reads the PR with `gh pr view <pr> --json body,labels`, never `gh api`, and writes nothing. It
// runs in .github/workflows/merge-policy.yml after labelling, from main's copy of this file and
// main's template, so a PR can't loosen the check it is judged by.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HEADING = /^##\s+For Bob\s*$/i;
const NEXT_HEADING = /^#{1,2}\s/;
const FIELD = /^([A-Z][^:]*):[ \t]*(.*)$/;
const PLACEHOLDER = /<[^<>\n]+>/g;

const lines = (text) => (text ?? "").replaceAll("\r\n", "\n").split("\n");
const stripComments = (text) => text.replace(/<!--[\s\S]*?-->/g, "");

/** The text under a `## For Bob` heading up to the next heading (comments kept), or null. */
export const forBobSection = (markdown) => {
  const all = lines(markdown);
  const start = all.findIndex((line) => HEADING.test(line.trim()));
  if (start === -1) return null;
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => NEXT_HEADING.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
};

/** The template's fields (label → template value) and its placeholder tokens. */
const rulesFrom = (template) => {
  const section = forBobSection(template);
  if (section == null) throw new Error('the PR template has no "## For Bob" section');
  const text = stripComments(section);
  const fields = new Map();
  for (const line of lines(text)) {
    const match = FIELD.exec(line);
    if (match) fields.set(match[1].trim(), match[2].trim());
  }
  const placeholders = new Set(text.match(PLACEHOLDER) ?? []);
  return { fields, placeholders };
};

/** Why a body's For Bob section is not filled in; empty when it is. */
const unfilled = (section, { fields, placeholders }) => {
  const reasons = [];
  const text = lines(stripComments(section));
  for (const [label, templateValue] of fields) {
    const line = text.find((entry) => entry.toLowerCase().startsWith(`${label.toLowerCase()}:`));
    if (line === undefined) {
      reasons.push(`"${label}:" is missing`);
      continue;
    }
    const value = line.slice(label.length + 1).trim();
    if (value === "") reasons.push(`"${label}:" is empty`);
    else if (value === templateValue) reasons.push(`"${label}:" still holds the template text`);
  }
  for (const line of text) {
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

  const section = forBobSection(body);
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

const realGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });

const readTemplate = () =>
  readFileSync(new URL("../.github/pull_request_template.md", import.meta.url), "utf8");

/** CLI body. Returns the exit code: 0 when the PR passes, 1 when it fails or anything errors. */
export const run = (
  args,
  { gh = realGh, template, log = console.log, error = console.error } = {},
) => {
  try {
    const number = Number(args[0]);
    if (args.length !== 1 || !Number.isInteger(number) || number <= 0) {
      throw new Error(`usage: check-for-bob.mjs <pr>, got: ${args.join(" ") || "nothing"}`);
    }
    const view = JSON.parse(gh(["pr", "view", String(number), "--json", "body,labels"]));
    const { ok, tier, reasons } = checkForBob({
      body: view.body ?? "",
      labels: (view.labels ?? []).map(({ name }) => name),
      template: template ?? readTemplate(),
    });
    if (ok) {
      log(`#${number}: ${tier}: For Bob check passes`);
      return 0;
    }
    error(`#${number}: ${tier ?? "no tier"}: For Bob check fails`);
    for (const reason of reasons) error(`  - ${reason}`);
    return 1;
  } catch (caught) {
    error(`check-for-bob: ${caught.message}`);
    return 1;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(run(process.argv.slice(2)));
}
