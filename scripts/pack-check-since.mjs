#!/usr/bin/env node
/*
 * The version of a pack that a push is compared with (#1358), for `.github/workflows/pack-check.yml`:
 * the newest commit under HEAD whose check on `main` has passed. So media with no status keeps failing
 * until it has one, also when a later push has nothing wrong with it. When none has passed yet, it is
 * the commit before the push. When there was none, it prints an empty line and says so.
 *
 * Reads PACK_REPO (the checkout), GITHUB_REPOSITORY, CHECK_WORKFLOW and BEFORE, and asks `gh`. When the
 * runs cannot be read it exits 1: a check that does not know what to compare with must not pass.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const SHA = /^[0-9a-f]{40}$/;

/** `runs` is what `gh run list --json headSha,headBranch,event,conclusion` gives. */
export function sinceCommit({ runs, before, distance }) {
  let found;
  for (const run of runs) {
    if (run.headBranch !== "main" || run.event !== "push" || run.conclusion !== "success") continue;
    if (!SHA.test(run.headSha)) continue;
    const far = distance(run.headSha);
    // 0 is HEAD itself, checked again.
    if (far === undefined || far === 0) continue;
    if (!found || far < found.far) found = { commit: run.headSha, far };
  }
  if (found) return { commit: found.commit, why: "the last version whose check passed" };
  if (SHA.test(before) && distance(before))
    return { commit: before, why: "the version before this push: no check has passed yet" };
  return { commit: "", why: "nothing to compare with: this is the first version" };
}

/** How many commits HEAD is ahead of `commit`, or undefined when it is not in HEAD's history. */
export const distanceIn = (repo) => (commit) => {
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: "pipe" }).trim();
  try {
    git("merge-base", "--is-ancestor", commit, "HEAD");
  } catch {
    // Exit 1: not under HEAD. 128: this history does not have it. Neither can be compared with.
    return undefined;
  }
  return Number(git("rev-list", "--count", `${commit}..HEAD`));
};

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { PACK_REPO, GITHUB_REPOSITORY, CHECK_WORKFLOW, BEFORE = "" } = process.env;
  const runs = JSON.parse(
    execFileSync(
      "gh",
      ["run", "list", "-R", GITHUB_REPOSITORY, "--workflow", CHECK_WORKFLOW].concat(
        ["--branch", "main", "--event", "push", "--status", "success", "--limit", "100"],
        ["--json", "headSha,headBranch,event,conclusion"],
      ),
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    ),
  );
  const { commit, why } = sinceCommit({ runs, before: BEFORE, distance: distanceIn(PACK_REPO) });
  console.error(`Compared with ${commit || "nothing"}: ${why}.`);
  console.log(commit);
}
