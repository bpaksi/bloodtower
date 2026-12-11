import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadConfig } from "../apps/bloodtower/src/server/config.ts";
import { createT3Worktree } from "./t3-worktree-create.mjs";
import { addWorktree, readWtConfig } from "./wt.mjs";

// Git sets GIT_DIR and GIT_INDEX_FILE when it runs a hook, and the pre-commit hook runs these
// tests. Left in place they would point every git call below at the real repo.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}

let base;
let root;
const git = (dir, ...args) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
const installs = [];
const install = (dir) => installs.push(dir);
/** A worktree the way T3 makes one: outside the pnpm wt folder, with no `.wt.json`. */
const t3Worktree = (name) => {
  const path = join(base, "t3-worktrees", name);
  git(root, "worktree", "add", "--quiet", "-b", `t3/${name}`, path);
  return path;
};
const create = (cwd) => createT3Worktree({ cwd, install, env: {} });

beforeEach(() => {
  // Git reports real paths; macOS's temp folder is behind a symlink.
  base = realpathSync(mkdtempSync(join(tmpdir(), "dark-tower-t3wt-")));
  root = join(base, "Repo");
  mkdirSync(root);
  git(root, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(root, "a.txt"), "a");
  git(root, "add", "a.txt");
  git(root, "commit", "--quiet", "-m", "a");
  installs.length = 0;
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

describe("t3-worktree-create", () => {
  it("writes .wt.json with free ports and its own SQLite folder, then installs", () => {
    const path = t3Worktree("one");
    const { config } = create(path);
    assert.deepEqual(readWtConfig(path), config);
    assert.equal(config.offset, 1);
    assert.equal(config.kind, "t3", "marked so the worktree guard leaves it alone");
    assert.deepEqual(config.ports, { dev: 4757, e2e: 4758, workbench: 4907 });
    assert.equal(config.branch, "t3/one");
    assert.equal(config.dataDir, join(path, ".wt-data"));
    assert.ok(existsSync(config.dataDir));
    assert.deepEqual(installs, [path]);
  });

  it("gives two worktrees different ports and SQLite folders, and the app reads each", () => {
    const one = t3Worktree("one");
    const two = t3Worktree("two");
    const a = create(one).config;
    const b = create(two).config;
    assert.notEqual(a.ports.e2e, b.ports.e2e);
    assert.notEqual(a.dataDir, b.dataDir);
    for (const [dir, config] of [
      [one, a],
      [two, b],
    ]) {
      const app = loadConfig({ startDir: dir, env: {} });
      assert.equal(app.ports.e2e, config.ports.e2e);
      assert.equal(app.ports.dev, config.ports.dev);
      assert.equal(app.dataDir, config.dataDir);
    }
  });

  it("shares one offset pool with pnpm wt", () => {
    addWorktree({ root, branch: "feat/a", install, env: {} });
    assert.equal(create(t3Worktree("one")).config.offset, 2);
  });

  it("leaves an existing .wt.json as it is", () => {
    const path = t3Worktree("one");
    const text = `${JSON.stringify({ offset: 7, ports: { dev: 1, e2e: 2 } })}\n`;
    writeFileSync(join(path, ".wt.json"), text);
    const { lines } = create(path);
    assert.equal(readFileSync(join(path, ".wt.json"), "utf8"), text);
    assert.match(lines.join("\n"), /already has/);
    const again = t3Worktree("two");
    create(again);
    const first = readFileSync(join(again, ".wt.json"), "utf8");
    create(again);
    assert.equal(readFileSync(join(again, ".wt.json"), "utf8"), first, "a second run is a no-op");
  });

  it("does nothing in the main checkout", () => {
    const { lines } = create(root);
    assert.ok(!existsSync(join(root, ".wt.json")));
    assert.deepEqual(installs, []);
    assert.match(lines.join("\n"), /main checkout/);
  });
});
