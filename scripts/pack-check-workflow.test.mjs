// The reusable pack check (#1358): its own shell steps, run as they stand in the workflow, and which
// version a push is compared with.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { sinceCommit } from "./pack-check-since.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const workflow = readFileSync(join(ROOT, ".github/workflows/pack-check.yml"), "utf8");
const work = mkdtempSync(join(tmpdir(), "pack-check-workflow-"));
after(() => rmSync(work, { recursive: true, force: true }));
// A commit hook's GIT_* variables would point git at this repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/.test(name)));
Object.assign(env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });

/** The `run: |` text of a step. */
const script = (step) => {
  const [, after] = workflow.split(`      - name: ${step}\n`);
  assert.ok(after, `no step "${step}"`);
  const lines = after.split("        run: |\n")[1].split("\n");
  const end = lines.findIndex((line) => line !== "" && !line.startsWith("          "));
  return lines
    .slice(0, end === -1 ? undefined : end)
    .map((line) => line.slice(10))
    .join("\n");
};
let count = 0;
const run = (step, vars, cwd = work) => {
  const output = join(work, `output-${++count}`);
  writeFileSync(output, "");
  const result = spawnSync("bash", ["-c", script(step)], {
    cwd,
    encoding: "utf8",
    env: { ...env, GITHUB_OUTPUT: output, ...vars },
  });
  return { ...result, output: readFileSync(output, "utf8") };
};
const bin = join(work, "bin");
mkdirSync(bin);
const program = (name, body) => {
  writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
};
const PATH = `${bin}:${process.env.PATH}`;
const sha = "a".repeat(40);

describe("the refs of a pack check", () => {
  const refs = (bloodtower, repository, base) =>
    run("refs", { BLOODTOWER_REF: bloodtower, BASE_REPOSITORY: repository, BASE_REF: base });

  it("are main when they are left out, or a full SHA", () => {
    assert.equal(refs("", "", "").output, "bloodtower=main\nbase=main\n");
    assert.equal(refs(sha, "o/base", sha).output, `bloodtower=${sha}\nbase=${sha}\n`);
    assert.equal(refs("", "o/base", "").status, 0);
  });

  it("are refused when they are anything else", () => {
    for (const args of [
      ["main", "", ""],
      ["abc123", "", ""],
      ["", "o/base", "main"],
      ["", "", sha],
    ]) {
      const result = refs(...args);
      assert.equal(result.status, 1, args.join(","));
      assert.match(result.stdout, /::error::/);
      assert.equal(result.output, "");
    }
  });
});

describe("the arguments of a pack check", () => {
  const args = (vars) => {
    program("pnpm", 'printf "%s\\n" "$@"');
    const result = run("pack check", { PATH, PACK_DIR: "/p a", BASE_DIR: "", SINCE: "", ...vars });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split("\n").slice(1);
  };

  it("let drafts through on a push, and compare it with an earlier version", () => {
    assert.deepEqual(args({ EVENT: "push", SINCE: sha, BASE_DIR: "/b" }), [
      ...["/p a", "--base", "/b", "--drafts", "--since", sha],
    ]);
    assert.deepEqual(args({ EVENT: "push" }), ["/p a", "--drafts"]);
  });

  it("are the release check on a pull request", () => {
    assert.deepEqual(args({ EVENT: "pull_request" }), ["/p a"]);
  });

  it("fail the job when the check fails", () => {
    program("pnpm", "exit 1");
    assert.equal(
      run("pack check", { PATH, PACK_DIR: "p", BASE_DIR: "", EVENT: "push", SINCE: "" }).status,
      1,
    );
  });
});

describe("what a push is compared with", () => {
  const good = (headSha, more = {}) => ({
    headSha,
    headBranch: "main",
    event: "push",
    conclusion: "success",
    ...more,
  });
  const [a, b, c] = ["a", "b", "c"].map((letter) => letter.repeat(40));
  const distance = (commit) => ({ [a]: 0, [b]: 1, [c]: 5 })[commit];

  it("is the nearest version under it whose check passed", () => {
    const runs = [good("f".repeat(40)), good(a), good(c), good(b)];
    assert.equal(sinceCommit({ runs, before: "", distance }).commit, b);
  });

  it("is never one of another branch or event, or one that failed", () => {
    const runs = [
      good(b, { conclusion: "failure" }),
      good(b, { headBranch: "try" }),
      good(b, { event: "pull_request" }),
      good(c),
    ];
    assert.equal(sinceCommit({ runs, before: b, distance }).commit, c);
  });

  it("is the version before the push while none has passed, and nothing at the first one", () => {
    assert.equal(sinceCommit({ runs: [], before: b, distance }).commit, b);
    assert.equal(sinceCommit({ runs: [], before: "0".repeat(40), distance }).commit, "");
  });

  // The whole step, with the real pack check, over three pushes.
  it("keeps a picture with no status failing until it has one", () => {
    const repo = join(work, "pack");
    mkdirSync(join(repo, ".pack-check"), { recursive: true });
    symlinkSync(ROOT, join(repo, ".pack-check/bloodtower"));
    const git = (...args) =>
      execFileSync(
        "git",
        ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
        {
          encoding: "utf8",
          env,
        },
      ).trim();
    git("init", "-q", "-b", "main");
    writeFileSync(join(repo, ".gitignore"), ".pack-check\n");
    const pack = {
      format: "pack-v3",
      kind: "base",
      id: "base",
      version: "1.0.0",
      name: "Base",
      characters: {},
      assets: { hall: { type: "atomic", kind: "image", file: "hall.png", status: "final" } },
      quests: {},
    };
    const image = readFileSync(join(ROOT, "packs/fixture/base/assets/por.narrator.png"));
    writeFileSync(join(repo, "hall.png"), image);
    const commit = () => {
      writeFileSync(join(repo, "pack.json"), JSON.stringify(pack));
      git("add", "-A");
      git("commit", "-q", "-m", "a push");
      return git("rev-parse", "HEAD");
    };
    const passed = [];
    const push = (before) => {
      program("gh", `cat "${join(work, "runs.json")}"`);
      writeFileSync(join(work, "runs.json"), JSON.stringify(passed.map((at) => good(at))));
      const vars = { PATH, PACK_REPO: repo, GITHUB_REPOSITORY: "o/p", CHECK_WORKFLOW: "check" };
      const since = run("what a push is compared with", { ...vars, BEFORE: before }, repo);
      assert.equal(since.status, 0, since.stderr);
      const SINCE = since.output.trim().replace("commit=", "");
      const at = git("rev-parse", "HEAD");
      const result = spawnSync(
        "node",
        [join(ROOT, "scripts/pack-check.mjs"), repo, "--drafts", "--since", SINCE],
        { cwd: ROOT, encoding: "utf8", env },
      );
      if (result.status === 0) passed.unshift(at);
      return result;
    };
    const first = commit();
    pack.assets.door = { type: "atomic", kind: "image", file: "door.png", status: "draft" };
    writeFileSync(join(repo, "door.png"), Buffer.concat([image, Buffer.from("door")]));
    const second = commit();
    assert.equal(push(first).status, 0, "a draft passes");
    delete pack.assets.door.status;
    const third = commit();
    const refused = push(second);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /door/);
    pack.name = "Another name";
    const fourth = commit();
    assert.equal(push(third).status, 1, "a correct push after it does not hide it");
    pack.assets.door.status = "final";
    commit();
    const last = push(fourth);
    assert.equal(last.status, 0, last.stderr);
    assert.match(last.stdout, /final .*door/);
  });

  it("fails when the runs cannot be read", () => {
    program("gh", "echo no >&2; exit 4");
    const repo = join(work, "pack");
    const vars = { PATH, PACK_REPO: repo, GITHUB_REPOSITORY: "o/p", CHECK_WORKFLOW: "check" };
    const result = run("what a push is compared with", { ...vars, BEFORE: "" }, repo);
    assert.notEqual(result.status, 0);
  });
});
