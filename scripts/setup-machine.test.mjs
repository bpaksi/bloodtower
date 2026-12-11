import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ENV_TEMPLATE,
  PACK_REPOS,
  parseArgs,
  REPOS,
  resolveRoot,
  setupMachine,
} from "./setup-machine.mjs";

// Git sets GIT_DIR and GIT_INDEX_FILE when it runs a hook, and the pre-commit hook runs these
// tests. Left in place they would point every fixture git call (and the command's own) at the
// real repo. A machine with BLOODTOWER_HOME set must not change what the tests see either.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("GIT_")) delete process.env[name];
}
delete process.env.BLOODTOWER_HOME;

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const fixturePacks = join(repoRoot, "packs", "fixture");
const script = fileURLToPath(new URL("./setup-machine.mjs", import.meta.url));

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

const scratch = mkdtempSync(join(tmpdir(), "setup-machine-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const freshDir = (name) => {
  const dir = join(scratch, `${name}-${++counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** The fixture pack folder each pack repo is seeded from. */
const PACK_SEED = {
  "bloodtower-pack-base": "base",
  "bloodtower-pack-ruined-keep": "story",
  "bloodtower-pack-dracula": "unready",
};

/**
 * Bare fixture remotes, one per repo the command clones. `seed(name, dir)` may change a repo's
 * first commit. Returns `remote(name)`, the URL the command clones from.
 */
const makeRemotes = ({ seed } = {}) => {
  const base = freshDir("remotes");
  for (const { name } of REPOS) {
    const work = join(base, "seed", name);
    mkdirSync(work, { recursive: true });
    git(work, "init", "--quiet", "-b", "main");
    if (PACK_SEED[name]) cpSync(join(fixturePacks, PACK_SEED[name]), work, { recursive: true });
    else writeFileSync(join(work, "README.md"), `# ${name}\n`);
    seed?.(name, work);
    git(work, "add", "-A");
    git(work, "commit", "--quiet", "-m", "seed");
    git(base, "clone", "--quiet", "--bare", work, join(base, `${name}.git`));
  }
  return { base, remote: (name) => join(base, `${name}.git`) };
};

/** Pushes one new commit to a fixture remote, from a throwaway clone. */
const pushNewCommit = (remotes, name) => {
  const work = join(freshDir("push"), name);
  git(dirname(work), "clone", "--quiet", remotes.remote(name), work);
  writeFileSync(join(work, "NEW.md"), "new\n");
  git(work, "add", "-A");
  git(work, "commit", "--quiet", "-m", "new");
  git(work, "push", "--quiet", "origin", "main");
  return git(work, "rev-parse", "HEAD");
};

const okProbe = (tool) => ({ node: "v24.0.0", pnpm: "10.30.1", "git-lfs": "git-lfs/3.6.0" })[tool];

/** Runs the command into `root` with fixture remotes and recording stubs. */
const run = async (root, remotes, options = {}) => {
  const lines = [];
  const calls = [];
  const result = await setupMachine({
    root,
    remote: remotes.remote,
    exec: (command, args, cwd) => {
      calls.push({ command, args, cwd });
      options.exec?.(command, args, cwd);
    },
    probe: options.probe ?? okProbe,
    portFree: options.portFree ?? (async () => true),
    selfRepo: options.selfRepo ?? repoRoot,
    dryRun: options.dryRun ?? false,
    log: (line) => lines.push(line),
  });
  return { ...result, lines, text: lines.join("\n"), calls };
};

const repoDir = (root, name) => join(root, REPOS.find((repo) => repo.name === name).dir);

/** Every file under `dir`, relative, with its bytes; empty when it does not exist. */
const tree = (dir) => {
  if (!existsSync(dir)) return {};
  const out = {};
  const walk = (folder) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(dir, path)] = readFileSync(path).toString("base64");
    }
  };
  walk(dir);
  return out;
};

/** HEAD and status of every repo, `packs/` and the env template under `root`. */
const snapshot = (root) => ({
  repos: Object.fromEntries(
    REPOS.map(({ name }) => {
      const dir = repoDir(root, name);
      if (!existsSync(join(dir, ".git"))) return [name, "absent"];
      return [
        name,
        {
          head: git(dir, "rev-parse", "HEAD"),
          status: git(dir, "status", "--porcelain", "--untracked-files=all"),
        },
      ];
    }),
  ),
  packs: tree(join(root, "packs")),
  env: existsSync(join(root, ENV_TEMPLATE)) ? readFileSync(join(root, ENV_TEMPLATE), "utf8") : null,
});

describe("parseArgs", () => {
  test("reads --root and --dry-run", () => {
    assert.deepEqual(parseArgs(["--root", "/x", "--dry-run"]), { root: "/x", dryRun: true });
    assert.deepEqual(parseArgs(["--", "--dry-run"]), { root: undefined, dryRun: true });
    assert.deepEqual(parseArgs([]), { root: undefined, dryRun: false });
  });

  test("refuses an unknown flag or a --root with no value", () => {
    assert.ok(parseArgs(["--root"]).error);
    assert.ok(parseArgs(["--nope"]).error);
  });
});

describe("resolveRoot", () => {
  const opts = { home: "/home/me", cwd: "/work/here" };

  test("--root wins over BLOODTOWER_HOME", () => {
    assert.equal(resolveRoot({ root: "/a", env: { BLOODTOWER_HOME: "/b" }, ...opts }), "/a");
  });

  test("falls back to BLOODTOWER_HOME", () => {
    assert.equal(resolveRoot({ env: { BLOODTOWER_HOME: "~/bt/" }, ...opts }), "/home/me/bt");
  });

  test("expands ~, reads a relative path from cwd and drops a trailing slash", () => {
    assert.equal(resolveRoot({ root: "~/x/", env: {}, ...opts }), "/home/me/x");
    assert.equal(resolveRoot({ root: "rel/dir/", env: {}, ...opts }), "/work/here/rel/dir");
    assert.equal(resolveRoot({ root: "~", env: {}, ...opts }), "/home/me");
  });

  test("is undefined with neither set, or both blank", () => {
    assert.equal(resolveRoot({ env: {}, ...opts }), undefined);
    assert.equal(resolveRoot({ root: " ", env: { BLOODTOWER_HOME: "" }, ...opts }), undefined);
  });
});

describe("the command line", () => {
  test("with no root it refuses, names --root and BLOODTOWER_HOME, and exits non-zero", () => {
    const env = { ...process.env };
    delete env.BLOODTOWER_HOME;
    const result = spawnSync(process.execPath, [script, "--dry-run"], {
      cwd: freshDir("cli"),
      env,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /--root/);
    assert.match(result.stderr, /BLOODTOWER_HOME/);
  });
});

describe("setupMachine", () => {
  let remotes;
  before(() => {
    remotes = makeRemotes();
  });

  test("--dry-run prints every step and changes nothing", async () => {
    const root = join(freshDir("dry"), "home");
    const result = await run(root, remotes, { dryRun: true });
    assert.equal(result.exitCode, 0);
    assert.equal(existsSync(root), false, "the root is not created");
    assert.deepEqual(result.calls, [], "no command runs");
    for (const { dir } of REPOS) assert.match(result.text, new RegExp(`clone .*${dir}`));
    for (const folder of ["work", "data", "asset-studio-work", "packs"]) {
      assert.match(result.text, new RegExp(`${folder}/`));
    }
    assert.match(result.text, /pnpm install/);
    assert.match(result.text, /git lfs pull/);
    assert.match(result.text, /release compile/);
    assert.match(result.text, new RegExp(ENV_TEMPLATE.replace(".", "\\.")));
    assert.match(result.text, /4787/);
  });

  test("--dry-run on an existing root changes nothing", async () => {
    const root = join(freshDir("dry2"), "home");
    await run(root, remotes);
    pushNewCommit(remotes, "asset-studio");
    rmSync(join(root, "work"), { recursive: true });
    const before = snapshot(root);
    const result = await run(root, remotes, { dryRun: true });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(snapshot(root), before);
    assert.equal(existsSync(join(root, "work")), false);
    assert.deepEqual(result.calls, []);
  });

  describe("a first run into an empty root", () => {
    let root;
    let result;
    before(async () => {
      root = join(freshDir("full"), "home");
      result = await run(root, remotes);
    });

    test("exits 0", () => {
      assert.equal(result.exitCode, 0, result.text);
    });

    test("clones every repo into the layout", () => {
      for (const { name, dir } of REPOS) {
        assert.ok(existsSync(join(root, dir, ".git")), `${name} cloned`);
        assert.equal(git(join(root, dir), "remote", "get-url", "origin"), remotes.remote(name));
      }
      assert.ok(existsSync(join(root, "packs-src", "bloodtower-pack-base", "pack.json")));
    });

    test("makes work/, data/ and asset-studio-work/", () => {
      for (const folder of ["work", "data", "asset-studio-work"]) {
        assert.ok(statSync(join(root, folder)).isDirectory(), folder);
      }
    });

    test("runs git lfs pull in each pack repo and pnpm install in bloodtower and asset-studio", () => {
      const lfs = result.calls.filter((call) => call.args.join(" ") === "lfs pull");
      assert.deepEqual(
        lfs.map((call) => call.cwd).sort(),
        PACK_REPOS.map(({ dir }) => join(root, dir)).sort(),
      );
      const installs = result.calls.filter((call) => call.command === "pnpm");
      assert.deepEqual(
        installs.map((call) => call.cwd).sort(),
        [join(root, "asset-studio"), join(root, "bloodtower")].sort(),
      );
      for (const call of installs) assert.equal(call.args[0], "install");
    });

    test("release-compiles every pack into packs/<pack id>/", () => {
      for (const id of ["base", "test", "dracula"]) {
        assert.ok(existsSync(join(root, "packs", id, "manifest.json")), id);
      }
    });

    test("writes the env template pointing at the root", () => {
      const text = readFileSync(join(root, ENV_TEMPLATE), "utf8");
      assert.match(text, new RegExp(`^BLOODTOWER_HOME=${root}$`, "m"));
      assert.match(text, new RegExp(`^PACKS_DIR=${join(root, "packs")}$`, "m"));
      assert.match(text, new RegExp(`^GAMEFOUNDRY_PACKS_ROOT=${join(root, "packs-src")}$`, "m"));
      assert.match(text, new RegExp(`^PACK_STUDIO_RENDERER=${join(root, "asset-studio")}`, "m"));
    });

    test("prints how to start Bloodtower and Gamefoundry and what the iPads and TV open", () => {
      assert.match(result.text, /pnpm --dir apps\/bloodtower start/);
      assert.match(result.text, /pnpm --dir apps\/gamefoundry dev/);
      assert.match(result.text, /iPad/);
      assert.match(result.text, /TV/);
      assert.match(result.text, /\/board/);
    });

    test("a rerun with unchanged remotes changes nothing and says so", async () => {
      const before = snapshot(root);
      const again = await run(root, remotes);
      assert.equal(again.exitCode, 0, again.text);
      assert.equal(again.changed, false);
      assert.deepEqual(snapshot(root), before);
      assert.match(again.text, /Nothing changed/);
    });
  });

  test("the env template holds no secret values and only path keys", async () => {
    const root = join(freshDir("secret"), "home");
    process.env.SETUP_MACHINE_TEST_API_KEY = "sk-very-secret-value";
    try {
      await run(root, remotes);
    } finally {
      delete process.env.SETUP_MACHINE_TEST_API_KEY;
    }
    const text = readFileSync(join(root, ENV_TEMPLATE), "utf8");
    assert.doesNotMatch(text, /sk-very-secret-value/);
    const keys = text
      .split("\n")
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => line.split("=")[0]);
    assert.deepEqual(keys.sort(), [
      "BLOODTOWER_HOME",
      "GAMEFOUNDRY_PACKS_ROOT",
      "PACKS_DIR",
      "PACK_STUDIO_RENDERER",
    ]);
    for (const line of text.split("\n").filter((l) => /^[A-Z_]+=/.test(l))) {
      assert.ok(line.split("=")[1].startsWith(root), `${line} points under the root`);
    }
  });

  test("an existing env template and existing folders are left as they are", async () => {
    const root = join(freshDir("keep"), "home");
    mkdirSync(join(root, "work"), { recursive: true });
    writeFileSync(join(root, "work", "mine.txt"), "keep me\n");
    writeFileSync(join(root, ENV_TEMPLATE), "BLOODTOWER_HOME=/elsewhere\n");
    const result = await run(root, remotes);
    assert.equal(result.exitCode, 0, result.text);
    assert.equal(readFileSync(join(root, ENV_TEMPLATE), "utf8"), "BLOODTOWER_HOME=/elsewhere\n");
    assert.equal(readFileSync(join(root, "work", "mine.txt"), "utf8"), "keep me\n");
  });

  test("a clean repo that is behind is fast-forwarded", async () => {
    const own = makeRemotes();
    const root = join(freshDir("ff"), "home");
    await run(root, own);
    const head = pushNewCommit(own, "bloodtower");
    const result = await run(root, own);
    assert.equal(result.exitCode, 0, result.text);
    assert.equal(git(join(root, "bloodtower"), "rev-parse", "HEAD"), head);
    assert.equal(result.changed, true);
  });

  describe("skips and reports a repo it must not touch", () => {
    /** Each case changes the clone of `name` after a first run; the rerun must leave it as it is. */
    const cases = [
      {
        why: "uncommitted changes",
        name: "bloodtower",
        reason: /uncommitted/,
        make: (dir) => writeFileSync(join(dir, "README.md"), "edited\n"),
      },
      {
        why: "untracked files",
        name: "asset-studio",
        reason: /uncommitted/,
        make: (dir) => writeFileSync(join(dir, "scratch.txt"), "mine\n"),
      },
      {
        why: "unpushed commits",
        name: "bloodtower-pack-base",
        reason: /unpushed/,
        make: (dir) => {
          writeFileSync(join(dir, "LOCAL.md"), "local\n");
          git(dir, "add", "-A");
          git(dir, "commit", "--quiet", "-m", "local");
        },
      },
      {
        why: "a branch with no upstream",
        name: "bloodtower",
        reason: /no upstream/,
        make: (dir) => git(dir, "switch", "--quiet", "-c", "mine"),
      },
      {
        why: "a detached HEAD",
        name: "asset-studio",
        reason: /detached/,
        make: (dir) => git(dir, "switch", "--quiet", "--detach"),
      },
      {
        why: "a diverged branch",
        name: "bloodtower-pack-dracula",
        reason: /diverged/,
        make: (dir, remotes) => {
          pushNewCommit(remotes, "bloodtower-pack-dracula");
          writeFileSync(join(dir, "LOCAL.md"), "local\n");
          git(dir, "add", "-A");
          git(dir, "commit", "--quiet", "-m", "local");
        },
      },
      {
        why: "another repo's clone",
        name: "asset-studio",
        reason: /not the expected repo/,
        make: (dir) => git(dir, "remote", "set-url", "origin", "https://example.invalid/other.git"),
      },
      {
        why: "a folder that is not a git repo",
        name: "bloodtower",
        reason: /not the expected repo/,
        make: (dir) => {
          rmSync(dir, { recursive: true });
          mkdirSync(dir);
          writeFileSync(join(dir, "notes.txt"), "mine\n");
        },
      },
    ];

    for (const { why, name, reason, make } of cases) {
      test(why, async () => {
        const own = makeRemotes();
        const root = join(freshDir("skip"), "home");
        await run(root, own);
        const dir = repoDir(root, name);
        make(dir, own);
        const before = tree(join(dir));
        const head = existsSync(join(dir, ".git")) ? git(dir, "rev-parse", "HEAD") : null;
        // A fetch may move origin/main (that is how a diverged branch is seen); the branch, HEAD
        // and working tree must not move.
        const where = (folder) => [
          git(folder, "rev-parse", "HEAD"),
          git(folder, "rev-parse", "--abbrev-ref", "HEAD"),
          git(folder, "status", "--porcelain", "--untracked-files=all"),
        ];
        const state = head ? where(dir) : null;
        const result = await run(root, own);
        assert.equal(result.exitCode, 0, result.text);
        assert.match(result.text, new RegExp(`skip.*${REPOS.find((r) => r.name === name).dir}`));
        assert.match(result.text, reason);
        if (head) assert.deepEqual(where(dir), state);
        const afterTree = tree(dir);
        for (const [file, bytes] of Object.entries(before)) {
          if (file.startsWith(".git/")) continue;
          assert.equal(afterTree[file], bytes, `${file} unchanged`);
        }
        assert.equal(
          result.calls.some((call) => call.cwd === dir),
          false,
          "nothing runs in a skipped repo",
        );
      });
    }

    test("the checkout the command runs from", async () => {
      const own = makeRemotes();
      const root = join(freshDir("self"), "home");
      await run(root, own);
      const self = join(root, "bloodtower");
      const head = git(self, "rev-parse", "HEAD");
      pushNewCommit(own, "bloodtower");
      const result = await run(root, own, { selfRepo: self });
      assert.match(result.text, /skip.*bloodtower.*runs from/);
      assert.equal(git(self, "rev-parse", "HEAD"), head);
    });
  });

  test("a failed release compile still compiles the other packs, reports and exits non-zero", async () => {
    const own = makeRemotes({
      seed: (name, dir) => {
        if (name === "bloodtower-pack-dracula") writeFileSync(join(dir, "pack.json"), "{ broken");
      },
    });
    const root = join(freshDir("compile"), "home");
    const result = await run(root, own);
    assert.equal(result.exitCode, 1);
    assert.ok(existsSync(join(root, "packs", "base", "manifest.json")));
    assert.ok(existsSync(join(root, "packs", "test", "manifest.json")));
    assert.match(result.text, /bloodtower-pack-dracula/);
    assert.match(result.text, /error/i);
  });

  test("a failed clone exits non-zero", async () => {
    const root = join(freshDir("clonefail"), "home");
    const result = await run(root, {
      remote: (name) =>
        name === "asset-studio" ? join(scratch, "missing.git") : remotes.remote(name),
    });
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /asset-studio/);
    assert.ok(existsSync(join(root, "packs", "base", "manifest.json")), "the rest still runs");
  });

  test("a failed pnpm install exits non-zero", async () => {
    const root = join(freshDir("install"), "home");
    const result = await run(root, remotes, {
      exec: (command, _args, cwd) => {
        if (command === "pnpm" && cwd.endsWith("asset-studio")) throw new Error("install broke");
      },
    });
    assert.equal(result.exitCode, 1);
    assert.match(result.text, /install broke/);
  });

  for (const tool of ["node", "pnpm", "git-lfs"]) {
    test(`missing ${tool} exits non-zero and changes nothing`, async () => {
      const root = join(freshDir("tool"), "home");
      const result = await run(root, remotes, {
        probe: (name) => (name === tool ? undefined : okProbe(name)),
      });
      assert.equal(result.exitCode, 1);
      assert.match(result.text, new RegExp(tool));
      assert.equal(existsSync(root), false);
    });
  }

  test("a busy port, an old Node and a missing build only warn", async () => {
    const root = join(freshDir("warn"), "home");
    const result = await run(root, remotes, {
      portFree: async (port) => port !== 4799,
      probe: (name) => (name === "node" ? "v20.0.0" : okProbe(name)),
    });
    assert.equal(result.exitCode, 0, result.text);
    assert.match(result.text, /warning.*4799/i);
    assert.match(result.text, /warning.*Node/i);
    assert.match(result.text, /warning.*build/i);
  });
});
