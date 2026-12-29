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
    const result = run("pack check", { PATH, PACK_DIR: "/p a", BASE_DIR: "", ...vars });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split("\n").slice(1);
  };

  it("compile a push in dev mode, where a file not yet there is a warning", () => {
    assert.deepEqual(args({ EVENT: "push", BASE_DIR: "/b" }), [
      ...["/p a", "--base", "/b", "--drafts"],
    ]);
  });

  it("are the release check on a pull request", () => {
    assert.deepEqual(args({ EVENT: "pull_request" }), ["/p a"]);
  });

  it("fail the job when the check fails", () => {
    program("pnpm", "exit 1");
    assert.equal(run("pack check", { PATH, PACK_DIR: "p", BASE_DIR: "", EVENT: "push" }).status, 1);
  });
});
