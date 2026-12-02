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

const BLOCK_SCALAR = /^[|>][+-]?\d*$|^[|>]\d+[+-]?$/;

const keyValue = (content, key) => {
  const prefix = `${key}:`;
  if (content === prefix) return "";
  if (!content.startsWith(`${prefix} `)) return null;
  return unquote(content.slice(prefix.length).trim());
};

/**
 * The e2e job's `container:` image in a workflow, or `null` if that job has none.
 * Comments, block scalars, other jobs, and nested keys are ignored.
 */
export const e2eContainerImage = (text) => {
  let inJobs = false;
  let jobIndent;
  let e2eIndent;
  let e2eChildIndent;
  let containerIndent;
  let containerChildIndent;
  let blockScalarIndent;
  let found = null;

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (blockScalarIndent !== undefined) {
      if (raw.trim() === "") continue;
      const rawIndent = raw.match(/^ */)[0].length;
      if (rawIndent > blockScalarIndent) continue;
      blockScalarIndent = undefined;
    }

    const body = withoutComment(raw);
    if (body.trim() === "") continue;
    const indent = body.match(/^ */)[0].length;
    const content = body.trim();

    if (containerIndent !== undefined && indent <= containerIndent) {
      containerIndent = undefined;
      containerChildIndent = undefined;
    }
    if (e2eIndent !== undefined && indent <= e2eIndent) {
      e2eIndent = undefined;
      e2eChildIndent = undefined;
      containerIndent = undefined;
      containerChildIndent = undefined;
    }
    if (inJobs && indent === 0) {
      inJobs = false;
      jobIndent = undefined;
      e2eIndent = undefined;
      e2eChildIndent = undefined;
      containerIndent = undefined;
      containerChildIndent = undefined;
    }

    const colon = content.indexOf(":");
    if (colon !== -1 && BLOCK_SCALAR.test(content.slice(colon + 1).trim())) {
      blockScalarIndent = indent;
    }

    if (!inJobs && indent === 0 && keyValue(content, "jobs") !== null) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;

    if (jobIndent === undefined) jobIndent = indent;
    if (indent === jobIndent) {
      e2eIndent = keyValue(content, "e2e") !== null ? indent : undefined;
      e2eChildIndent = undefined;
      containerIndent = undefined;
      containerChildIndent = undefined;
      continue;
    }
    if (e2eIndent === undefined) continue;

    if (e2eChildIndent === undefined) e2eChildIndent = indent;
    if (indent === e2eChildIndent) {
      const container = keyValue(content, "container");
      if (container !== null) {
        if (container) return { value: container, line: i + 1 };
        containerIndent = indent;
        containerChildIndent = undefined;
      }
      continue;
    }

    if (containerIndent !== undefined && indent > containerIndent) {
      if (containerChildIndent === undefined) containerChildIndent = indent;
      if (indent === containerChildIndent) {
        const image = keyValue(content, "image");
        if (image) found = { value: image, line: i + 1 };
      }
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
