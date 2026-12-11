#!/usr/bin/env node
// `pnpm setup:machine [--root <dir>] [--dry-run]` (#995): brings a machine to a ready game-testing
// table under `BLOODTOWER_HOME` (#994's layout, docs/machine-setup.md). Safe to rerun.
//
// It clones or fetches bloodtower, the three pack repos (into `packs-src/`) and asset-studio, runs
// `git lfs pull` in each pack repo, `pnpm install` in bloodtower and asset-studio, makes `work/`,
// `data/` and `asset-studio-work/`, release-compiles every pack into `packs/<pack id>/`, writes
// `bloodtower.env.example` when it is missing, and checks the table.
//
// It never resets, checks out, merges or deletes. A repo folder with uncommitted or untracked
// changes, unpushed commits, no upstream, a detached HEAD or a diverged branch, a folder that is
// not the expected repo, and the checkout the command runs from are reported and skipped. A clean
// repo that is behind is fetched and fast-forwarded only.
//
// Exit 1 for no root, missing Node, pnpm or git-lfs, a failed clone, fetch, install or release
// compile. A busy port, an old Node and a missing Bloodtower build are warnings only.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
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
export const REPOS = [
  { name: "bloodtower", dir: "bloodtower", install: true },
  ...PACK_REPOS,
  { name: "asset-studio", dir: "asset-studio", install: true },
];

/** The folders the command makes when they are missing (repo folders aside). */
const FOLDERS = ["work", "data", "asset-studio-work", "packs-src", "packs"];

/** Bloodtower 4787, the web page 3000 (`pnpm dev`) and Gamefoundry 4799. */
export const PORTS = [
  { port: 4787, what: "Bloodtower" },
  { port: 3000, what: "the Bloodtower web page (pnpm dev)" },
  { port: 4799, what: "Gamefoundry" },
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
    else if (arg === "--root" && i + 1 < args.length && root === undefined) root = args[++i];
    else return { error: USAGE };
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

/** The env template's text: paths under the root, no secrets. */
export function envTemplate(root) {
  return [
    "# Bloodtower machine env, written by pnpm setup:machine (docs/machine-setup.md).",
    "# Copy the lines you want into your shell profile. Paths only: never put a secret here.",
    `BLOODTOWER_HOME=${root}`,
    `PACKS_DIR=${join(root, "packs")}`,
    `GAMEFOUNDRY_PACKS_ROOT=${join(root, "packs-src")}`,
    "# asset-studio's folder; point it at asset-studio's one-asset render program.",
    `PACK_STUDIO_RENDERER=${join(root, "asset-studio")}`,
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
    return { skip: "it is the checkout this command runs from" };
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

const defaultProbe = (tool) => {
  if (tool === "node") return process.version;
  const [command, args] = tool === "git-lfs" ? ["git", ["lfs", "version"]] : [tool, ["--version"]];
  try {
    return execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .trim()
      .split("\n")[0];
  } catch {
    // Not installed, or it cannot run: the caller reports it as missing.
    return undefined;
  }
};

const defaultPortFree = (port) =>
  new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(false));
    server.once("listening", () => server.close(() => done(true)));
    server.listen({ port, host: "0.0.0.0" });
  });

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
 * them. Returns `{ exitCode, changed }`; every line goes to `log`.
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
}) {
  const would = dryRun ? "would " : "";
  const failures = [];
  const warnings = [];
  let changed = false;
  const fail = (line) => {
    failures.push(line);
    log(`error: ${line}`);
  };
  const warn = (line) => {
    warnings.push(line);
    log(`warning: ${line}`);
  };

  log(`setup:machine into ${root}${dryRun ? " (dry run: nothing changes)" : ""}`);

  // 1. Tools. Without them nothing below can work, so stop before changing anything.
  log("\n1. Tools");
  for (const tool of ["node", "pnpm", "git-lfs"]) {
    const version = probe(tool);
    if (version === undefined) fail(`${tool} is missing; install it and run again.`);
    else log(`  ${tool} ${version}`);
    if (tool === "node" && version !== undefined && nodeTooOld(version)) {
      warn(`Node ${version} is older than ${MIN_NODE.join(".")}, which the repo wants.`);
    }
  }
  if (failures.length > 0) return { exitCode: 1, changed };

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

  // 3. Repos: clone, or fetch and fast-forward, or skip.
  log("\n3. Repos");
  const ready = new Set();
  for (const repo of REPOS) {
    const dir = join(root, repo.dir);
    const url = remote(repo.name);
    if (!existsSync(dir)) {
      log(`  ${would}clone ${url} into ${repo.dir}`);
      if (repo.pack) log(`  ${would}git lfs pull in ${repo.dir}`);
      if (dryRun) continue;
      try {
        gitIn(root, "clone", "--quiet", url, dir);
        changed = true;
        ready.add(repo);
      } catch (error) {
        fail(`clone of ${repo.name} failed: ${errorText(error)}`);
        continue;
      }
    } else {
      const state = inspect(dir, url, selfRepo);
      if (state.skip) {
        log(`  skip ${repo.dir}: ${state.skip}. Left as it is.`);
        continue;
      }
      if (dryRun) {
        log(`  ${would}fetch ${repo.dir} and fast-forward it when it is behind`);
        if (repo.pack) log(`  ${would}git lfs pull in ${repo.dir}`);
        continue;
      }
      try {
        gitIn(dir, "fetch", "--quiet", "origin");
      } catch (error) {
        fail(`fetch of ${repo.dir} failed: ${errorText(error)}`);
        continue;
      }
      const { ahead, behind } = aheadBehind(dir);
      if (ahead > 0 && behind > 0) {
        log(`  skip ${repo.dir}: diverged from its upstream. Left as it is.`);
        continue;
      }
      if (ahead > 0) {
        log(`  skip ${repo.dir}: ${ahead} unpushed commit(s). Left as it is.`);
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
    if (repo.pack) {
      try {
        exec("git", ["lfs", "pull"], dir);
      } catch (error) {
        fail(`git lfs pull in ${repo.dir} failed: ${errorText(error)}`);
      }
    }
  }

  // 4. Install.
  log("\n4. Install");
  for (const repo of REPOS.filter((item) => item.install)) {
    const dir = join(root, repo.dir);
    if (dryRun) {
      log(`  ${would}run pnpm install --frozen-lockfile in ${repo.dir}`);
      continue;
    }
    if (!ready.has(repo)) {
      log(`  no pnpm install in ${repo.dir}: it was skipped or not cloned`);
      continue;
    }
    try {
      log(`  pnpm install --frozen-lockfile in ${repo.dir}`);
      exec("pnpm", ["install", "--frozen-lockfile"], dir);
    } catch (error) {
      fail(`pnpm install in ${repo.dir} failed: ${errorText(error)}`);
    }
  }

  // 5. Release compile, base first. A failing pack does not stop the others.
  log("\n5. Packs");
  const packsDir = join(root, "packs");
  const baseDir = join(root, PACK_REPOS[0].dir);
  const before = manifests(packsDir);
  for (const repo of PACK_REPOS) {
    const sourceDir = join(root, repo.dir);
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
        log(`  warning ${repo.dir}: ${item.path} ${item.message}`);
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
      log(`  compiled ${repo.dir} into packs/${result.packId}/`);
    } catch (error) {
      fail(`release compile of ${repo.dir} failed: ${errorText(error)}`);
    }
  }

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

  // 7. Table checks: warnings only.
  log("\n7. Table");
  for (const { port, what } of PORTS) {
    if (await portFree(port)) log(`  port ${port} (${what}) is free`);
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
      "  pnpm --dir apps/gamefoundry dev      Gamefoundry on http://localhost:4799",
      "  The TV opens http://<this machine>:4787/board (the Story board).",
      "  Each iPad opens http://<this machine>:4787/join (the hero's device; /device after joining).",
      "",
    ].join("\n"),
  );

  if (failures.length > 0) {
    log(`Finished with ${failures.length} error(s) and ${warnings.length} warning(s).`);
    return { exitCode: 1, changed };
  }
  if (!dryRun && !changed) log("Nothing changed.");
  log(`Done${warnings.length > 0 ? ` with ${warnings.length} warning(s)` : ""}.`);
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
  const { exitCode } = await setupMachine({ root, dryRun: args.dryRun });
  process.exit(exitCode);
}
