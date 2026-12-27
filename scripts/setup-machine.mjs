#!/usr/bin/env node
// `pnpm setup:machine [--root <dir>] [--dry-run]` (#995): brings a machine to a ready game-testing
// table under `BLOODTOWER_HOME` (#994's layout, docs/machine-setup.md). Safe to rerun.
//
// It clones or fetches bloodtower and the three pack repos (into `packs-src/`), runs `git lfs pull`
// in each pack repo and `pnpm install` in bloodtower, makes `work/` and `data/`, release-compiles
// every pack into `packs/<pack id>/`, writes `bloodtower.env.example` when it is missing, and checks
// the table.
//
// It never resets, checks out or merges, and deletes only a folder its own failed clone just made.
// A repo folder with uncommitted or untracked changes, unpushed commits, no upstream, a detached
// HEAD or a diverged branch, a folder that is not the expected repo, and the checkout the command
// runs from are reported and skipped, and a skipped pack repo is not compiled. A clean repo that
// is behind is fetched and fast-forwarded only. The dry run applies the same skip rules.
//
// Each step ends in one line: ✓ green when it went well, ! yellow when a repo was left as it is, ✗ red
// when something failed. The last lines repeat them, with the verdict. Colours are for a terminal
// only (NO_COLOR and FORCE_COLOR are followed), so every line also says it in words.
//
// Exit 1 for no root, a missing or broken Node, pnpm or git-lfs, a failed clone, fetch, git query,
// `git lfs pull`, install or release compile. A busy port, an old Node and a missing Bloodtower
// build are warnings only.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { styleText } from "node:util";
import { compilePack } from "../packages/pack-core/src/compiler/index.ts";
import { bloodtowerHome } from "./wt.mjs";

const USAGE = "Usage: pnpm setup:machine [--root <dir>] [--dry-run]";
export const ENV_TEMPLATE = "bloodtower.env.example";

/** The pack repos, base first: a story compiles against the base. */
export const PACK_REPOS = [
  { name: "bloodtower-pack-base", dir: "packs-src/bloodtower-pack-base", pack: true },
  { name: "bloodtower-pack-ruined-keep", dir: "packs-src/bloodtower-pack-ruined-keep", pack: true },
  { name: "bloodtower-pack-dracula", dir: "packs-src/bloodtower-pack-dracula", pack: true },
];

/** Every repo the command clones, and its folder under the root. */
export const REPOS = [{ name: "bloodtower", dir: "bloodtower", install: true }, ...PACK_REPOS];

/** The folders the command makes when they are missing (repo folders aside). */
const FOLDERS = ["work", "data", "packs-src", "packs"];

/** Bloodtower 4787, the web page 3000 (`pnpm dev`) and artdesign 4799. */
export const PORTS = [
  { port: 4787, what: "Bloodtower" },
  { port: 3000, what: "the Bloodtower web page (pnpm dev)" },
  { port: 4799, what: "artdesign" },
];

const MIN_NODE = [22, 13];
const errorText = (error) =>
  error instanceof Error ? error.stderr?.toString().trim() || error.message : String(error);

/** Parse `[--root <dir>] [--dry-run]`; `{ error }` on a usage error. */
export function parseArgs(argv) {
  let root;
  let dryRun = false;
  const args = argv.filter((arg) => arg !== "--");
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--root" && root === undefined) {
      const value = args[i + 1];
      // `--root --dry-run` (the folder forgotten) must not become a real run into ./--dry-run.
      if (value === undefined || value.startsWith("-")) {
        return { error: `--root needs a folder, got ${value ?? "nothing"}.\n${USAGE}` };
      }
      root = value;
      i++;
    } else return { error: USAGE };
  }
  return { root, dryRun };
}

/**
 * The root: `--root` when given, else `$BLOODTOWER_HOME`, read with #994's rules (`~` expanded, a
 * relative path from `cwd`, no trailing slash). Undefined when neither is set.
 */
export function resolveRoot({ root, env = process.env, home = homedir(), cwd = process.cwd() }) {
  return (
    bloodtowerHome({ BLOODTOWER_HOME: root }, { home, cwd }) ?? bloodtowerHome(env, { home, cwd })
  );
}

/** A value in single quotes, safe to paste into a POSIX shell profile (spaces, `$`, quotes). */
const shellQuote = (value) => `'${value.replaceAll("'", `'\\''`)}'`;

/** The env template's text: paths under the root, no secrets. */
export function envTemplate(root) {
  return [
    "# Bloodtower machine env, written by pnpm setup:machine (docs/machine-setup.md).",
    "# Copy the lines you want into your shell profile. Paths only: never put a secret here.",
    `BLOODTOWER_HOME=${shellQuote(root)}`,
    `PACKS_DIR=${shellQuote(join(root, "packs"))}`,
    `ARTDESIGN_PACKS_ROOT=${shellQuote(join(root, "packs-src"))}`,
    "# Optional Gamefoundry Docker service (a sibling checkout outside the root, never started here).",
    "GAMEFOUNDRY_URL='http://127.0.0.1:8000'",
    "",
  ].join("\n");
}

const gitIn = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const tryGit = (cwd, ...args) => {
  try {
    return gitIn(cwd, ...args);
  } catch {
    // The caller reads a failed git query as "not so" (no upstream, not a repo).
    return undefined;
  }
};

/** A remote URL in one form, so an https and an ssh clone of the same repo match. */
const sameRemote = (a, b) => {
  const norm = (url) =>
    url
      .trim()
      .replace(/^git@github\.com:/, "https://github.com/")
      .replace(/^ssh:\/\/git@github\.com\//, "https://github.com/")
      .replace(/\/+$/, "")
      .replace(/\.git$/, "")
      .toLowerCase();
  return norm(a) === norm(b);
};

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    // Missing: compare the path as written.
    return resolve(path);
  }
};

/**
 * What to do with an existing repo folder, from its local state only: `{ skip }` with the reason,
 * or `{ ok: true }` when it may be fetched.
 */
const inspect = (dir, url, selfRepo) => {
  if (selfRepo && real(dir) === real(selfRepo)) {
    return {
      skip: "it is the checkout this command runs from",
      todo: "To update it, run there: git pull --ff-only && pnpm install",
    };
  }
  const top = tryGit(dir, "rev-parse", "--show-toplevel");
  const origin = tryGit(dir, "remote", "get-url", "origin");
  if (!top || real(top) !== real(dir) || !origin || !sameRemote(origin, url)) {
    return { skip: "not the expected repo" };
  }
  if (gitIn(dir, "status", "--porcelain", "--untracked-files=all") !== "") {
    return { skip: "uncommitted or untracked changes" };
  }
  if (tryGit(dir, "symbolic-ref", "--quiet", "HEAD") === undefined) {
    return { skip: "detached HEAD" };
  }
  if (tryGit(dir, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}") === undefined) {
    return { skip: "branch has no upstream" };
  }
  return { ok: true };
};

/** Commits ahead of and behind the upstream. */
const aheadBehind = (dir) => {
  const [ahead, behind] = gitIn(dir, "rev-list", "--left-right", "--count", "HEAD...@{u}")
    .split(/\s+/)
    .map(Number);
  return { ahead, behind };
};

const defaultExec = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: "inherit" });

/**
 * A tool's version line, or undefined when it is not installed: the program is not found
 * (ENOENT), or for git-lfs, git has no `lfs` command. Any other failure (a broken shim, say)
 * throws with the tool's own error text, so it is never reported as "missing".
 */
export const probeTool = (tool, run = execFileSync) => {
  if (tool === "node") return process.version;
  const [command, args] = tool === "git-lfs" ? ["git", ["lfs", "version"]] : [tool, ["--version"]];
  try {
    return run(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
      .trim()
      .split("\n")[0];
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    if (tool === "git-lfs" && /'lfs' is not a git command/.test(String(error?.stderr ?? ""))) {
      return undefined;
    }
    throw new Error(`${command} ${args.join(" ")} failed: ${errorText(error)}`);
  }
};
const defaultProbe = (tool) => probeTool(tool);

/**
 * Whether a port is free: `{ free: true }` when it can listen, `{ free: false }` only on
 * EADDRINUSE, and `{ error }` with the code and message for any other listen error (EACCES, say).
 */
export const probePort = (port, makeServer = createServer) =>
  new Promise((done) => {
    const server = makeServer();
    server.once("error", (error) => {
      if (error?.code === "EADDRINUSE") done({ free: false });
      else done({ error: `${error?.code ?? "error"}: ${errorText(error)}` });
    });
    server.once("listening", () => server.close(() => done({ free: true })));
    server.listen({ port, host: "0.0.0.0" });
  });
const defaultPortFree = (port) => probePort(port);

const nodeTooOld = (version) => {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1]);
};

const readIf = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/** Every compiled manifest under `packsDir`, by pack id. */
const manifests = (packsDir) => {
  if (!existsSync(packsDir)) return {};
  return Object.fromEntries(
    readdirSync(packsDir).map((id) => [id, readIf(join(packsDir, id, "manifest.json"))]),
  );
};

/**
 * Bring `root` to a ready game-testing table. Every side effect outside git goes through `exec`
 * (`pnpm install`, `git lfs pull`), `compile`, `probe` and `portFree`, so tests can stand in for
 * them. Returns `{ exitCode, changed }`; every line goes to `log`, coloured by `paint(style, text)`.
 */
export async function setupMachine({
  root,
  dryRun = false,
  remote = (name) => `https://github.com/bpaksi/${name}.git`,
  exec = defaultExec,
  compile = compilePack,
  probe = defaultProbe,
  portFree = defaultPortFree,
  selfRepo = fileURLToPath(new URL("..", import.meta.url)),
  log = console.log,
  paint = (_style, text) => text,
}) {
  const would = dryRun ? "would " : "";
  const failures = [];
  const warnings = [];
  let changed = false;
  const fail = (line) => {
    failures.push(line);
    log(paint("red", `error: ${line}`));
  };
  const warn = (line) => {
    warnings.push(line);
    log(paint("yellow", `warning: ${line}`));
  };

  /** Skipped repos, why, and what the person can do; they are listed again at the end. */
  const skipped = new Map();
  /** One line for each finished step, said again at the end. */
  const results = [];
  let left = 0;
  let failedBefore = 0;
  /** End a step: red when it had an error, yellow when it left something as it was, else green. */
  const endStep = (name) => {
    const errors = failures.length - failedBefore;
    const line =
      errors > 0
        ? paint("red", `✗ ${name}: FAILED, ${errors} error(s)`)
        : left > 0
          ? paint("yellow", `! ${name}: ${left} left as it was`)
          : paint("green", `✓ ${name}: OK`);
    results.push(line);
    log(`  ${line}`);
    failedBefore = failures.length;
    left = 0;
  };
  /** Something was left as it was, because its repo was skipped. */
  const leave = (line) => {
    left++;
    log(paint("yellow", `  ${line}`));
  };
  const verdict = () => {
    log("\nResult");
    for (const line of results) log(`  ${line}`);
  };

  log(`setup:machine into ${root}${dryRun ? " (dry run: nothing changes)" : ""}`);

  // 1. Tools. Without them nothing below can work, so stop before changing anything.
  log("\n1. Tools");
  for (const tool of ["node", "pnpm", "git-lfs"]) {
    let version;
    try {
      version = probe(tool);
    } catch (error) {
      // Installed but cannot run: show the real error, never "missing".
      fail(`${tool} is there but could not run: ${errorText(error)}`);
      continue;
    }
    if (version === undefined) fail(`${tool} is missing; install it and run again.`);
    else log(`  ${tool} ${version}`);
    if (tool === "node" && version !== undefined && nodeTooOld(version)) {
      warn(`Node ${version} is older than ${MIN_NODE.join(".")}, which the repo wants.`);
    }
  }
  endStep("Tools");
  if (failures.length > 0) {
    log(paint(["red", "bold"], "\nFAILED before anything was changed. Fix the errors above."));
    return { exitCode: 1, changed };
  }

  // 2. Folders.
  log("\n2. Folders");
  for (const folder of FOLDERS) {
    const path = join(root, folder);
    if (existsSync(path)) {
      log(`  ${folder}/ is there`);
      continue;
    }
    log(`  ${would}make ${folder}/`);
    if (!dryRun) {
      mkdirSync(path, { recursive: true });
      changed = true;
    }
  }

  endStep("Folders");

  // 3. Repos: clone, or fetch and fast-forward, or skip.
  log("\n3. Repos");
  const ready = new Set();
  const skip = (repo, reason, todo) => {
    skipped.set(repo, { reason, todo });
    leave(`skip ${repo.dir}: ${reason}. Left as it is.`);
  };
  for (const repo of REPOS) {
    const dir = join(root, repo.dir);
    const url = remote(repo.name);
    try {
      if (!existsSync(dir)) {
        log(`  ${would}clone ${url} into ${repo.dir}`);
        if (repo.pack) log(`  ${would}git lfs pull in ${repo.dir}`);
        if (dryRun) continue;
        try {
          gitIn(root, "clone", "--quiet", url, dir);
          changed = true;
          ready.add(repo);
        } catch (error) {
          let line = `clone of ${repo.name} failed: ${errorText(error)}`;
          // The folder did not exist before this clone, so whatever is in it is the clone's own.
          if (existsSync(dir)) {
            rmSync(dir, { recursive: true, force: true });
            line += `; removed the partial clone at ${repo.dir}`;
          }
          fail(line);
          continue;
        }
      } else {
        const state = inspect(dir, url, selfRepo);
        if (state.skip) {
          skip(repo, state.skip, state.todo);
          continue;
        }
        if (!dryRun) {
          try {
            gitIn(dir, "fetch", "--quiet", "origin");
          } catch (error) {
            fail(`fetch of ${repo.dir} failed: ${errorText(error)}`);
            continue;
          }
        }
        // The dry run reads the upstream as last fetched, so it skips what the real run skips.
        const { ahead, behind } = aheadBehind(dir);
        if (ahead > 0 && behind > 0) {
          skip(repo, "diverged from its upstream");
          continue;
        }
        if (ahead > 0) {
          skip(repo, `${ahead} unpushed commit(s)`);
          continue;
        }
        if (dryRun) {
          log(`  ${would}fetch ${repo.dir} and fast-forward it when it is behind`);
          if (repo.pack) log(`  ${would}git lfs pull in ${repo.dir}`);
          continue;
        }
        if (behind > 0) {
          try {
            gitIn(dir, "merge", "--ff-only", "--quiet", "@{u}");
            log(`  ${repo.dir}: fast-forwarded ${behind} commit(s)`);
            changed = true;
          } catch (error) {
            fail(`fast-forward of ${repo.dir} failed: ${errorText(error)}`);
            continue;
          }
        } else {
          log(`  ${repo.dir} is up to date`);
        }
        ready.add(repo);
      }
    } catch (error) {
      // An unexpected git failure (a corrupt index, say): report it, leave this repo, go on.
      fail(`git failed in ${repo.dir}: ${errorText(error)}`);
      skipped.set(repo, { reason: "git failed (see the error above)" });
      continue;
    }
    if (repo.pack) {
      try {
        exec("git", ["lfs", "pull"], dir);
      } catch (error) {
        fail(`git lfs pull in ${repo.dir} failed: ${errorText(error)}`);
      }
    }
  }

  endStep("Repos");

  // 4. Install.
  log("\n4. Install");
  for (const repo of REPOS.filter((item) => item.install)) {
    const dir = join(root, repo.dir);
    if (dryRun) {
      log(`  ${would}run pnpm install --frozen-lockfile in ${repo.dir}`);
      continue;
    }
    if (!ready.has(repo)) {
      leave(`no pnpm install in ${repo.dir}: it was skipped or not cloned`);
      continue;
    }
    try {
      log(`  pnpm install --frozen-lockfile in ${repo.dir}`);
      exec("pnpm", ["install", "--frozen-lockfile"], dir);
    } catch (error) {
      fail(`pnpm install in ${repo.dir} failed: ${errorText(error)}`);
    }
  }

  endStep("Install");

  // 5. Release compile, base first. A failing pack does not stop the others.
  log("\n5. Packs");
  const packsDir = join(root, "packs");
  const baseDir = join(root, PACK_REPOS[0].dir);
  const before = manifests(packsDir);
  for (const repo of PACK_REPOS) {
    const sourceDir = join(root, repo.dir);
    // A skipped folder may not be the pack at all; never compile it over a good compiled pack.
    if (skipped.has(repo)) {
      leave(`no release compile of ${repo.dir}: it was skipped; packs/ left as it is`);
      continue;
    }
    if (repo !== PACK_REPOS[0] && skipped.has(PACK_REPOS[0])) {
      leave(
        `no release compile of ${repo.dir}: its base pack repo was skipped; packs/ left as it is`,
      );
      continue;
    }
    if (dryRun) {
      log(`  ${would}release compile ${repo.dir} into packs/<pack id>/`);
      continue;
    }
    if (!existsSync(sourceDir)) {
      fail(`no ${repo.dir} to compile`);
      continue;
    }
    try {
      const result = await compile({
        sourceDir,
        baseDir: repo === PACK_REPOS[0] ? undefined : baseDir,
        outDir: packsDir,
        mode: "release",
      });
      for (const item of result.warnings)
        log(paint("yellow", `  warning ${repo.dir}: ${item.path} ${item.message}`));
      if (!result.ok) {
        for (const item of result.errors) {
          fail(`release compile of ${repo.dir}: ${item.rule} at ${item.path}: ${item.message}`);
        }
        if (result.errors.length === 0) fail(`release compile of ${repo.dir} wrote nothing`);
        continue;
      }
      const media = result.media ?? { copied: [], removed: [] };
      const manifest = readIf(join(packsDir, result.packId, "manifest.json"));
      if (
        media.copied.length > 0 ||
        media.removed.length > 0 ||
        manifest !== before[result.packId]
      ) {
        changed = true;
      }
      log(paint("green", `  compiled ${repo.dir} into packs/${result.packId}/`));
    } catch (error) {
      fail(`release compile of ${repo.dir} failed: ${errorText(error)}`);
    }
  }

  endStep("Packs");

  // 6. Env template: written only when missing.
  log("\n6. Env template");
  const envPath = join(root, ENV_TEMPLATE);
  if (existsSync(envPath)) {
    log(`  ${ENV_TEMPLATE} is there; left as it is`);
  } else {
    log(`  ${would}write ${ENV_TEMPLATE} (paths only, no secrets)`);
    if (!dryRun) {
      writeFileSync(envPath, envTemplate(root));
      changed = true;
    }
  }

  endStep("Env template");

  // 7. Table checks: warnings only.
  log("\n7. Table");
  for (const { port, what } of PORTS) {
    const state = await portFree(port);
    if (state?.error) warn(`could not check port ${port} (${what}): ${state.error}`);
    else if (state === true || state?.free === true) log(`  port ${port} (${what}) is free`);
    else warn(`port ${port} (${what}) is busy.`);
  }
  const build = join(root, "bloodtower", "apps", "bloodtower", "src", "web", "out", "index.html");
  if (existsSync(build)) log("  the Bloodtower build is there");
  else warn("no Bloodtower build yet: run pnpm --dir apps/bloodtower build in bloodtower/.");

  log(
    [
      "",
      "To play:",
      `  cd ${join(root, "bloodtower")}`,
      `  export BLOODTOWER_HOME=${root}`,
      "  pnpm --dir apps/bloodtower build     (once, and after each pull)",
      "  pnpm --dir apps/bloodtower start     Bloodtower on port 4787",
      "  pnpm --dir apps/artdesign dev        artdesign on http://localhost:4799",
      "  The TV opens http://<this machine>:4787/board (the Story board).",
      "  Each iPad opens http://<this machine>:4787/join (the hero's device; /device after joining).",
      "",
    ].join("\n"),
  );

  // The end repeats what needs a person, so it is not lost above the install output.
  if (skipped.size > 0) {
    log(paint("yellow", `Skipped, left as they are (${skipped.size}):`));
    for (const [repo, { reason, todo }] of skipped) {
      log(paint("yellow", `  ${repo.dir}: ${reason}`));
      if (todo) log(`    ${todo}`);
    }
  }
  if (warnings.length > 0) {
    log(paint("yellow", `Warnings (${warnings.length}):`));
    for (const line of warnings) log(paint("yellow", `  ${line}`));
  }
  if (failures.length > 0) {
    log(paint("red", `Errors (${failures.length}):`));
    for (const line of failures) log(paint("red", `  ${line}`));
  }
  verdict();
  if (failures.length > 0) {
    log(paint(["red", "bold"], `FAILED with ${failures.length} error(s).`));
    return { exitCode: 1, changed };
  }
  if (!dryRun && !changed && skipped.size === 0) log("Nothing changed.");
  if (skipped.size > 0) {
    log(paint(["yellow", "bold"], `DONE, but ${skipped.size} repo(s) were not updated.`));
  } else {
    log(paint(["green", "bold"], dryRun ? "SUCCESS (dry run: nothing changed)" : "SUCCESS"));
  }
  return { exitCode: 0, changed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(args.error);
    process.exit(2);
  }
  // pnpm runs root scripts from the repo root; INIT_CWD is where the command was typed.
  const root = resolveRoot({ root: args.root, cwd: process.env.INIT_CWD ?? process.cwd() });
  if (root === undefined) {
    console.error(
      `No root: pass --root <dir> or set BLOODTOWER_HOME. Nothing was changed.\n${USAGE}`,
    );
    process.exit(1);
  }
  const { exitCode } = await setupMachine({ root, dryRun: args.dryRun, paint: styleText });
  process.exit(exitCode);
}
