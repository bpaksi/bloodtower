// Publishing a pack to GitHub's `main` (#1358). Only the author's click on Publish gets here: the one
// importer is `app/api/publish/route.ts` (guardrail.test.ts). Server-only.
//
// 1. Here: exactly what the author was shown becomes a commit.
// 2. Network: get what is newer on GitHub, with its pictures and sounds.
// 3. Here: bring that in piece by piece, or ask. Then check the pack as a whole.
// 4. Network: push the commit that was checked. Never forced.
import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { sourcePackSchema } from "@dark-tower/pack-core";
import { compilePack } from "@dark-tower/pack-core/compiler";
import { draftGuard } from "@dark-tower/pack-core/studio";
import { parseAuthoring } from "../authoring.ts";
import { GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import type { Change, Choices, PublishResult, Question } from "../sync-state.ts";
import type { Config } from "./config.ts";
import { GitError, git, NETWORK } from "./git.ts";
import { mergePacks, PACK, type PackVersion, SIDECAR } from "./pack-changes.ts";
import {
  BRANCH,
  buildTree,
  checkFolder,
  checkIdentity,
  checkPointers,
  commitTree,
  fetchMain,
  fetchMedia,
  freshIndex,
  headOf,
  isAncestor,
  moveTo,
  record,
  recover,
  remoteOf,
  stage,
  told,
  treeOf,
  versionAt,
} from "./pack-folder.ts";
import { serialize } from "./serialize.ts";
import { exclusive, foldersOf, lookPack, unmarkedIn, unpublished } from "./sync.ts";

const TRIES = 3;

const wrong = (message: string, files?: string[]) =>
  new GfError("GF_SYNC_CHECK", message, files ? { more: { files } } : undefined);

function messageFor(pack: string, changes: readonly Change[]): string {
  const lines = changes.map(
    ({ key, what, mark }) =>
      `- ${what}: ${key.replace(/^(assets|file|setting):/, "")}${mark === "final" ? " (final)" : ""}`,
  );
  const more = lines.length > 60 ? [`- and ${lines.length - 60} more`] : [];
  const count = `${changes.length} ${changes.length === 1 ? "change" : "changes"}`;
  return `chore(${pack}): publish ${count} from ArtDesign\n\n${[...lines.slice(0, 60), ...more].join("\n")}\n`;
}

/** A file the pack names has to go with it. */
function checkNamed(dir: string, version: PackVersion): void {
  const names = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      if (extname(value) && !value.includes("\n") && !value.split("/").includes(".."))
        names.add(value);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (isObject(value)) Object.values(value).forEach(walk);
  };
  walk(version.docs[PACK]);
  const left = [...names].filter(
    (name) => !version.files.has(name) && !(name in version.docs) && existsSync(join(dir, name)),
  );
  if (left.length > 0)
    throw wrong(
      `The pack uses ${left.join(", ")}, but git is told to ignore ${left.length === 1 ? "it" : "them"}, so GitHub would not get ${left.length === 1 ? "it" : "them"}.`,
      left,
    );
}

function checkMerged(files: ReadonlyMap<string, string>, docs: PackVersion["docs"]): void {
  // A file here and a folder there: git would keep only one of them.
  for (const file of files.keys())
    for (let at = file.indexOf("/"); at !== -1; at = file.indexOf("/", at + 1))
      if (files.has(file.slice(0, at)))
        throw wrong(
          `${file.slice(0, at)} is a file in one version and a folder in the other (${file}). Rename yours, then publish again. Nothing was changed.`,
          [file.slice(0, at), file],
        );
  const parsed = sourcePackSchema.safeParse(docs[PACK]);
  if (!parsed.success)
    throw wrong(
      `Your changes and the newer ones on GitHub do not fit together: ${parsed.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}. Nothing was changed.`,
    );
  if (docs[SIDECAR] === undefined) return;
  const notes = parseAuthoring(docs[SIDECAR]);
  if (!notes.ok) throw wrong(`${SIDECAR} does not fit together: ${notes.issues.join("; ")}.`);
}

/** The pack as a whole, drafts allowed. */
async function checkPack(dir: string, baseDir: string | undefined, since: string): Promise<void> {
  const report = await compilePack({ sourceDir: dir, baseDir, mode: "dev", checkOnly: true });
  if (!report.ok) {
    const lines = report.errors.map((issue) => `${issue.path}: ${issue.message}`);
    throw new GfError(
      "GF_SYNC_CHECK",
      `The pack has ${lines.length === 1 ? "a mistake" : `${lines.length} mistakes`}, so it was not published: ${lines.slice(0, 3).join("; ")}`,
      { more: { details: lines.join("\n") } },
    );
  }
  const { refused } = await draftGuard(dir, since);
  if (refused.length > 0)
    throw wrong(
      `These have no status, and the game would take them for final: ${refused.map((item) => item.id).join(", ")}. Mark each as a draft, or approve it.`,
    );
}

type Round = { questions: Question[] } | { commit: string; unmarked: string[] };

/** Bring in what is newer on GitHub, and check the result. Expects `serialize`. */
async function bringTogether(
  dir: string,
  baseDir: string | undefined,
  ours: string,
  remote: string,
  choices: Choices,
): Promise<Round> {
  const untouched = async (commit: string) =>
    (await headOf(dir)) === commit && (await stage(dir)).tree === (await treeOf(dir, commit));
  const stale = () =>
    new GfError(
      "GF_SYNC_STALE",
      "The list has changed while the pack was being published: something was saved, or the newer version brought files of yours into it. Nothing went to GitHub, and all your work is here. Look at the list and publish again.",
    );
  if (!(await untouched(ours))) throw stale();
  let commit = ours;
  let unmarked: string[] = [];
  if (!(await isAncestor(dir, remote, ours))) {
    const ancestor = await git(dir, ["merge-base", ours, remote]);
    unmarked = await unmarkedIn(dir, ancestor, remote);
    if (ancestor === ours) commit = remote;
    else {
      const [base, mine, theirs] = await Promise.all(
        [ancestor, ours, remote].map((at) => versionAt(dir, at)),
      );
      if (!base || !mine || !theirs) throw new GfError("GF_SYNC", "A version is missing.");
      const { questions, merged } = mergePacks(base, mine, theirs, choices);
      if (questions.length > 0) return { questions };
      checkMerged(merged.files, merged.docs);
      const tree = await buildTree(dir, merged.files, merged.docs, [mine, theirs]);
      // The author's commit first: the check on GitHub reads the first line of parents for secrets.
      commit = await commitTree(
        dir,
        tree,
        [ours, remote],
        "chore: bring in what is newer on GitHub\n",
      );
    }
    await moveTo(dir, ours, commit);
  }
  await checkPack(dir, baseDir, remote);
  if (!(await untouched(commit))) throw stale();
  return { commit, unmarked };
}

async function push(dir: string, commit: string): Promise<"done" | "behind"> {
  await git(dir, [...NETWORK, "lfs", "push", "origin", commit], { timeout: 60 * 60_000 });
  try {
    await git(
      dir,
      [...NETWORK, "push", "--porcelain", "origin", `${commit}:refs/heads/${BRANCH}`],
      {
        timeout: 10 * 60_000,
      },
    );
    return "done";
  } catch (error) {
    // Somebody else published in between.
    if (
      error instanceof GitError &&
      /\[rejected\]|\[remote rejected\] \((incorrect old value|cannot lock ref|failed to update ref)/.test(
        error.output,
      )
    )
      return "behind";
    throw error;
  }
}

export async function publishPack(
  config: Config,
  packId: string,
  seen: string,
  choices: Choices = {},
): Promise<PublishResult> {
  const { dir, base } = await foldersOf(config, packId);
  const answer = async (
    outcome: PublishResult["outcome"],
    more: { questions?: Question[]; unmarked?: string[] } = {},
  ): Promise<PublishResult> => ({
    outcome,
    questions: more.questions ?? [],
    state: { ...(await lookPack(config, packId)), unmarked: more.unmarked ?? [] },
  });
  try {
    return await exclusive(dir, async () => {
      const ours = await serialize(async () => {
        await checkFolder(dir);
        await recover(dir);
        await git(dir, ["lfs", "version"]);
        await checkIdentity(dir);
        const found = await unpublished(dir, packId);
        if (found.seen !== seen) return "changed" as const;
        if (found.changes.length === 0) return "nothing" as const;
        const now = await versionAt(dir, found.tree);
        await checkPointers(dir, now, await versionAt(dir, found.ancestor));
        checkNamed(dir, now);
        if (found.tree === (await treeOf(dir, found.head))) {
          await freshIndex(dir);
          return { commit: found.head };
        }
        const commit = await commitTree(
          dir,
          found.tree,
          [found.head],
          messageFor(packId, found.changes),
        );
        await record(dir, commit, found.head);
        return { commit };
      });
      if (typeof ours === "string") return answer(ours);
      let { commit } = ours;
      const unmarked = new Set<string>();
      for (let round = 0; round < TRIES; round++) {
        await fetchMain(dir);
        const remote = await remoteOf(dir);
        if (!remote)
          throw new GfError("GF_SYNC_FOLDER", `GitHub has no "${BRANCH}" for ${packId}.`);
        if (!(await isAncestor(dir, remote, commit))) await fetchMedia(dir, remote);
        const result = await serialize(() =>
          bringTogether(dir, base?.dir, commit, remote, choices),
        );
        if ("questions" in result) return answer("questions", { questions: result.questions });
        commit = result.commit;
        for (const key of result.unmarked) unmarked.add(key);
        if ((await push(dir, commit)) === "done")
          return answer("published", { unmarked: [...unmarked] });
      }
      throw new GfError(
        "GF_SYNC_REFUSED",
        "Others keep publishing this pack at the same moment. Your work is saved here. Publish again in a minute.",
      );
    });
  } catch (error) {
    throw told(error);
  }
}
