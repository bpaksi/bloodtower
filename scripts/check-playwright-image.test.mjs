import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { checkPlaywrightImage } from "./check-playwright-image.mjs";

let root;
const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const fresh = (name, playwright = "1.64.0") => {
  root = mkdtempSync(join(tmpdir(), `dark-tower-pw-image-${name}-`));
  write(
    "apps/bloodtower/src/e2e/package.json",
    JSON.stringify({ name: "bloodtower-e2e", devDependencies: { "@playwright/test": playwright } }),
  );
};
const workflow = (image) =>
  `jobs:\n  e2e:\n    runs-on: ubuntu-latest\n    container:\n      image: ${image}\n      options: --ipc=host\n`;

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("checkPlaywrightImage", () => {
  it("passes when every workflow image matches @playwright/test", () => {
    fresh("ok");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(".github/workflows/e2e-main.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    assert.deepEqual(checkPlaywrightImage(root), []);
  });

  it("fails when an image tag has another version", () => {
    fresh("bump", "1.65.0");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.65.0-noble"));
    write(".github/workflows/e2e-main.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e-main\.yml:5: .*v1\.64\.0.*@playwright\/test is "1\.65\.0"/);
  });

  it("fails when a workflow has no Playwright image", () => {
    fresh("missing");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(".github/workflows/e2e-main.yml", "jobs:\n  e2e:\n    runs-on: ubuntu-latest\n");
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e-main\.yml: no mcr\.microsoft\.com\/playwright image/);
  });

  it("fails when a matching image is only in a comment", () => {
    fresh("comment");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(
      ".github/workflows/e2e-main.yml",
      "jobs:\n  e2e:\n    runs-on: ubuntu-latest\n    # container:\n    #   image: mcr.microsoft.com/playwright:v1.64.0-noble\n",
    );
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e-main\.yml: no mcr\.microsoft\.com\/playwright image/);
  });

  it("fails when a matching image is only on another job", () => {
    fresh("other-job");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(
      ".github/workflows/e2e-main.yml",
      "jobs:\n  suite:\n    container:\n      image: mcr.microsoft.com/playwright:v1.64.0-noble\n  e2e:\n    runs-on: ubuntu-latest\n",
    );
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e-main\.yml: no mcr\.microsoft\.com\/playwright image/);
  });

  it("ignores nested container and image keys inside the e2e job", () => {
    fresh("nested-only");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(
      ".github/workflows/e2e-main.yml",
      [
        "jobs:",
        "  e2e:",
        "    runs-on: ubuntu-latest",
        "    services:",
        "      container:",
        "        image: mcr.microsoft.com/playwright:v1.64.0-noble",
        "    env:",
        "      container: mcr.microsoft.com/playwright:v1.64.0-noble",
        "    steps:",
        "      - run: |",
        "          container: mcr.microsoft.com/playwright:v1.64.0-noble",
        "",
      ].join("\n"),
    );
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e-main\.yml: no mcr\.microsoft\.com\/playwright image/);
  });

  it("does not let container.env.image mask a stale container.image", () => {
    fresh("nested-container-env");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(
      ".github/workflows/e2e-main.yml",
      [
        "jobs:",
        "  e2e:",
        "    runs-on: ubuntu-latest",
        "    env:",
        "      container: not-a-playwright-image",
        "    container:",
        "      image: mcr.microsoft.com/playwright:v1.63.0-noble",
        "      env:",
        "        image: mcr.microsoft.com/playwright:v1.64.0-noble",
        "",
      ].join("\n"),
    );
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /e2e-main\.yml:7: .*v1\.63\.0.*@playwright\/test is "1\.64\.0"/);
  });

  it("passes when env.container precedes a valid job container", () => {
    fresh("env-before-container");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(
      ".github/workflows/e2e-main.yml",
      [
        "jobs:",
        "  e2e:",
        "    runs-on: ubuntu-latest",
        "    env:",
        "      container: nope",
        "    container:",
        "      image: mcr.microsoft.com/playwright:v1.64.0-noble",
        "",
      ].join("\n"),
    );
    assert.deepEqual(checkPlaywrightImage(root), []);
  });

  it("fails when @playwright/test is not an exact version", () => {
    fresh("range", "^1.64.0");
    write(".github/workflows/check.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    write(".github/workflows/e2e-main.yml", workflow("mcr.microsoft.com/playwright:v1.64.0-noble"));
    const errors = checkPlaywrightImage(root);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /not an exact version/);
  });
});
