// `pnpm t3:worktree-create`, T3's `runOnWorktreeCreate` script (#996; docs/machine-setup.md).
// Run in a new T3 worktree, it writes `.wt.json` with the worktree's own ports and SQLite folder
// from the same offset pool as `pnpm wt`, so parallel T3 builds never share an e2e port or a
// database, then installs from the lockfile. It leaves an existing `.wt.json` as it is and does
// nothing in the main checkout.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { nextOffset, portsLine, readWtConfig, T3_KIND, usedOffsets, writeWtConfig } from "./wt.mjs";

const gitIn = (cwd, ...args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * Sets up the worktree that holds `cwd`. `install(dir)` installs dependencies there and throws on
 * failure. Returns the lines to print and, in a worktree, its config.
 */
export const createT3Worktree = ({ cwd, install, env = process.env }) => {
  const top = gitIn(cwd, "rev-parse", "--show-toplevel");
  // The main checkout holds the repo's common git folder.
  const main = dirname(gitIn(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"));
  if (realpathSync(top) === realpathSync(main)) {
    return { lines: ["This is the main checkout: it keeps the default ports. Nothing to do."] };
  }
  const existing = readWtConfig(top);
  if (existing) {
    install(top);
    return {
      config: existing,
      lines: [`${top} already has a .wt.json; left as it is.`],
    };
  }
  const branch = gitIn(top, "branch", "--show-current") || undefined;
  // `kind: "t3"` tells the worktree guard this is not a `pnpm wt` step worktree.
  const config = writeWtConfig({
    path: top,
    offset: nextOffset(usedOffsets(main, env)),
    branch,
    kind: T3_KIND,
  });
  install(top);
  return { config, lines: [`Set up the worktree at ${top}.`, portsLine(config)] };
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { lines } = createT3Worktree({
      cwd: process.cwd(),
      install: (dir) =>
        execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd: dir, stdio: "inherit" }),
    });
    console.log(lines.join("\n"));
  } catch (error) {
    console.error(`t3-worktree-create: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
