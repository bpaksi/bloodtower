// no-agent-merge (issue #977): inside an agent session, no merging a PR and no forced push or push
// to main. Outside one (no CLAUDECODE, ANTIGRAVITY_AGENT or ANTIGRAVITY_CONVERSATION_ID) it allows all.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// The pre-commit hook runs these tests with GIT_DIR set; the guard's git calls must not follow it.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_") || name === "BLOODTOWER_HOME") delete process.env[name];
}

const HOOKS = dirname(fileURLToPath(import.meta.url));
const BLOCKED = 2;
const ALLOWED = 0;
const AGENT_VARS = ["CLAUDECODE", "ANTIGRAVITY_AGENT", "ANTIGRAVITY_CONVERSATION_ID"];

let tmp;
let onMain;
let onBranch;

const gitIn = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });
const makeRepo = (name, branch) => {
  const dir = join(tmp, name);
  mkdirSync(dir);
  gitIn(dir, "init", "-q", "-b", "main");
  gitIn(dir, "commit", "-q", "--allow-empty", "-m", "init");
  if (branch !== "main") gitIn(dir, "checkout", "-q", "-b", branch);
  return dir;
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "no-agent-merge-"));
  onMain = makeRepo("main", "main");
  onBranch = makeRepo("branch", "plan/12-example");
});
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Runs the guard on a shell command. `agent` names the agent variable to set, or none. */
const guard = (command, { cwd = onBranch, agent = "CLAUDECODE" } = {}) => {
  const env = { ...process.env };
  for (const name of AGENT_VARS) delete env[name];
  if (agent) env[agent] = "1";
  return spawnSync(process.execPath, [join(HOOKS, "no-agent-merge.mjs")], {
    input: JSON.stringify({ tool_name: "Bash", cwd, tool_input: { command } }),
    encoding: "utf8",
    env,
  });
};
const status = (command, options) => guard(command, options).status;

const expectAll = (expected, commands, options) => {
  for (const command of commands) {
    it(`${expected === BLOCKED ? "blocks" : "allows"}: ${command.replaceAll("\n", "\\n")}`, () => {
      assert.equal(status(command, options), expected);
    });
  }
};

describe("no-agent-merge in an agent session", () => {
  describe("merging a pull request", () => {
    expectAll(BLOCKED, [
      "gh pr merge 12",
      "gh pr merge 12 --squash --auto",
      "gh -R bpaksi/bloodtower pr merge 12",
      "gh pr merge --repo bpaksi/bloodtower 12",
      "gh api -X PUT repos/bpaksi/bloodtower/pulls/12/merge",
      "gh api repos/bpaksi/bloodtower/pulls/12/merge",
      "gh api 'repos/bpaksi/bloodtower/pulls/12/merge?x=1' -X PUT",
      "gh api --method PUT /repos/bpaksi/bloodtower/pulls/12/merge -f merge_method=squash",
      "gh api repos/bpaksi/bloodtower/merges -f base=main -f head=plan/12-example",
      `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      `gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      "pnpm check && gh pr merge 12",
      `bash -c "gh pr merge 12"`,
      "/usr/bin/gh pr merge 12",
    ]);
  });

  describe("forced pushes and pushes to main", () => {
    expectAll(BLOCKED, [
      "git push --force origin plan/12-example",
      "git push -f origin plan/12-example",
      "git push -uf origin plan/12-example",
      "git push --force-with-lease origin plan/12-example",
      "git push --force-with-lease=plan/12-example:abc123 origin plan/12-example",
      "git push --force-if-includes origin plan/12-example",
      "git push --mirror origin",
      "git push --all origin",
      "git push origin +plan/12-example",
      "git push origin +HEAD:plan/12-example",
      "git push origin main",
      "git push origin HEAD:main",
      "git push origin plan/12-example:refs/heads/main",
      "git push origin :main",
      "git push origin --delete main",
      "git -C . push origin main",
      `sh -c "git push --force origin plan/12-example"`,
    ]);

    it("blocks a bare git push from a checkout on main", () => {
      assert.equal(status("git push", { cwd: onMain }), BLOCKED);
      assert.equal(status("git push origin HEAD", { cwd: onMain }), BLOCKED);
      assert.equal(status("git push -u origin", { cwd: onMain }), BLOCKED);
    });

    it("says why, and names the rule", () => {
      const res = guard("git push --force origin plan/12-example");
      assert.equal(res.status, BLOCKED);
      assert.match(res.stderr, /force/);
      assert.match(res.stderr, /AGENTS\.md/);
    });
  });

  describe("what agents still do", () => {
    expectAll(ALLOWED, [
      "git push -u origin plan/12-example",
      "git push origin plan/12-example",
      "git push",
      "git push origin HEAD",
      "git push -o ci.skip origin plan/12-example",
      "git push --repo origin plan/12-example",
      "git push origin --delete plan/old",
      "plan-push",
      "gh pr create --title x --body-file /tmp/body.md",
      "gh pr view 12 --json mergeable",
      "gh pr checks 12",
      "gh pr list --search merged",
      "gh api repos/bpaksi/bloodtower/pulls/12",
      "gh api repos/bpaksi/bloodtower/pulls/12/files",
      `gh api graphql -f query='query { repository(owner: "a", name: "b") { id } }'`,
      'git commit -m "docs: agents never run gh pr merge or git push --force to main"',
      `git commit -m 'chore: block "git push -f" and +refspecs'`,
      'echo "gh pr merge 12"',
      "git log --grep merge",
      "git merge-base --is-ancestor main HEAD",
      "git fetch origin main",
      "git pull origin main",
      "grep -rn 'gh pr merge' docs",
    ]);
  });
});

describe("no-agent-merge outside an agent session", () => {
  for (const command of [
    "gh pr merge 12 --squash",
    "git push --force origin plan/12-example",
    "git push origin main",
  ]) {
    it(`allows: ${command}`, () => {
      assert.equal(status(command, { agent: null }), ALLOWED);
    });
  }

  it("treats each agent variable as a session", () => {
    for (const agent of AGENT_VARS) {
      assert.equal(status("gh pr merge 12", { agent }), BLOCKED, agent);
    }
  });
});
