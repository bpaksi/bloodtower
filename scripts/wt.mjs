// `pnpm wt <branch>` and `pnpm wt:rm <branch>`: one git worktree per plan step (docs/sdlc.md,
// "Parallel work"). `wt` makes `../BloodTower-work/<branch>` (or `$BLOODTOWER_HOME/work/<branch>`)
// on a new branch from origin/main (or main), installs from the lockfile there and writes
// `.wt.json` with the step's own ports and SQLite folder, so that parallel steps never share a
// port or a database. `wt:rm` removes a clean worktree and deletes its branch once main holds it
// (a squash-merged PR counts). T3 worktrees get their `.wt.json` from `t3-worktree-create.mjs`,
// which shares this file's offset pool.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = "main";
export const WT_FILE = ".wt.json";
/** The `kind` a T3 worktree's `.wt.json` carries, so the worktree guard leaves it alone. */
export const T3_KIND = "t3";
/**
 * The ports a step uses: the base plus 10 × its offset. dev and e2e start at the main checkout's
 * port. The game workbench runs on 4797 in the main checkout; its worktree ports start 100 higher
 * (4907 and up) so they never meet the dev and e2e ranges.
 */
export const BASE_PORTS = { dev: 4747, e2e: 4748, workbench: 4897 };
export const PORT_STEP = 10;
/**
 * The highest offset handed out. Offsets 1..14 (minus main-checkout collisions 4 and 5) and 30..44
 * give 27 non-overlapping slots; offsets 15..29 are skipped so their dev ports (4897..5037) never
 * meet offsets 1..14's workbench ports (4907..5037).
 */
export const MAX_OFFSET = 44;
const WORKBENCH_COLLISION_RANGE = { start: 15, end: 29 };
/**
 * The ports the main checkout's apps use: tower-poc 4747/4748, Bloodtower 4787/4788 and the game
 * workbench 4797/4798. An offset whose ports land on one of them is never handed out.
 */
export const MAIN_CHECKOUT_PORTS = [4747, 4748, 4787, 4788, 4797, 4798];

/** The ports of the step at `offset`. */
export const portsFor = (offset) =>
  Object.fromEntries(
    Object.entries(BASE_PORTS).map(([name, port]) => [name, port + PORT_STEP * offset]),
  );

const gitIn = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The folder, next to the main checkout, that holds every step worktree. */
export const WORKTREES_FOLDER = "BloodTower-work";

/**
 * `BLOODTOWER_HOME`, the one root of every local folder (#994), as an absolute path: a leading
 * `~` expanded, a relative path resolved from `cwd`, no trailing slash. Unset, blank or only
 * whitespace is undefined. Nothing here creates a folder.
 */
export const bloodtowerHome = (
  env = process.env,
  { home = homedir(), cwd = process.cwd() } = {},
) => {
  const value = env.BLOODTOWER_HOME;
  if (value === undefined || value.trim() === "") return undefined;
  if (value === "~") return resolve(home);
  if (value.startsWith("~/")) return resolve(home, value.slice(2));
  return resolve(cwd, value);
};

/**
 * The folder that holds every `pnpm wt` worktree of the repo at `root`: `$BLOODTOWER_HOME/work`
 * when it is set, else `<parent>/BloodTower-work`.
 */
export const worktreesHome = (root, env = process.env) => {
  const home = bloodtowerHome(env);
  return home === undefined ? join(dirname(root), WORKTREES_FOLDER) : join(home, "work");
};

/** Reads `.wt.json` in `dir`, or undefined when `dir` has none. A broken file throws, naming it. */
export const readWtConfig = (dir) => {
  const file = join(dir, WT_FILE);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(
      `Could not read ${file}: ${error instanceof Error ? error.message : error}. Fix or remove it.`,
    );
  }
};

/** The folders under `home` that hold a `.wt.json`, at any depth (branch names can hold slashes). */
const configDirsUnder = (home) => {
  if (!existsSync(home)) return [];
  const found = [];
  const walk = (dir) => {
    if (existsSync(join(dir, WT_FILE))) return found.push(dir);
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name !== "node_modules" && statSync(path).isDirectory()) walk(path);
    }
  };
  walk(home);
  return found;
};

/** Every worktree git knows for the repo at `root`, the main checkout included. */
const gitWorktrees = (root) =>
  gitIn(root, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));

/**
 * The offsets in use: every git worktree's `.wt.json` (T3 worktrees too) plus any under the
 * `pnpm wt` folder, so both kinds share one pool. Offsets only; no port is probed.
 */
export const usedOffsets = (root, env = process.env) => {
  const dirs = new Set([...gitWorktrees(root), ...configDirsUnder(worktreesHome(root, env))]);
  const offsets = new Set();
  for (const dir of dirs) {
    const offset = readWtConfig(dir)?.offset;
    if (Number.isInteger(offset)) offsets.add(offset);
  }
  return [...offsets].sort((a, b) => a - b);
};

/** True when no port of the offset collides with a main checkout or another offset's workbench range. */
const usable = (offset) =>
  (offset < WORKBENCH_COLLISION_RANGE.start || offset > WORKBENCH_COLLISION_RANGE.end) &&
  Object.values(portsFor(offset)).every((port) => !MAIN_CHECKOUT_PORTS.includes(port));

/** The smallest usable offset from 1 that no live worktree uses. */
export const nextOffset = (used) => {
  let slots = 0;
  for (let n = 1; n <= MAX_OFFSET; n++) {
    if (!usable(n)) continue;
    slots++;
    if (!used.includes(n)) return n;
  }
  throw new Error(`All ${slots} worktree slots are in use. Remove one with pnpm wt:rm first.`);
};

/**
 * Writes `.wt.json` for the worktree at `path` and makes its SQLite folder. Returns the config.
 */
export const writeWtConfig = ({ path, offset, branch, base, kind }) => {
  const config = {
    ...(kind ? { kind } : {}),
    ...(branch ? { branch } : {}),
    ...(base ? { base } : {}),
    offset,
    ports: portsFor(offset),
    // Every SQLite file of the step lives here, inside the worktree and ignored by git.
    dataDir: join(path, ".wt-data"),
    root: path,
  };
  mkdirSync(config.dataDir, { recursive: true });
  writeFileSync(join(path, WT_FILE), `${JSON.stringify(config, null, 2)}\n`);
  return config;
};

/** The line that tells the ports and SQLite folder of a config. */
export const portsLine = (config) =>
  `Ports: dev ${config.ports.dev}, e2e ${config.ports.e2e}, workbench ${config.ports.workbench}. SQLite folder: ${relative(config.root, config.dataDir)}/.`;

const branchExists = (root, branch) => {
  try {
    gitIn(root, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
};

const checkBranchName = (root, branch) => {
  if (readWtConfig(root)) throw new Error("Run pnpm wt from the main checkout, not a worktree.");
  if (!branch) throw new Error("Usage: pnpm wt <branch>");
  if (branch === MAIN) throw new Error(`${MAIN} stays in the main checkout.`);
  try {
    gitIn(root, "check-ref-format", "--branch", branch);
  } catch {
    throw new Error(`${branch} is not a valid branch name.`);
  }
};

/**
 * Makes the worktree for `branch`. `install(dir)` installs dependencies there and throws on
 * failure. Returns the lines to print and the config written.
 */
export const addWorktree = ({ root, branch, install, env = process.env }) => {
  checkBranchName(root, branch);
  const home = worktreesHome(root, env);
  const path = join(home, branch);
  if (existsSync(path)) throw new Error(`${path} already exists.`);
  if (branchExists(root, branch)) {
    throw new Error(`The branch ${branch} already exists. Pick a new name or remove it first.`);
  }
  const offset = nextOffset(usedOffsets(root, env));
  mkdirSync(dirname(path), { recursive: true });
  // PRs merge on GitHub, so the newest main is origin/main when there is a remote.
  let base = MAIN;
  try {
    gitIn(root, "fetch", "--quiet", "origin", MAIN);
    base = `origin/${MAIN}`;
  } catch {
    // No remote, or offline: branch from the local main.
  }
  gitIn(root, "worktree", "add", "--quiet", "--no-track", "-b", branch, path, base);
  const config = writeWtConfig({ path, offset, branch, base });
  install(path);
  return { config, lines: [`Worktree for ${branch} at ${path}.`, portsLine(config)] };
};

/** True when main holds the branch: an ancestor of main or origin/main, or a merged PR. */
const landedOn = (root, branch) => {
  for (const target of [MAIN, `origin/${MAIN}`]) {
    try {
      gitIn(root, "merge-base", "--is-ancestor", `refs/heads/${branch}`, target);
      return true;
    } catch {
      // Not there; try the next.
    }
  }
  // A squash merge leaves no ancestor link, so ask GitHub whether the PR for the branch merged.
  try {
    const state = execFileSync("gh", ["pr", "view", branch, "--json", "state", "--jq", ".state"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return state === "MERGED";
  } catch {
    return false;
  }
};

/** Removes the worktree for `branch`. Refuses one with uncommitted or unlanded work. */
export const removeWorktree = ({ root, branch, env = process.env }) => {
  checkBranchName(root, branch);
  const home = worktreesHome(root, env);
  const path = join(home, branch);
  if (!existsSync(path)) throw new Error(`There is no worktree at ${path}.`);
  if (gitIn(path, "status", "--porcelain", "--untracked-files=no") !== "") {
    throw new Error(`${path} has uncommitted changes. Commit them or put them aside first.`);
  }
  const landed = landedOn(root, branch);
  // --force only covers the ignored and untracked files git would otherwise keep it for:
  // `node_modules`, `.wt.json` and the step's SQLite folder.
  gitIn(root, "worktree", "remove", "--force", path);
  // Branch names can hold slashes; drop the folders they leave empty, but keep the home folder.
  for (let dir = dirname(path); dir !== home && dir.startsWith(home + sep); dir = dirname(dir)) {
    if (readdirSync(dir).length > 0) break;
    rmdirSync(dir);
  }
  const lines = [`Removed the worktree at ${path}.`];
  if (landed) {
    gitIn(root, "branch", "--delete", "--force", "--quiet", branch);
    lines.push(`Deleted the branch ${branch}; ${MAIN} holds it.`);
  } else {
    lines.push(`Kept the branch ${branch}: it is not on ${MAIN} yet.`);
  }
  return lines;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
  const [action, branch] = process.argv.slice(2);
  try {
    const lines =
      action === "rm"
        ? removeWorktree({ root, branch })
        : addWorktree({
            root,
            branch,
            install: (dir) =>
              execFileSync("pnpm", ["install", "--frozen-lockfile"], {
                cwd: dir,
                stdio: "inherit",
              }),
          }).lines;
    console.log(`\n${lines.join("\n")}`);
  } catch (error) {
    console.error(`\n${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
