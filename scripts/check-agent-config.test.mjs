import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { checkAgentConfig, githubSlug } from "./check-agent-config.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Git must never see the commit hook's GIT_DIR or GIT_INDEX_FILE, or a fixture could write to the real repo. */
const cleanEnv = () => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_") || key === "BLOODTOWER_HOME") delete env[key];
  }
  return env;
};

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: cleanEnv(), stdio: "pipe" });

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A small repo that passes the check, with `files` (path -> text) written over it. */
const fixture = (files = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-config-"));
  made.push(dir);
  git(dir, "init", "-q");
  const base = {
    "AGENTS.md": "# Agents\n\n## Rules\n\nSee [docs](docs/sdlc.md#process) and [rules](#rules).\n",
    "CLAUDE.md": "# Claude\n",
    "GEMINI.md": "# Gemini\n",
    "README.md": "# Readme\n",
    "REVIEW.md": "# Review\n",
    "docs/review-a.md": "# Review A\n",
    ".gitignore":
      "node_modules/\napps/*/assets/inbox/\napps/real/data/\npacks/**/assets/index.json\n",
    "apps/real/README.md": "# Real\n",
    "docs/sdlc.md": "# SDLC\n\n## Process\n\nText.\n",
    ".agents/skills/demo/SKILL.md": "# Demo\n\nSee `docs/sdlc.md`.\n",
  };
  for (const [path, text] of Object.entries({ ...base, ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

/** Fixtures run with no known exceptions, so every rule is live. */
const run = (dir) => checkAgentConfig(dir, { exceptions: [] });
const problemsOf = (dir) => run(dir).problems.join("\n");

describe("check-agent-config on the repo", () => {
  it("passes on the current tree", () => {
    const result = checkAgentConfig(repoRoot);
    assert.deepEqual(result.problems, []);
    assert.equal(result.ok, true);
  });
});

describe("check-agent-config on fixtures", () => {
  it("passes a clean fixture", () => {
    assert.deepEqual(run(fixture()).problems, []);
  });

  it("hides a problem a known exception names, and reports an exception that matches nothing", () => {
    const dir = fixture({ "AGENTS.md": "# A\n\nSee [gone](docs/missing.md).\n" });
    const known = { pattern: /missing\.md/, why: "test" };
    assert.deepEqual(checkAgentConfig(dir, { exceptions: [known] }).problems, []);
    const stale = checkAgentConfig(fixture(), { exceptions: [known] });
    assert.equal(stale.ok, false);
    assert.match(stale.problems.join("\n"), /stale exception/);
  });

  it("fails on a link to a path that does not exist", () => {
    const dir = fixture({ "AGENTS.md": "# A\n\nSee [gone](docs/missing.md).\n" });
    assert.match(problemsOf(dir), /AGENTS\.md.*docs\/missing\.md/);
  });

  it("fails on a backticked repo path that does not exist", () => {
    const dir = fixture({ "CLAUDE.md": "# C\n\nRun `scripts/nope.mjs`.\n" });
    assert.match(problemsOf(dir), /CLAUDE\.md.*scripts\/nope\.mjs/);
  });

  it("fails on an anchor no heading matches, in another file and in the same file", () => {
    const other = fixture({ "AGENTS.md": "# A\n\n[x](docs/sdlc.md#nope)\n" });
    assert.match(problemsOf(other), /#nope/);
    const same = fixture({ "AGENTS.md": "# A\n\n[x](#nope)\n" });
    assert.match(problemsOf(same), /#nope/);
  });

  it("fails on a dangling symlink under .claude/", () => {
    const dir = fixture();
    mkdirSync(join(dir, ".claude"), { recursive: true });
    symlinkSync("../.agents/nothing", join(dir, ".claude/skills"));
    assert.match(problemsOf(dir), /\.claude\/skills.*dangling symlink/);
  });

  it("fails on a SKILL.md over 24,000 bytes or 800 lines", () => {
    const bytes = fixture({ ".agents/skills/big/SKILL.md": `# Big\n\n${"x".repeat(24_001)}\n` });
    assert.match(problemsOf(bytes), /big\/SKILL\.md.*bytes/);
    const lines = fixture({ ".agents/skills/long/SKILL.md": `# Long\n${"\n".repeat(800)}` });
    assert.match(problemsOf(lines), /long\/SKILL\.md.*lines/);
  });

  it("fails on a tracked packs/*/assets/index.json", () => {
    const dir = fixture({ "packs/base/assets/index.json": "{}" });
    git(dir, "add", "-f", "packs/base/assets/index.json");
    assert.match(problemsOf(dir), /packs\/base\/assets\/index\.json.*tracked/);
  });

  it("fails on a tracked index.json at any depth under packs/", () => {
    const dir = fixture({ "packs/fixture/story/assets/index.json": "{}" });
    git(dir, "add", "-f", "packs/fixture/story/assets/index.json");
    assert.match(problemsOf(dir), /packs\/fixture\/story\/assets\/index\.json.*tracked/);
  });

  it("fails when .gitignore names an apps/<x>/ folder that does not exist", () => {
    const dir = fixture({
      ".gitignore": "apps/*/assets/inbox/\napps/real/data/\napps/gone/data/\n",
    });
    const problems = problemsOf(dir);
    assert.match(problems, /\.gitignore.*apps\/gone\//);
    assert.doesNotMatch(problems, /apps\/real|apps\/\*/);
  });

  it("fails when a stray backtick would hide a bad link on a later line", () => {
    const dir = fixture({
      "AGENTS.md": "# A\n\nOne stray ` tick.\n\n[gone](docs/missing.md)\n\nAnother ` tick.\n",
    });
    assert.match(problemsOf(dir), /docs\/missing\.md/);
  });

  it("fails when a listed doc or a skill's SKILL.md is missing", () => {
    const doc = fixture();
    rmSync(join(doc, "REVIEW.md"));
    assert.match(problemsOf(doc), /REVIEW\.md.*missing/);
    const skill = fixture();
    mkdirSync(join(skill, ".agents/skills/empty"), { recursive: true });
    assert.match(problemsOf(skill), /skills\/empty\/SKILL\.md.*missing/);
  });

  it("ignores an untracked index.json", () => {
    const dir = fixture({ "packs/base/assets/index.json": "{}" });
    assert.deepEqual(run(dir).problems, []);
  });

  it("does not read fenced code, URLs, mailto, placeholders or commands as links", () => {
    const dir = fixture({
      "AGENTS.md": [
        "# A",
        "",
        "```sh",
        "[x](docs/in-fence.md) `scripts/in-fence.mjs`",
        "```",
        "",
        "[web](https://example.com/a.md) [mail](mailto:a@b.c)",
        "Use `docs/<app>/x.md`, `pnpm check` and `git -C scripts`.",
      ].join("\n"),
    });
    assert.deepEqual(run(dir).problems, []);
  });
});

describe("githubSlug", () => {
  it("matches GitHub's heading slugs", () => {
    assert.equal(githubSlug("Where IDs live"), "where-ids-live");
    assert.equal(githubSlug("Review B and Low reviews (#696)"), "review-b-and-low-reviews-696");
    assert.equal(githubSlug("`merge:trial` tier"), "mergetrial-tier");
  });
});
