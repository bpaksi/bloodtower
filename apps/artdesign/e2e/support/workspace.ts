// The e2e run's own packs checkout (issue #997): a temp folder holding copies of `packs/fixture`
// (the base pack and the `test` story), the compile output folder and an empty home folder. The server is started on it with every config variable set, so nothing
// reads a real pack repo or the home folder.
import { cpSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

/** Set by playwright.config.ts in the runner; the workers inherit it. */
export const ROOT_ENV = "GF_E2E_ROOT";

export const BASE_ID = "base";
export const STORY_ID = "test";

export type Workspace = {
  root: string;
  /** ARTDESIGN_PACKS_ROOT: holds `bloodtower-pack-base` and `bloodtower-pack-test`. */
  packsRoot: string;
  baseDir: string;
  storyDir: string;
  /** PACKS_DIR: where compile on save writes the runtime packs. */
  packsDir: string;
  /** HOME for the server, empty. */
  home: string;
};

export function workspaceAt(root: string): Workspace {
  const packsRoot = join(root, "src");
  return {
    root,
    packsRoot,
    baseDir: join(packsRoot, "bloodtower-pack-base"),
    storyDir: join(packsRoot, "bloodtower-pack-test"),
    packsDir: join(root, "out"),
    home: join(root, "home"),
  };
}

/** The workspace for this run, from GF_E2E_ROOT. */
export function workspace(): Workspace {
  const root = process.env[ROOT_ENV];
  if (root === undefined || root === "") {
    throw new Error(
      `${ROOT_ENV} is not set: run the suite with \`pnpm e2e\` (playwright.config.ts).`,
    );
  }
  return workspaceAt(root);
}

/** Make a fresh workspace from `packs/fixture` in `repoRoot`. */
export function makeWorkspace(repoRoot: string): Workspace {
  const ws = workspaceAt(mkdtempSync(join(tmpdir(), "artdesign-e2e-")));
  const fixture = join(repoRoot, "packs", "fixture");
  cpSync(join(fixture, "base"), ws.baseDir, { recursive: true });
  cpSync(join(fixture, "story"), ws.storyDir, { recursive: true });
  mkdirSync(ws.packsDir, { recursive: true });
  mkdirSync(ws.home, { recursive: true });
  return ws;
}
