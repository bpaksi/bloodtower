// `pnpm t3:worktree-settle`, T3's `runOnSettle` script (#996; docs/machine-setup.md). Run in a T3
// worktree, it stops the dev and e2e servers that worktree started, and nothing else: for each
// port in its `.wt.json`, the listener is stopped only when that process's cwd is inside the
// worktree (Bob, 2026-12-11). A port held by another process is left alone, and a worktree with no
// `.wt.json` (the main checkout too) is left as it is.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readWtConfig } from "./wt.mjs";

/** Runs lsof; exit 1 with no output means nothing matched. */
const lsof = (args) => {
  try {
    return execFileSync("lsof", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (error?.status === 1 && !error.stdout) return "";
    throw error;
  }
};

/** The PIDs listening on TCP `port`. */
export const lsofListenersOn = (port) =>
  lsof(["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"])
    .split("\n")
    .filter(Boolean)
    .map(Number);

/** The cwd of `pid`, or undefined when it cannot be read (another user's process, or gone). */
export const lsofCwdOf = (pid) =>
  lsof(["-a", "-p", String(pid), "-d", "cwd", "-Fn"])
    .split("\n")
    .find((line) => line.startsWith("n"))
    ?.slice(1);

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    // A path that no longer exists is compared as given.
    return path;
  }
};

/**
 * Stops the listeners on `dir`'s `.wt.json` ports whose cwd is inside `dir`. The probes are
 * replaceable for tests. Returns the PIDs stopped and the PIDs it failed to stop.
 */
export const settleT3Worktree = ({
  dir,
  listenersOn = lsofListenersOn,
  cwdOf = lsofCwdOf,
  kill = (pid) => process.kill(pid, "SIGTERM"),
  log = console.log,
}) => {
  const stopped = [];
  const failed = [];
  const config = readWtConfig(dir);
  if (!config) {
    log(`No .wt.json in ${dir}: nothing to stop.`);
    return { stopped, failed };
  }
  const root = real(dir);
  const inside = (path) => path === root || path.startsWith(root + sep);
  const ports = Object.values(config.ports ?? {}).filter(Number.isInteger);
  const pids = [...new Set(ports.flatMap((port) => listenersOn(port)))];
  for (const pid of pids) {
    const cwd = cwdOf(pid);
    if (cwd === undefined || !inside(real(cwd))) {
      log(`Left PID ${pid}: it does not run in this worktree.`);
      continue;
    }
    try {
      kill(pid);
      stopped.push(pid);
      log(`Stopped PID ${pid}.`);
    } catch (error) {
      failed.push(pid);
      log(`Could not stop PID ${pid}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return { stopped, failed };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const dir = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const { failed } = settleT3Worktree({
      dir,
      log: (line) => console.log(`t3-worktree-settle: ${line}`),
    });
    if (failed.length > 0) process.exit(1);
  } catch (error) {
    console.error(`t3-worktree-settle: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
