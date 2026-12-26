// What GitHub's check says about the published version of a pack (#1358). It is read with the `gh`
// command and the sign-in this computer has. ArtDesign holds no key of its own. Server-only.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { errorText } from "../errors.ts";
import { isObject } from "../objects.ts";
import type { CheckRun } from "../sync-state.ts";
import type { Config } from "./config.ts";
import { gitAsk } from "./git.ts";
import { checkFolder, remoteOf } from "./pack-folder.ts";
import { foldersOf } from "./sync.ts";

/** `owner/name` of an address on GitHub. */
export const repositoryOf = (address: string): string | undefined =>
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
    address,
  )?.[1];

/** The newest run's state, from `gh run list --json status,conclusion,url`. */
export function readRuns(runs: unknown, fallback: string): CheckRun {
  if (!Array.isArray(runs))
    return { state: "unknown", url: fallback, why: "The answer of gh was not a list." };
  const run = runs[0];
  if (!isObject(run)) return { state: "waiting", url: fallback };
  const url =
    typeof run.url === "string" && run.url.startsWith("https://github.com/") ? run.url : fallback;
  if (run.status !== "completed") return { state: "running", url };
  return { state: run.conclusion === "success" ? "passed" : "failed", url };
}

type Run = (args: string[]) => Promise<string>;
const gh: Run = async (args) =>
  (
    await promisify(execFile)("gh", args, {
      timeout: 20_000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" },
    })
  ).stdout;

export async function checkRun(config: Config, packId: string, run: Run = gh): Promise<CheckRun> {
  const { dir } = await foldersOf(config, packId);
  try {
    await checkFolder(dir);
  } catch (error) {
    return { state: "unknown", url: null, why: errorText(error) };
  }
  const repository = repositoryOf((await gitAsk(dir, ["remote", "get-url", "origin"])) ?? "");
  const commit = await remoteOf(dir);
  if (!repository || !commit)
    return { state: "unknown", url: null, why: "This pack is not kept on GitHub." };
  const url = `https://github.com/${repository}/actions`;
  try {
    const out = await run(
      [
        "run",
        "list",
        "-R",
        repository,
        "--commit",
        commit,
        "--workflow",
        "check",
        "--event",
        "push",
      ].concat(["--limit", "1", "--json", "status,conclusion,url"]),
    );
    return readRuns(JSON.parse(out), url);
  } catch (error) {
    console.error(`[GF_SYNC] check of ${packId}: ${errorText(error)}`);
    return {
      state: "unknown",
      url,
      why: "ArtDesign cannot read the result on this computer. It uses the `gh` command and its sign-in.",
    };
  }
}
