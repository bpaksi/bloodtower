// Fails when the e2e workflows' Playwright container image is not the version of
// @playwright/test the e2e package installs, so a Playwright bump cannot leave the image (and
// its browsers) behind. Part of `pnpm check:repo`.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const E2E_PACKAGE = "apps/bloodtower/src/e2e/package.json";
const WORKFLOWS = [".github/workflows/check.yml", ".github/workflows/e2e-main.yml"];
const IMAGE = /mcr\.microsoft\.com\/playwright:v([^\s"'-]+)/g;

/** Returns one message per violation. An empty list means every image matches. */
export const checkPlaywrightImage = (root) => {
  const manifest = JSON.parse(readFileSync(join(root, E2E_PACKAGE), "utf8"));
  const wanted = manifest.devDependencies?.["@playwright/test"];
  if (!/^\d+\.\d+\.\d+$/.test(wanted ?? "")) {
    return [`${E2E_PACKAGE}: @playwright/test is "${wanted}", not an exact version.`];
  }

  const errors = [];
  for (const file of WORKFLOWS) {
    const lines = readFileSync(join(root, file), "utf8").split("\n");
    let found = false;
    lines.forEach((line, i) => {
      for (const match of line.matchAll(IMAGE)) {
        found = true;
        if (match[1] !== wanted) {
          errors.push(
            `${file}:${i + 1}: image is v${match[1]}, but ${E2E_PACKAGE} @playwright/test is "${wanted}".`,
          );
        }
      }
    });
    if (!found) errors.push(`${file}: no mcr.microsoft.com/playwright image for the e2e job.`);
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
