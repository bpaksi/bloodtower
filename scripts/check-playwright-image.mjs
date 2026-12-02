// Fails when the e2e job's Playwright container image is not the version of
// @playwright/test the e2e package installs, so a Playwright bump cannot leave the image (and
// its browsers) behind. Reads only `jobs.e2e.container` (the `image:` key, or a scalar
// `container:` value); a comment or another job cannot satisfy the check. Part of `pnpm check:repo`.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const E2E_PACKAGE = "apps/bloodtower/src/e2e/package.json";
const WORKFLOWS = [".github/workflows/check.yml", ".github/workflows/e2e-main.yml"];
const IMAGE = /^mcr\.microsoft\.com\/playwright:v([^\s"'-]+)(?:-[^\s"']+)?$/;

/** Strip a YAML comment, leaving `#` characters that sit inside quotes. */
const withoutComment = (line) => {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
};

const unquote = (value) => {
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    return value.slice(1, -1);
  }
  return value;
};

const keyValue = (content, key) => {
  const prefix = `${key}:`;
  if (content === prefix) return { present: true, value: "" };
  if (!content.startsWith(`${prefix} `) && content !== prefix) return null;
  return { present: true, value: unquote(content.slice(prefix.length).trim()) };
};

/**
 * The e2e job's `container:` image in a workflow, or `null` if that job has none.
 * Comments and other jobs are ignored.
 */
export const e2eContainerImage = (text) => {
  let jobsIndent;
  let jobIndent;
  let e2eIndent;
  let containerIndent;
  let found = null;

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const body = withoutComment(lines[i]);
    if (body.trim() === "") continue;
    const indent = body.match(/^ */)[0].length;
    const content = body.trim();

    if (containerIndent !== undefined && indent <= containerIndent) containerIndent = undefined;
    if (e2eIndent !== undefined && indent <= e2eIndent) {
      e2eIndent = undefined;
      containerIndent = undefined;
    }
    if (jobsIndent !== undefined && indent <= jobsIndent) {
      jobsIndent = undefined;
      jobIndent = undefined;
      e2eIndent = undefined;
      containerIndent = undefined;
    }

    if (jobsIndent === undefined && keyValue(content, "jobs")) {
      jobsIndent = indent;
      continue;
    }
    if (jobsIndent === undefined) continue;

    if (jobIndent === undefined && indent > jobsIndent) jobIndent = indent;
    if (jobIndent !== undefined && indent === jobIndent) {
      e2eIndent = keyValue(content, "e2e") ? indent : undefined;
      containerIndent = undefined;
      continue;
    }
    if (e2eIndent === undefined) continue;

    if (containerIndent === undefined && indent > e2eIndent) {
      const container = keyValue(content, "container");
      if (container) {
        if (container.value) return { value: container.value, line: i + 1 };
        containerIndent = indent;
      }
      continue;
    }
    if (containerIndent !== undefined && indent > containerIndent) {
      const image = keyValue(content, "image");
      if (image?.value) found = { value: image.value, line: i + 1 };
    }
  }
  return found;
};

/** Returns one message per violation. An empty list means every image matches. */
export const checkPlaywrightImage = (root) => {
  const manifest = JSON.parse(readFileSync(join(root, E2E_PACKAGE), "utf8"));
  const wanted = manifest.devDependencies?.["@playwright/test"];
  if (!/^\d+\.\d+\.\d+$/.test(wanted ?? "")) {
    return [`${E2E_PACKAGE}: @playwright/test is "${wanted}", not an exact version.`];
  }

  const errors = [];
  for (const file of WORKFLOWS) {
    const image = e2eContainerImage(readFileSync(join(root, file), "utf8"));
    if (!image) {
      errors.push(`${file}: no mcr.microsoft.com/playwright image for the e2e job.`);
      continue;
    }
    const match = image.value.match(IMAGE);
    if (!match) {
      errors.push(
        `${file}:${image.line}: image is ${image.value}, not an mcr.microsoft.com/playwright:v<version> tag.`,
      );
      continue;
    }
    if (match[1] !== wanted) {
      errors.push(
        `${file}:${image.line}: image is v${match[1]}, but ${E2E_PACKAGE} @playwright/test is "${wanted}".`,
      );
    }
  }
  return errors;
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const errors = checkPlaywrightImage(root);
  for (const error of errors) console.error(error);
  if (errors.length > 0) {
    console.error(
      "\nSet the image tag to mcr.microsoft.com/playwright:v<@playwright/test>-<ubuntu>.",
    );
    process.exit(1);
  }
}
