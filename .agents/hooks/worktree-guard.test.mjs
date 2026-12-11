// worktree-guard and the two worktree kinds (#996): a `pnpm wt` step worktree is guarded, a T3
// worktree (`.wt.json` with `"kind": "t3"`) is not, and `$BLOODTOWER_HOME/work` holds step
// worktrees too (#994). The step-worktree cases themselves are in guards.test.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Git sets GIT_DIR and GIT_INDEX_FILE when it runs a hook, and the pre-commit hook runs these
// tests. Left in place they would point every git call below at the real repo.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}
delete process.env.BLOODTOWER_HOME;

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "worktree-guard.mjs");
const BLOCKED = 2;
const ALLOWED = 0;

/** Runs the guard on an Edit of `file` from `cwd`, with `env` added to the environment. */
const editFrom = (cwd, file, env = {}) =>
  spawnSync("node", [HOOK], {
    input: JSON.stringify({
      tool_name: "Edit",
      cwd,
      tool_input: { file_path: file, old_string: "a", new_string: "b" },
    }),
    env: { ...process.env, ...env },
  }).status;
const shellFrom = (cwd, command) =>
  spawnSync("node", [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }),
  }).status;

const gitIn = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });

describe("worktree-guard with T3 worktrees and BLOODTOWER_HOME", () => {
  let home;
  let mainCheckout;
  let step;
  let t3;
  let btHome;
  before(() => {
    home = mkdtempSync(join(tmpdir(), "dark-tower-wtguard-kind-"));
    mainCheckout = join(home, "Repo");
    mkdirSync(mainCheckout);
    gitIn(mainCheckout, "init", "-q", "-b", "main");
    gitIn(mainCheckout, "commit", "-q", "--allow-empty", "-m", "init");
    step = join(home, "BloodTower-work", "feat", "step");
    t3 = join(home, "t3-worktrees", "one");
    gitIn(mainCheckout, "worktree", "add", "-q", "-b", "feat/step", step, "main");
    gitIn(mainCheckout, "worktree", "add", "-q", "-b", "t3/one", t3, "main");
    writeFileSync(join(step, ".wt.json"), JSON.stringify({ branch: "feat/step", offset: 1 }));
    writeFileSync(join(t3, ".wt.json"), JSON.stringify({ kind: "t3", offset: 2 }));
    btHome = join(home, "BT");
    mkdirSync(join(btHome, "work", "other"), { recursive: true });
  });
  after(() => rmSync(home, { recursive: true, force: true }));

  it("lets a T3 worktree write outside itself", () => {
    assert.equal(editFrom(t3, join(mainCheckout, "a.ts")), ALLOWED);
    assert.equal(editFrom(t3, join(step, "a.ts")), ALLOWED);
    assert.equal(shellFrom(t3, `echo x > ${join(mainCheckout, "notes.txt")}`), ALLOWED);
  });

  it("still blocks a pnpm wt step worktree from writing outside itself", () => {
    assert.equal(editFrom(step, join(mainCheckout, "a.ts")), BLOCKED);
    assert.equal(shellFrom(step, `echo x > ${join(mainCheckout, "notes.txt")}`), BLOCKED);
    assert.equal(editFrom(step, join(step, "a.ts")), ALLOWED);
  });

  it("treats a .wt.json that does not parse as a step worktree's", () => {
    const broken = join(home, "t3-worktrees", "broken");
    gitIn(mainCheckout, "worktree", "add", "-q", "-b", "t3/broken", broken, "main");
    writeFileSync(join(broken, ".wt.json"), "{ not json");
    assert.equal(editFrom(broken, join(mainCheckout, "a.ts")), BLOCKED);
  });

  it("counts $BLOODTOWER_HOME/work as the step worktrees' folder", () => {
    const theirs = join(btHome, "work", "other", "a.ts");
    // It sits in a temp folder, so with BLOODTOWER_HOME unset it is scratch space.
    assert.equal(editFrom(step, theirs), ALLOWED);
    assert.equal(editFrom(step, theirs, { BLOODTOWER_HOME: "  " }), ALLOWED);
    assert.equal(editFrom(step, theirs, { BLOODTOWER_HOME: btHome }), BLOCKED);
    assert.equal(editFrom(step, theirs, { BLOODTOWER_HOME: `${btHome}/` }), BLOCKED);
  });
});
