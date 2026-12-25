import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { towerBundleProblems } from "./check-tower-bundle.mjs";

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const MAC = { platform: "darwin", arch: "arm64" };

/** A small `.next`, linked the way Turbopack links what it leaves out. */
function build({ route, prebuilt = "darwin-x64+arm64", link = true }) {
  const root = mkdtempSync(join(tmpdir(), "tower-bundle-"));
  made.push(root);
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const pack = (name) => {
    put(`node_modules/${name}/package.json`, JSON.stringify({ name, main: "index.js" }));
    put(`node_modules/${name}/index.js`, "throw new Error('loaded')");
  };
  pack("ultimatedarktower");
  pack("@stoprocent/noble");
  put(`node_modules/@stoprocent/noble/prebuilds/${prebuilt}/noble.node`, "");
  put(".next/server/chunks/route.js", route);
  if (link) {
    mkdirSync(join(root, ".next/node_modules/@stoprocent"), { recursive: true });
    for (const name of ["ultimatedarktower", "@stoprocent/noble"])
      symlinkSync(
        join(root, "node_modules", name),
        join(root, `.next/node_modules/${name}-0123456789abcdef`),
      );
  }
  return join(root, ".next");
}
const LEFT_OUT = `import("ultimatedarktower-0123456789abcdef");import("@stoprocent/noble-0123456789abcdef")`;

describe("check-tower-bundle", () => {
  it("passes when both libraries are left out and found, and loads neither", () => {
    assert.deepEqual(towerBundleProblems(build({ route: LEFT_OUT }), MAC), []);
  });
  it("fails when the Tower library was bundled", () => {
    const problems = towerBundleProblems(
      build({ route: `throw Error("@stoprocent/noble not found. Install with: npm")` }),
      MAC,
    ).join("\n");
    assert.match(problems, /has ultimatedarktower bundled into it/);
    assert.match(problems, /No built file asks for @stoprocent\/noble/);
  });
  it("fails when the built server cannot find them", () => {
    const problems = towerBundleProblems(build({ route: LEFT_OUT, link: false }), MAC);
    assert.equal(problems.length, 2);
    assert.match(problems[0], /cannot find ultimatedarktower-0123456789abcdef/);
  });
  it("fails without a native file for this system, or without a build", () => {
    assert.match(
      towerBundleProblems(build({ route: LEFT_OUT, prebuilt: "win32-x64" }), MAC)[0],
      /no native file for darwin arm64/,
    );
    assert.match(towerBundleProblems("/nowhere/.next", MAC)[0], /There is no build/);
  });
});
