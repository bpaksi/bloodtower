// Tests the hook configs (.claude/settings.json and .agents/hooks.json), the guard list they share
// (guards.json), the run-guards.mjs adapter, protect-env.mjs and format.mjs.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { guardsForClass, translatePayload } from "./run-guards.mjs";

// Git sets GIT_DIR and GIT_INDEX_FILE when it runs a hook; clear them so temp repos work in pre-commit.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}

const HOOKS = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HOOKS, "../..");
const RUN_GUARDS = join(HOOKS, "run-guards.mjs");
const FORMAT = join(HOOKS, "format.mjs");
const PINS = JSON.parse(readFileSync(join(REPO, "scripts/pinned-versions.json"), "utf8"));

const runGuards = (guards, payload) => {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const res = spawnSync(process.execPath, [RUN_GUARDS, ...guards], {
    input: raw,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `adapter must exit 0, stderr: ${res.stderr}`);
  return JSON.parse(res.stdout);
};

const call = (name, args, cwd = REPO) => ({
  hookEventName: "PreToolUse",
  cwd,
  workspacePaths: [cwd],
  toolCall: { id: "toolu_test", name, args },
});

let tmp;
let onMain;
let onFeature;
let fixCommitted;
let stepWorktree;

const gitIn = (dir, ...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    stdio: "ignore",
  });

const makeRepo = (name, branch, extraCommits = 0) => {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  gitIn(dir, "init", "-q", "-b", "main");
  gitIn(dir, "commit", "-q", "--allow-empty", "-m", "init");
  writeFileSync(join(dir, "notes.txt"), "x\n");
  if (branch !== "main") gitIn(dir, "checkout", "-q", "-b", branch);
  for (let i = 0; i < extraCommits; i++) gitIn(dir, "commit", "-q", "--allow-empty", "-m", "c");
  return dir;
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "dark-tower-agy-hooks-"));
  onMain = makeRepo("main", "main");
  onFeature = makeRepo("feature", "feat/app-thing");
  fixCommitted = makeRepo("fix-committed", "fix/app-bug", 1);
  stepWorktree = join(tmp, "BloodTower-work", "feat", "app-step");
  gitIn(onMain, "worktree", "add", "-q", "-b", "feat/app-step", stepWorktree, "main");
  writeFileSync(join(stepWorktree, ".wt.json"), JSON.stringify({ ports: { dev: 4757 } }));
});

after(() => rmSync(tmp, { recursive: true, force: true }));

// Tool classes, and the tools of each vendor that fall in each class.
const CLASSES = ["read", "write", "shell"];
const CLAUDE_TOOLS = {
  read: ["Read"],
  write: ["Edit", "Write", "MultiEdit", "NotebookEdit"],
  shell: ["Bash"],
};
const AGY_TOOLS = {
  read: ["read_file", "view_file"],
  write: [
    "write_file",
    "edit_file",
    "write_to_file",
    "replace_file_content",
    "multi_replace_file_content",
  ],
  shell: ["run_command"],
};
const GUARD_NAMES = Object.keys(
  JSON.parse(readFileSync(join(HOOKS, "guards.json"), "utf8")).guards,
);

const claudePre = () =>
  JSON.parse(readFileSync(join(REPO, ".claude/settings.json"), "utf8")).hooks.PreToolUse;
const agyPre = () =>
  JSON.parse(readFileSync(join(REPO, ".agents/hooks.json"), "utf8"))["bloodtower-guards"]
    .PreToolUse;

/** The commands a config runs before `tool`. */
const commandsFor = (groups, tool) =>
  groups
    .filter((group) => group.matcher.split("|").includes(tool))
    .flatMap((group) => group.hooks.map((hook) => hook.command));

const CLASS_ARG = /run-guards\.mjs"\s+([a-z]+)/;

/** The guards a config runs before `tool`, read through the class each command passes. */
const guardSetFor = (groups, tool) => {
  const guards = new Set();
  for (const command of commandsFor(groups, tool)) {
    const match = command.match(CLASS_ARG);
    assert.ok(match, `${tool}: ${command} does not call run-guards.mjs with a class`);
    for (const guard of guardsForClass(match[1])) guards.add(guard);
  }
  return guards;
};

/** Runs a config command through a shell in `cwd`, feeding it `payload`. */
const runCommand = (command, payload, cwd) =>
  spawnSync("sh", ["-c", command], { cwd, input: JSON.stringify(payload), encoding: "utf8" });

const claudeDecision = (command, payload, cwd) => {
  const res = runCommand(command, payload, cwd);
  if (res.status === 0) return "allow";
  if (res.status === 2) return "deny";
  assert.fail(`claude hook exited ${res.status}, stderr: ${res.stderr}`);
};

const agyDecision = (command, payload, cwd) => {
  const res = runCommand(command, payload, cwd);
  assert.equal(res.status, 0, `antigravity hook exited ${res.status}, stderr: ${res.stderr}`);
  return JSON.parse(res.stdout).decision;
};

const claudeSample = {
  read: { tool_name: "Read", tool_input: { file_path: "README.md" } },
  write: { tool_name: "Write", tool_input: { file_path: "notes.md", content: "x" } },
  shell: { tool_name: "Bash", tool_input: { command: "ls" } },
};
const agySample = {
  read: ["read_file", { Path: "README.md" }],
  write: ["write_file", { Path: "notes.md", Content: "x" }],
  shell: ["run_command", { CommandLine: "ls" }],
};

describe("guards.json and the two hook configs", () => {
  it("both configs call run-guards.mjs with a tool class and name no guard", () => {
    const commands = [...claudePre(), ...agyPre()].flatMap((group) =>
      group.hooks.map((hook) => hook.command),
    );
    assert.ok(commands.length >= 6);
    for (const command of commands) {
      const match = command.match(CLASS_ARG);
      assert.ok(match, `${command} does not call run-guards.mjs with a class`);
      assert.ok(CLASSES.includes(match[1]), `${command} passes an unknown class`);
      for (const guard of GUARD_NAMES) {
        assert.ok(!command.includes(guard), `${command} names the guard ${guard}`);
      }
    }
  });

  it("runs the same guards through settings.json and hooks.json for every tool class", () => {
    for (const cls of CLASSES) {
      const expected = new Set(guardsForClass(cls));
      assert.ok(expected.size > 0, `${cls} has no guards`);
      for (const tool of CLAUDE_TOOLS[cls]) {
        assert.deepEqual(guardSetFor(claudePre(), tool), expected, `Claude ${tool} (${cls})`);
      }
      for (const tool of AGY_TOOLS[cls]) {
        assert.deepEqual(guardSetFor(agyPre(), tool), expected, `Antigravity ${tool} (${cls})`);
      }
    }
  });

  it("registers protect-env for Claude Read, Edit, Write and Bash", () => {
    for (const tool of ["Read", "Edit", "Write", "Bash"]) {
      assert.ok(guardSetFor(claudePre(), tool).has("protect-env"), tool);
    }
  });

  it("refuses an unknown class", () => {
    assert.throws(() => guardsForClass("network"), /network/);
  });
});

describe("the Claude config (.claude/settings.json)", () => {
  const command = (tool) => {
    const [first] = commandsFor(claudePre(), tool);
    assert.ok(first, `no Claude hook for ${tool}`);
    return first;
  };

  it("blocks a Bash call that appends to .env", () => {
    const res = runCommand(
      command("Bash"),
      {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        cwd: tmp,
        tool_input: { command: "echo X >> .env" },
      },
      REPO,
    );
    assert.equal(res.status, 2, `stderr: ${res.stderr}`);
    assert.match(res.stderr, /\.env/);
  });

  it("blocks reading and writing .env files", () => {
    const read = { tool_name: "Read", cwd: tmp, tool_input: { file_path: join(tmp, ".env") } };
    const write = {
      tool_name: "Write",
      cwd: tmp,
      tool_input: { file_path: join(tmp, ".env.local"), content: "KEY=1" },
    };
    assert.equal(claudeDecision(command("Read"), read, REPO), "deny");
    assert.equal(claudeDecision(command("Write"), write, REPO), "deny");
  });

  it("allows ordinary calls", () => {
    const bash = { tool_name: "Bash", cwd: onFeature, tool_input: { command: "git status" } };
    const read = { tool_name: "Read", cwd: onFeature, tool_input: { file_path: "notes.txt" } };
    assert.equal(claudeDecision(command("Bash"), bash, REPO), "allow");
    assert.equal(claudeDecision(command("Read"), read, REPO), "allow");
  });
});

// A throwaway checkout holding this run-guards.mjs and guards.json, plus stub guard files.
describe("a guard that is missing or crashes, under both configs", () => {
  const stubRepo = (name, stubs, { runGuards = true, guardList = true } = {}) => {
    const dir = makeRepo(name, "feat/app-thing");
    const hooks = join(dir, ".agents/hooks");
    mkdirSync(hooks, { recursive: true });
    if (runGuards) copyFileSync(RUN_GUARDS, join(hooks, "run-guards.mjs"));
    if (guardList) copyFileSync(join(HOOKS, "guards.json"), join(hooks, "guards.json"));
    for (const [guard, source] of Object.entries(stubs)) {
      writeFileSync(join(hooks, `${guard}.mjs`), source);
    }
    return dir;
  };
  const allStubs = (source) => Object.fromEntries(GUARD_NAMES.map((guard) => [guard, source]));

  const decisions = (dir) => {
    const out = [];
    for (const cls of CLASSES) {
      const [claudeCommand] = commandsFor(claudePre(), CLAUDE_TOOLS[cls][0]);
      out.push(claudeDecision(claudeCommand, { ...claudeSample[cls], cwd: dir }, dir));
      const [agyCommand] = commandsFor(agyPre(), AGY_TOOLS[cls][0]);
      out.push(agyDecision(agyCommand, call(...agySample[cls], dir), dir));
    }
    return new Set(out);
  };

  it("allows when every guard allows", () => {
    assert.deepEqual(decisions(stubRepo("stub-ok", allStubs(""))), new Set(["allow"]));
  });

  it("denies when a listed guard file is missing", () => {
    const stubs = allStubs("");
    delete stubs["protect-env"];
    assert.deepEqual(decisions(stubRepo("stub-missing", stubs)), new Set(["deny"]));
  });

  it("denies when a guard crashes, cannot load, or exits non-zero", () => {
    for (const [name, source] of [
      ["stub-throw", 'throw new Error("boom");'],
      ["stub-syntax", "this is not javascript"],
      ["stub-import", 'import "./missing-lib.mjs";'],
      ["stub-exit", "process.exit(1);"],
    ]) {
      const stubs = { ...allStubs(""), "protect-env": source };
      assert.deepEqual(decisions(stubRepo(name, stubs)), new Set(["deny"]), name);
    }
  });

  it("denies when guards.json is missing", () => {
    const dir = stubRepo("stub-no-list", allStubs(""), { guardList: false });
    assert.deepEqual(decisions(dir), new Set(["deny"]));
  });

  it("blocks Claude calls in a checkout that has no run-guards.mjs", () => {
    const dir = stubRepo("stub-no-adapter", allStubs(""), { runGuards: false });
    for (const cls of CLASSES) {
      const [command] = commandsFor(claudePre(), CLAUDE_TOOLS[cls][0]);
      assert.equal(claudeDecision(command, { ...claudeSample[cls], cwd: dir }, dir), "deny", cls);
    }
  });
});

describe("Antigravity hooks.json config", () => {
  it("parses as valid JSON and registers PreToolUse and PostToolUse handlers", () => {
    const config = JSON.parse(readFileSync(join(REPO, ".agents/hooks.json"), "utf8"));
    assert.ok(Array.isArray(config["bloodtower-guards"].PreToolUse));
    assert.ok(Array.isArray(config["bloodtower-format"].PostToolUse));
  });

  // Antigravity does not document which folder a workspace hook starts in, so every configured
  // command must work from the repo root, from `.agents/` and from a subfolder. The commands use
  // `$(git rev-parse --show-toplevel)`, so they need a shell; there is no no-shell variant to run.
  it("launches every configured command from the repo root, .agents/ and apps/ with a JSON reply", () => {
    const config = JSON.parse(readFileSync(join(REPO, ".agents/hooks.json"), "utf8"));
    const sampleArgs = {
      read_file: { Path: "README.md" },
      write_file: { Path: "notes-from-hook-test.md", Content: "x" },
      run_command: { CommandLine: "git status" },
    };
    const commands = [];
    for (const [group, events] of Object.entries(config)) {
      for (const [event, entries] of Object.entries(events)) {
        for (const entry of entries) {
          const tool = entry.matcher.split("|")[0];
          for (const hook of entry.hooks) {
            commands.push({ group, event, tool, command: hook.command });
          }
        }
      }
    }
    assert.ok(commands.length >= 4, "hooks.json lists the four hook commands");

    for (const folder of [REPO, join(REPO, ".agents"), join(REPO, "apps")]) {
      for (const { group, event, tool, command } of commands) {
        const where = `${group} ${event} ${tool} from ${folder}: ${command}`;
        const res = spawnSync("sh", ["-c", command], {
          cwd: folder,
          input: JSON.stringify(call(tool, sampleArgs[tool] ?? {}, folder)),
          encoding: "utf8",
        });
        assert.equal(res.status, 0, `${where} exited ${res.status}, stderr: ${res.stderr}`);
        assert.ok(res.stdout.trim(), `${where} printed nothing`);
        const out = JSON.parse(res.stdout);
        if (event === "PreToolUse") {
          assert.ok(["allow", "deny"].includes(out.decision), `${where} printed ${res.stdout}`);
        } else {
          assert.equal(typeof out, "object", `${where} printed ${res.stdout}`);
        }
      }
    }
  });
});

describe("translatePayload", () => {
  it("translates run_command, read_file, write_file, edit_file, and IDE/CLI file tools", () => {
    assert.deepEqual(translatePayload(call("run_command", { CommandLine: "git status" })), {
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: "git status" },
    });
    assert.deepEqual(translatePayload(call("read_file", { Path: "/a/.env" })), {
      tool_name: "Read",
      cwd: REPO,
      tool_input: { file_path: "/a/.env" },
    });
    assert.deepEqual(translatePayload(call("view_file", { AbsolutePath: "/a/.env.local" })), {
      tool_name: "Read",
      cwd: REPO,
      tool_input: { file_path: "/a/.env.local" },
    });
    assert.deepEqual(
      translatePayload(call("edit_file", { Path: "/a/x.ts", Target: "a", Replacement: "b" })),
      {
        tool_name: "Edit",
        cwd: REPO,
        tool_input: { file_path: "/a/x.ts", old_string: "a", new_string: "b", replace_all: true },
      },
    );
    assert.deepEqual(
      translatePayload(
        call("multi_replace_file_content", {
          TargetFile: "/a/x.ts",
          ReplacementChunks: [
            { TargetContent: "x", ReplacementContent: "y", AllowMultiple: false },
          ],
        }),
      ),
      {
        tool_name: "MultiEdit",
        cwd: REPO,
        tool_input: {
          file_path: "/a/x.ts",
          edits: [{ old_string: "x", new_string: "y", replace_all: false }],
        },
      },
    );
  });
});

describe("protect-env", () => {
  it("denies reading or editing .env* files across Antigravity tools", () => {
    for (const payload of [
      call("read_file", { Path: ".env" }),
      call("view_file", { AbsolutePath: join(REPO, "apps/bloodtower/.env.local") }),
      call("write_file", { Path: ".env.production", Content: "KEY=1" }),
      call("edit_file", { Path: ".env", Target: "a", Replacement: "b" }),
      call("run_command", { CommandLine: "echo KEY=1 > .env.local" }),
    ]) {
      const out = runGuards(["protect-env"], payload);
      assert.equal(out.decision, "deny", JSON.stringify(payload));
      assert.match(out.reason, /\.env/);
    }
  });

  it("allows normal files whose names merely contain env", () => {
    for (const payload of [
      call("read_file", { Path: "src/env.ts" }),
      call("edit_file", { Path: "next-env.d.ts", Target: "a", Replacement: "b" }),
      call("run_command", { CommandLine: "echo ok > notes.txt" }),
    ]) {
      assert.equal(runGuards(["protect-env"], payload).decision, "allow");
    }
  });
});

describe("shared guards via run-guards.mjs", () => {
  it("enforces protect-intent on edit_file, write_file, and run_command", () => {
    assert.equal(
      runGuards(["protect-intent"], call("edit_file", { Path: "apps/bloodtower/intent/0001.md" }))
        .decision,
      "deny",
    );
    assert.equal(
      runGuards(["protect-intent"], call("run_command", { CommandLine: "rm -rf apps/bloodtower" }))
        .decision,
      "deny",
    );
    assert.equal(
      runGuards(["protect-intent"], call("edit_file", { Path: "apps/bloodtower/spec.md" }))
        .decision,
      "allow",
    );
  });

  it("enforces no-main-commit on run_command", () => {
    assert.equal(
      runGuards(
        ["no-main-commit"],
        call("run_command", { CommandLine: 'git commit -m "x"' }, onMain),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["no-main-commit"],
        call("run_command", { CommandLine: 'git commit --no-verify -m "x"' }, onFeature),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["no-main-commit"],
        call("run_command", { CommandLine: 'git commit -m "x"' }, onFeature),
      ).decision,
      "allow",
    );
  });

  it("enforces pr-body-guard on run_command: gh pr create needs a filled For Bob section", () => {
    const filled = [
      "Closes #1",
      "",
      "## For Bob",
      "Decision asked: merge",
      "Time needed: ~5 min",
      "Already proven by CI (skip these): unit tests",
      "Try it: n/a (CI only)",
      "Look closely at: the hook paths",
      "Screenshots: none (no UI)",
      "",
    ].join("\n");
    const create = (text) => `gh pr create --title x --body "${text}"`;
    const decision = (CommandLine) =>
      runGuards(["pr-body-guard"], call("run_command", { CommandLine })).decision;

    assert.equal(decision(create("Closes #1\n\n## Summary\nx")), "deny");
    assert.equal(decision("gh pr create --fill"), "deny");
    assert.equal(decision(create(filled)), "allow");
    assert.equal(decision("gh pr view 12"), "allow");
  });

  it("registers pr-body-guard on run_command in hooks.json and on Bash in settings.json", () => {
    assert.ok(guardSetFor(agyPre(), "run_command").has("pr-body-guard"));
    assert.ok(guardSetFor(claudePre(), "Bash").has("pr-body-guard"));
  });

  it("enforces pin-guard on edit_file, write_file (including Append), and run_command", () => {
    const pkgPath = join(tmp, "package.json");
    const [pinnedName, pinnedVersion] = Object.entries(PINS)[0];
    writeFileSync(pkgPath, JSON.stringify({ dependencies: { [pinnedName]: pinnedVersion } }));

    assert.equal(
      runGuards(
        ["pin-guard"],
        call("edit_file", { Path: pkgPath, Target: pinnedVersion, Replacement: "9.9.9" }),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["pin-guard"],
        call("write_file", {
          Path: pkgPath,
          Content: `,"${pinnedName}": "9.9.9"`,
          Append: true,
        }),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["pin-guard"],
        call("run_command", { CommandLine: `pnpm add ${pinnedName}@latest` }),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["pin-guard"],
        call("write_file", {
          Path: pkgPath,
          Content: JSON.stringify({ dependencies: { [pinnedName]: pinnedVersion } }),
        }),
      ).decision,
      "allow",
    );
  });

  it("enforces test-lock on fix/* branches while allowing .fails removal via edit_file", () => {
    const testPath = join(fixCommitted, "sample.test.ts");
    writeFileSync(testPath, 'it.fails("repro", () => {});\n');

    assert.equal(
      runGuards(
        ["test-lock"],
        call(
          "edit_file",
          { Path: testPath, Target: "repro", Replacement: "changed" },
          fixCommitted,
        ),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["test-lock"],
        call(
          "edit_file",
          { Path: testPath, Target: "it.fails(", Replacement: "it(" },
          fixCommitted,
        ),
      ).decision,
      "allow",
    );
  });

  it("enforces worktree-guard inside a .wt.json worktree", () => {
    assert.equal(
      runGuards(
        ["worktree-guard"],
        call("write_file", { Path: join(onMain, "outside.ts"), Content: "x" }, stepWorktree),
      ).decision,
      "deny",
    );
    assert.equal(
      runGuards(
        ["worktree-guard"],
        call("write_file", { Path: join(stepWorktree, "inside.ts"), Content: "x" }, stepWorktree),
      ).decision,
      "allow",
    );
    assert.equal(
      runGuards(
        ["worktree-guard"],
        call("write_file", { Path: join(tmpdir(), "scratch.txt"), Content: "x" }, stepWorktree),
      ).decision,
      "allow",
    );
  });

  it("fails closed on malformed input, missing guards, or unsupported tools", () => {
    assert.equal(runGuards(["protect-env"], "{not-json").decision, "deny");
    assert.equal(runGuards([], call("run_command", { CommandLine: "echo hi" })).decision, "deny");
    assert.equal(
      runGuards(["nonexistent-guard"], call("run_command", { CommandLine: "echo hi" })).decision,
      "deny",
    );
    assert.equal(
      runGuards(["protect-env"], call("unknown_tool", { Path: "foo.ts" })).decision,
      "deny",
    );
  });
});

describe("PostToolUse format.mjs", () => {
  it("outputs {} and formats a supported file without failing on missing files", () => {
    const file = join(tmp, "unformatted.json");
    writeFileSync(file, '{"a":1,"b":2}\n');

    const res = spawnSync(process.execPath, [FORMAT], {
      input: JSON.stringify({
        hookEventName: "PostToolUse",
        cwd: REPO,
        toolCall: { id: "toolu_fmt", name: "write_file", args: { Path: file } },
      }),
      encoding: "utf8",
    });
    assert.equal(res.status, 0);
    assert.deepEqual(JSON.parse(res.stdout), {});

    const missing = spawnSync(process.execPath, [FORMAT], {
      input: JSON.stringify({
        hookEventName: "PostToolUse",
        cwd: REPO,
        toolCall: { id: "toolu_fmt2", name: "write_file", args: { Path: join(tmp, "nope.ts") } },
      }),
      encoding: "utf8",
    });
    assert.equal(missing.status, 0);
    assert.deepEqual(JSON.parse(missing.stdout), {});
  });

  it("is the only formatter: format.sh is gone and the Claude config runs format.mjs", () => {
    assert.ok(!existsSync(join(HOOKS, "format.sh")), "format.sh still exists");
    const settings = JSON.parse(readFileSync(join(REPO, ".claude/settings.json"), "utf8"));
    const commands = settings.hooks.PostToolUse.flatMap((group) =>
      group.hooks.map((hook) => hook.command),
    );
    assert.ok(commands.length > 0);
    for (const command of commands) assert.match(command, /\/\.agents\/hooks\/format\.mjs"/);

    const file = join(tmp, "claude-format.json");
    writeFileSync(file, '{"a":1}\n');
    const res = runCommand(
      commands[0],
      {
        hook_event_name: "PostToolUse",
        tool_name: "Write",
        cwd: REPO,
        tool_input: { file_path: file },
      },
      REPO,
    );
    assert.equal(res.status, 0, `stderr: ${res.stderr}`);
    assert.deepEqual(JSON.parse(res.stdout), {});
  });
});
