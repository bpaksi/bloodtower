// Getting the newest version of a pack, and saying what in it is not published (#1358). Server-only.
import { join } from "node:path";
import { errorText, GfError } from "../errors.ts";
import type { SyncState, Trouble } from "../sync-state.ts";
import type { Config } from "./config.ts";
import { git, gitAsk } from "./git.ts";
import { changesOf } from "./pack-changes.ts";
import {
  checkFolder,
  fetchMain,
  fetchMedia,
  headOf,
  isAncestor,
  moveTo,
  recover,
  remoteOf,
  stage,
  told,
  treeOf,
  versionAt,
} from "./pack-folder.ts";
import { listPacks } from "./packs.ts";
import { serialize } from "./serialize.ts";

const state = globalThis as typeof globalThis & { artdesignSync?: Map<string, Promise<unknown>> };

/** One open or publish at a time for each pack folder. Saves do not wait for it. */
export async function exclusive<T>(dir: string, job: () => Promise<T>): Promise<T> {
  state.artdesignSync ??= new Map();
  const before = state.artdesignSync.get(dir) ?? Promise.resolve();
  // A failure is the business of the one who asked. The next one starts all the same.
  const mine = before.then(job, job);
  state.artdesignSync.set(dir, mine);
  return mine;
}

export type Folders = { pack: string; dir: string; base: { pack: string; dir: string } | null };

/** The folder of a pack, and of the base under a story. */
export async function foldersOf(config: Config, packId: string): Promise<Folders> {
  const packs = await listPacks(config);
  const found = packs.find((pack) => pack.id === packId);
  if (!found) throw new GfError("GF_PACK_UNKNOWN", `no pack "${packId}" in ${config.packsRoot}.`);
  const base =
    found.kind === "story"
      ? packs.find((pack) => pack.kind === "base" && pack.id === found.extends)
      : undefined;
  return {
    pack: packId,
    dir: found.dir,
    base: base?.id === undefined ? null : { pack: base.id, dir: base.dir },
  };
}

/** Copies of files that an interrupted update could not place. Beside the packs, never in one. */
export const keptFolder = (config: Config) => join(config.packsRoot, ".artdesign-kept");

export function troubleOf(error: unknown, where: string): Trouble {
  const gf = told(error);
  console.error(`[${gf.code}] ${where}: ${gf.more?.details ?? errorText(gf)}`);
  return { code: gf.code, message: gf.message, ...gf.more };
}

const nothing = (pack: string): SyncState => ({
  pack,
  changes: [],
  leftOut: [],
  seen: null,
  waiting: 0,
  moved: false,
  unmarked: [],
  trouble: null,
  baseChanges: 0,
});

/** What the folder has that GitHub's `main`, as last fetched, has not. Expects `serialize`. */
export async function unpublished(
  dir: string,
  pack: string,
): Promise<SyncState & { ancestor: string; tree: string; head: string; remote: string }> {
  await checkFolder(dir);
  const remote = await remoteOf(dir);
  if (!remote)
    throw new GfError(
      "GF_SYNC_FOLDER",
      `${pack} has never been compared with GitHub on this computer.`,
    );
  const head = await headOf(dir);
  const ancestor = await gitAsk(dir, ["merge-base", head, remote]);
  if (!ancestor)
    throw new GfError("GF_SYNC_FOLDER", `${pack} here and on GitHub have no history in common.`);
  const { tree, leftOut } = await stage(dir);
  const changes =
    tree === (await treeOf(dir, ancestor))
      ? []
      : changesOf(await versionAt(dir, ancestor), await versionAt(dir, tree));
  const differs = tree !== (await treeOf(dir, ancestor));
  // The order of the beats, say, or commits that undo each other.
  if (changes.length === 0 && (differs || !(await isAncestor(dir, head, remote))))
    changes.push({ key: "setting:order", what: "changed" });
  return {
    ...nothing(pack),
    changes,
    leftOut,
    seen: `${ancestor}.${tree}`,
    waiting: Number(await git(dir, ["rev-list", "--count", `${head}..${remote}`])),
    ancestor,
    tree,
    head,
    remote,
  };
}

const plainState = (found: Awaited<ReturnType<typeof unpublished>>): SyncState => {
  const { ancestor: _a, tree: _t, head: _h, remote: _r, ...rest } = found;
  return rest;
};

/** The state for the page. A folder that cannot be published is an answer, not a failure. */
export async function lookAt(dir: string, pack: string): Promise<SyncState> {
  try {
    return plainState(await serialize(() => unpublished(dir, pack)));
  } catch (error) {
    return { ...nothing(pack), trouble: troubleOf(error, `look at ${pack}`) };
  }
}

/** Bring one folder up to date when nothing in it is unpublished. */
async function refresh(dir: string, pack: string, keep?: string): Promise<SyncState> {
  let moved = false;
  let unmarked: string[] = [];
  let trouble: Trouble | null = null;
  try {
    await serialize(async () => {
      await checkFolder(dir);
      const found = await recover(dir, keep);
      moved = found.finished;
      if (found.kept.length > 0)
        trouble = {
          code: "GF_SYNC_KEPT",
          message: `The update is finished. ${found.kept.length === 1 ? "A copy of the file it replaced is" : "Copies of the files it replaced are"} kept at ${found.kept.join(", ")}.`,
        };
    });
    await fetchMain(dir);
    const from = await headOf(dir);
    const to = await remoteOf(dir);
    if (to && from !== to && (await isAncestor(dir, from, to))) {
      const clean = async () =>
        (await headOf(dir)) === from && (await stage(dir)).tree === (await treeOf(dir, from));
      if (await serialize(clean)) {
        await fetchMedia(dir, to);
        await serialize(async () => {
          // Saved meanwhile? Then it stays as it is, and Publish brings the newer version in.
          if (!(await clean())) return;
          await moveTo(dir, from, to);
          moved = true;
          unmarked = await unmarkedIn(dir, from, to);
        });
      }
    }
  } catch (error) {
    trouble = troubleOf(error, `get the newest ${pack}`);
  }
  const now = await lookAt(dir, pack);
  return { ...now, moved, unmarked, trouble: trouble ?? now.trouble };
}

/** Media that is newer in `to` and has no status: the game takes it for final (DEC-384). */
export const unmarkedIn = async (dir: string, from: string, to: string): Promise<string[]> =>
  changesOf(await versionAt(dir, from), await versionAt(dir, to))
    .filter((change) => change.mark === "unmarked")
    .map((change) => change.key);

const withBase = (own: SyncState, base: SyncState | null): SyncState => ({
  ...own,
  moved: own.moved || base?.moved === true,
  unmarked: [...own.unmarked, ...(base?.unmarked ?? [])],
  trouble:
    own.trouble ??
    (base?.trouble ? { ...base.trouble, message: `The base pack: ${base.trouble.message}` } : null),
  baseChanges: base?.changes.length ?? 0,
});

/** Get the newest version of a pack and its base. `keep`: the author chose to finish an interrupted update. */
export async function openPack(config: Config, packId: string, keep = false): Promise<SyncState> {
  const { dir, base } = await foldersOf(config, packId);
  const place = keep ? keptFolder(config) : undefined;
  const get = (at: { pack: string; dir: string }) =>
    exclusive(at.dir, () => refresh(at.dir, at.pack, place));
  const [own, under] = await Promise.all([get({ pack: packId, dir }), base ? get(base) : null]);
  return withBase(own, under);
}

/** What is not published now. Asks nobody but this computer. */
export async function lookPack(config: Config, packId: string): Promise<SyncState> {
  const { dir, base } = await foldersOf(config, packId);
  const own = await lookAt(dir, packId);
  return withBase(own, base ? await lookAt(base.dir, base.pack) : null);
}
