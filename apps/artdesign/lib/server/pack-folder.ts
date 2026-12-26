// A pack folder as a git clone (#1358): what state it is in, what in it is not published, and moving
// it to a newer commit without ever losing work. Server-only.
//
// The functions that write to the folder expect `serialize` to be held. The ones that use the network
// must not hold it: no save waits for a connection.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import { errorText, GfError } from "../errors.ts";
import { GitError, git, gitAsk, gitBytes, NETWORK, parts } from "./git.ts";
import { isPointer } from "./media-file.ts";
import { PACK, type PackVersion, SIDECAR } from "./pack-changes.ts";

export const BRANCH = "main";
const HEAD_REF = `refs/heads/${BRANCH}`;
export const REMOTE_REF = `refs/remotes/origin/${BRANCH}`;
/** In the pack's `.git` folder while the pack is being moved to another commit. */
export const NOTE = "artdesign-move.json";

const MEDIA = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".wav", ".mp3", ".m4a", ".ogg"]);
const WORDS = new Set([".json", ".md", ".yaml", ".yml"]);
const isMedia = (file: string) => MEDIA.has(extname(file).toLowerCase());

const folderError = (message: string, details?: string) =>
  new GfError("GF_SYNC_FOLDER", message, { more: { details } });

const LFS =
  "Git LFS could not get or send a picture or a sound. Check that it is installed (`git lfs install`). Your work is still here.";

/** Git's failure in the author's words, with git's own under Details. */
export function told(error: unknown): GfError {
  if (error instanceof GfError) return error;
  if (!(error instanceof GitError))
    return new GfError("GF_SYNC", errorText(error), { cause: error });
  const said = error.output;
  const more = { details: error.message };
  const as = (code: ConstructorParameters<typeof GfError>[0], message: string) =>
    new GfError(code, message, { cause: error, more });
  if (error.exit === null && !error.timedOut)
    return as("GF_SYNC", "Git could not be started on this computer.");
  if (/index\.lock|\.lock': File exists/i.test(said))
    return as(
      "GF_SYNC_FOLDER",
      "Another program is using this pack's git folder. Close it, or wait until it is done, and try again. Nothing was changed.",
    );
  if (/untracked working tree files would be|would lose untracked files/i.test(said)) {
    const files = said.split("\n").flatMap((line) => (/^\t/.test(line) ? [line.trim()] : []));
    return new GfError(
      "GF_SYNC_FOLDER",
      `The newer version on GitHub brings ${files.join(", ") || "a file"}, and this folder has its own file with that name, which was never published. Nothing was overwritten. Rename or move yours, then try again.`,
      { cause: error, more: { ...more, files } },
    );
  }
  if (
    /git-lfs|git lfs|'lfs' is not a git command|smudge filter|clean filter|Object does not exist|\[404\]/i.test(
      said,
    ) &&
    !/resolve host|no such host|dial tcp|timeout|timed out/i.test(said)
  )
    return as("GF_SYNC_LFS", LFS);
  if (
    /Authentication failed|could not read (Username|Password)|Permission denied|access denied|\b40[13]\b|not authorized|Repository not found/i.test(
      said,
    )
  )
    return as(
      "GF_SYNC_REFUSED",
      "GitHub does not accept this computer's sign-in for this pack. Your work is still here.",
    );
  if (/\[remote rejected\]|pre-receive hook|protected branch|GH0\d\d/i.test(said))
    return as("GF_SYNC_REFUSED", "GitHub refused the change. Your work is still here.");
  if (
    error.timedOut ||
    /resolve host|no such host|dial tcp|unable to access|Connection|Network is unreachable|timed out|Operation too slow|Could not read from remote|does not appear to be a git repository/i.test(
      said,
    )
  )
    return as(
      "GF_SYNC_OFFLINE",
      "GitHub cannot be reached. Your work is still here. Try again later.",
    );
  if (error.message.startsWith("git lfs:")) return as("GF_SYNC_LFS", LFS);
  return as("GF_SYNC", "Git could not do that. Your work is still here.");
}

const gitDir = (dir: string) => git(dir, ["rev-parse", "--absolute-git-dir"]);
export const headOf = (dir: string) => git(dir, ["rev-parse", "--verify", "HEAD^{commit}"]);
export const treeOf = (dir: string, commit: string) =>
  git(dir, ["rev-parse", "--verify", `${commit}^{tree}`]);

/** The commit of GitHub's `main` as last fetched. */
export const remoteOf = (dir: string) =>
  gitAsk(dir, ["rev-parse", "--verify", "--quiet", `${REMOTE_REF}^{commit}`]);

/** Refuses a folder this must not touch, with the reason. Changes nothing. */
export async function checkFolder(dir: string): Promise<void> {
  const name = basename(dir);
  const top = await gitAsk(dir, ["rev-parse", "--show-toplevel"]);
  // Git would answer for a repository further up.
  if (!top || (await realpath(top)) !== (await realpath(dir)))
    throw folderError(
      `${name} is not a copy of a repository on GitHub, so it cannot be published.`,
    );
  const branch = await gitAsk(dir, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const own = await gitDir(dir);
  for (const state of [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-merge",
    "rebase-apply",
  ])
    if (existsSync(join(own, state)))
      throw folderError(
        `Somebody began a merge or something like it in ${name} and has not finished it. ArtDesign leaves it alone until that is done.`,
        `${state} in ${own}`,
      );
  if (branch !== BRANCH)
    throw folderError(
      `${name} is on ${branch ? `the branch "${branch}"` : "no branch"}, and packs are published from "${BRANCH}". ArtDesign leaves it alone.`,
    );
  if (!(await gitAsk(dir, ["remote", "get-url", "origin"])))
    throw folderError(`${name} does not know where it is on GitHub (no "origin").`);
}

/** One version of a pack: a commit, or a tree. */
export async function versionAt(dir: string, commit: string): Promise<PackVersion> {
  const files = new Map<string, string>();
  const docs: PackVersion["docs"] = {};
  for (const line of parts(await git(dir, ["ls-tree", "-r", "-z", "--full-tree", commit]))) {
    // Only the first tab: a file's name may hold one.
    const tab = line.indexOf("\t");
    const [meta, file] = [line.slice(0, tab), line.slice(tab + 1)];
    const [mode, , id = ""] = meta.split(" ");
    if (file === PACK || file === SIDECAR) {
      try {
        docs[file] = JSON.parse(await git(dir, ["cat-file", "blob", id]));
      } catch (error) {
        throw new GfError("GF_SYNC_CHECK", `${file} cannot be read: ${errorText(error)}`, {
          cause: error,
        });
      }
    } else files.set(file, `${mode} ${id}`);
  }
  return { commit, files, docs };
}

/** Run with an index of its own, so the pack's real one stays as it is. */
async function withIndex<T>(
  dir: string,
  start: "copy" | "empty",
  job: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const own = await gitDir(dir);
  const file = join(own, `artdesign-index-${randomUUID()}`);
  try {
    // A copy knows which files have not been touched, so they are not all read again.
    if (start === "copy" && existsSync(join(own, "index"))) {
      const { mtimeMs } = await stat(join(own, "index"));
      await copyFile(join(own, "index"), file);
      // Git reads a file again when it is not older than the index. With the time of the copy, a file
      // saved in the same moment and of the same length would pass for unchanged.
      const second = Math.floor(mtimeMs / 1000);
      await utimes(file, second, second);
    }
    return await job({ GIT_INDEX_FILE: file });
  } finally {
    await rm(file, { force: true });
  }
}

export type Staged = { tree: string; leftOut: string[] };

/** What the folder holds now, as a git tree. The folder and its index stay as they are. */
export async function stage(dir: string): Promise<Staged> {
  return withIndex(dir, "copy", async (env) => {
    await git(dir, ["read-tree", "-i", "-m", "HEAD"], { env });
    await git(dir, ["add", "-u", "--", "."], { env });
    const found = parts(
      await git(dir, ["ls-files", "--others", "--exclude-standard", "-z"], { env }),
    );
    const [mine, leftOut]: [string[], string[]] = [[], []];
    for (const file of found) {
      const plain = !file.split("/").some((part) => part.startsWith("."));
      const kind = extname(file).toLowerCase();
      const pack = plain && (MEDIA.has(kind) || WORDS.has(kind));
      (pack && (await lstat(join(dir, file))).isFile() ? mine : leftOut).push(file);
    }
    if (mine.length > 0)
      await git(
        dir,
        ["--literal-pathspecs", "add", "--pathspec-from-file=-", "--pathspec-file-nul"],
        { env, input: mine.join("\0") },
      );
    return { tree: await git(dir, ["write-tree"], { env }), leftOut };
  });
}

/** Media must be in Git LFS. `files` are the ones that changed. */
export async function checkPointers(
  dir: string,
  version: PackVersion,
  before: PackVersion,
): Promise<void> {
  const wrong: string[] = [];
  for (const [file, id] of version.files) {
    if (!isMedia(file) || before.files.get(file) === id) continue;
    const oid = id.split(" ")[1] ?? "";
    const size = Number(await git(dir, ["cat-file", "-s", oid]));
    if (size > 1024 || !isPointer(await gitBytes(dir, ["cat-file", "blob", oid]))) wrong.push(file);
  }
  if (wrong.length > 0)
    throw new GfError(
      "GF_SYNC_LFS",
      `Pictures and sounds go to GitHub through Git LFS, and this pack does not send ${wrong.join(", ")} that way. Check that Git LFS is installed (\`git lfs install\`) and that the pack's .gitattributes names ${[...new Set(wrong.map((file) => extname(file)))].join(" and ")}.`,
      { more: { files: wrong } },
    );
}

/** Git needs a name for what is published. */
export async function checkIdentity(dir: string): Promise<void> {
  for (const [key, env] of [
    ["user.name", "GIT_AUTHOR_NAME"],
    ["user.email", "GIT_AUTHOR_EMAIL"],
  ] as const)
    if (!process.env[env] && !(await gitAsk(dir, ["config", "--get", key])))
      throw new GfError(
        "GF_SYNC_IDENTITY",
        `Git on this computer has no ${key}, and what you publish carries it. Set it once with \`git config --global ${key} "…"\`.`,
      );
}

export const commitTree = (
  dir: string,
  tree: string,
  parents: readonly string[],
  message: string,
): Promise<string> =>
  git(dir, ["commit-tree", tree, ...parents.flatMap((parent) => ["-p", parent])], {
    input: message,
  });

/** Put `main` on a commit whose tree is what the folder already holds. */
export async function record(dir: string, commit: string, from: string): Promise<void> {
  await git(dir, ["update-ref", "-m", "ArtDesign: publish", HEAD_REF, commit, from]);
  await freshIndex(dir);
}

/** Read the index again from HEAD. The folder must hold exactly HEAD. */
export async function freshIndex(dir: string): Promise<void> {
  await git(dir, ["read-tree", "-i", "-m", "HEAD"]);
  // It exits 1 for a file that differs. There is none, or `git` itself refuses what follows.
  await gitAsk(dir, ["update-index", "-q", "--refresh"]);
}

/** A tree of these files and documents, beside the folder. */
export async function buildTree(
  dir: string,
  files: ReadonlyMap<string, string>,
  docs: PackVersion["docs"],
  like: readonly PackVersion[],
): Promise<string> {
  const lines = [...files].map(([file, id]) => `${id}\t${file}`);
  for (const [name, value] of Object.entries(docs)) {
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const same = like.find(
      (version) => JSON.stringify(version.docs[name as typeof PACK]) === JSON.stringify(value),
    );
    // A document nobody had to merge stays byte for byte as it was written.
    const id = same
      ? await git(dir, ["rev-parse", `${same.commit}:${name}`])
      : await git(dir, ["hash-object", "-w", "--stdin"], { input: text });
    lines.push(`100644 ${id}\t${name}`);
  }
  return withIndex(dir, "empty", async (env) => {
    await git(dir, ["update-index", "-z", "--index-info"], {
      env,
      input: lines.map((line) => `${line}\0`).join(""),
    });
    return git(dir, ["write-tree"], { env });
  });
}

export const fetchMain = (dir: string) =>
  git(dir, [...NETWORK, "fetch", "--no-tags", "origin", `+${HEAD_REF}:${REMOTE_REF}`], {
    timeout: 90_000,
  });

type Need = { oid: string; size: number; file: string };

async function pointerAt(dir: string, id: string, file: string): Promise<Need | undefined> {
  if (Number(await git(dir, ["cat-file", "-s", id])) > 1024) return undefined;
  const data = await gitBytes(dir, ["cat-file", "blob", id]);
  if (!isPointer(data)) return undefined;
  const text = data.toString("utf8");
  const oid = /^oid sha256:([0-9a-f]{64})$/m.exec(text)?.[1];
  const size = /^size (\d+)$/m.exec(text)?.[1];
  return oid && size ? { oid, size: Number(size), file } : undefined;
}

/** Where Git LFS keeps what it has. */
async function mediaStore(dir: string): Promise<string> {
  const env = await git(dir, ["lfs", "env"]);
  return /^LocalMediaDir=(.+)$/m.exec(env)?.[1] ?? join(await gitDir(dir), "lfs", "objects");
}
const inStore = (store: string, oid: string) => join(store, oid.slice(0, 2), oid.slice(2, 4), oid);

/** Bring the pictures and sounds of a commit here, before anything in the folder moves. */
export async function fetchMedia(dir: string, commit: string): Promise<void> {
  await git(dir, [...NETWORK, "lfs", "fetch", "origin", commit], { timeout: 30 * 60_000 });
}

type Step = { file: string; was: string | undefined; is: string | undefined; mode: string };

const NONE = /^0+$/;
/** What moving from one commit to another does to each file. */
async function stepsOf(dir: string, from: string, to: string): Promise<Step[]> {
  const raw = parts(
    await git(dir, ["diff-tree", "-r", "-z", "--raw", "--no-renames", "--no-abbrev", from, to]),
  );
  const steps: Step[] = [];
  for (let at = 0; at + 1 < raw.length; at += 2) {
    const [, mode = "", was = "", is = ""] = (raw[at] ?? "").split(" ");
    const id = (value: string) => (NONE.test(value) ? undefined : value);
    steps.push({ file: raw[at + 1] ?? "", was: id(was), is: id(is), mode });
  }
  return steps;
}

/** Every picture and sound the move needs is here. Otherwise nothing may move. */
async function checkMedia(dir: string, steps: readonly Step[]): Promise<void> {
  const needed = (
    await Promise.all(
      steps.map((step) => (step.is ? pointerAt(dir, step.is, step.file) : undefined)),
    )
  ).filter((need) => need !== undefined);
  if (needed.length === 0) return;
  const store = await mediaStore(dir);
  const missing: string[] = [];
  for (const need of needed) {
    const size = await stat(inStore(store, need.oid)).then(
      (found) => found.size,
      () => -1,
    );
    if (size !== need.size) missing.push(need.file);
  }
  if (missing.length > 0)
    throw new GfError(
      "GF_SYNC_LFS",
      `GitHub did not give ${missing.length === 1 ? "a file" : `${missing.length} files`} of the newer version: ${missing.join(", ")}. The pack stays at the version it had, and your work is still here.`,
      { more: { files: missing } },
    );
}

type Note = { from: string; to: string; pid?: number; began?: string };

/** When a process began, so a number that was given to another program is not taken for it. */
async function processOf(pid: number): Promise<string | undefined> {
  try {
    const { stdout } = await promisify(execFile)("ps", ["-o", "lstart=", "-p", String(pid)], {
      env: { ...process.env, LC_ALL: "C" },
    });
    return stdout.trim() || undefined;
  } catch {
    // `ps` exits 1 for a process that is gone.
    return undefined;
  }
}

/** No save goes into a folder that is between two commits: it would look like a crash's leftover. */
export function checkMoving(dir: string): void {
  if (existsSync(join(dir, ".git", NOTE)))
    throw new GfError(
      "GF_SYNC_BUSY",
      "An update of this pack is not finished, so nothing is saved now. Your words stay here. Reload the page to finish it.",
    );
}

/**
 * Move a folder with nothing unpublished in it from one commit to a later one. Git writes the files and
 * then `main`. A note says so meanwhile, for `recover`.
 */
export async function moveTo(dir: string, from: string, to: string): Promise<void> {
  const steps = await stepsOf(dir, from, to);
  await checkMedia(dir, steps);
  await freshIndex(dir);
  const file = join(await gitDir(dir), NOTE);
  const note: Note = { from, to };
  await writeFile(file, JSON.stringify(note));
  let noted: Promise<void> = Promise.resolve();
  try {
    // No time limit: stopped halfway, it leaves half of the files.
    await git(dir, ["merge", "--ff-only", "--no-overwrite-ignore", "--no-stat", to], {
      started: (pid) => {
        noted = processOf(pid)
          .then(async (began) => {
            // Beside it, then renamed: git is at work, so the note must never be half written.
            await writeFile(
              `${file}.new`,
              JSON.stringify({ ...note, pid, ...(began ? { began } : {}) }),
            );
            await rename(`${file}.new`, file);
          })
          .catch((error: unknown) => {
            console.error(`[GF_SYNC] cannot write ${file}: ${errorText(error)}`);
          });
      },
    });
  } catch (error) {
    await noted;
    // Refused, with every file as it was? Then there is nothing to finish. A git that was stopped may
    // have left its lock, which only `recover` may remove.
    const refused = !(error instanceof GitError) || error.exit !== null;
    if (refused && (await stage(dir).catch(() => undefined))?.tree === (await treeOf(dir, from)))
      await rm(file, { force: true });
    throw error;
  }
  await noted;
  await rm(file, { force: true });
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

async function contentIs(
  dir: string,
  id: string | undefined,
  file: string,
  data: Buffer | undefined,
) {
  if (id === undefined || data === undefined)
    return { same: id === undefined && data === undefined, begun: false };
  const pointer = await pointerAt(dir, id, file);
  if (pointer && sha256(data) === pointer.oid) return { same: true, begun: false };
  const blob = await gitBytes(dir, ["cat-file", "blob", id]);
  if (blob.equals(data)) return { same: true, begun: false };
  const whole = pointer
    ? await readFile(inStore(await mediaStore(dir), pointer.oid)).catch(() => blob)
    : blob;
  return { same: false, begun: whole.subarray(0, data.length).equals(data) };
}

/**
 * Finish a move that a crash interrupted. Files that are neither the old nor the new version may hold
 * somebody's work: then nothing happens, unless `keep` names a folder for copies of them.
 */
export async function recover(
  dir: string,
  keep?: string,
): Promise<{ finished: boolean; kept: string[] }> {
  const own = await gitDir(dir);
  const file = join(own, NOTE);
  if (!existsSync(file)) return { finished: false, kept: [] };
  let note: Note;
  try {
    note = JSON.parse(await readFile(file, "utf8")) as Note;
  } catch (error) {
    // The crash came while the note itself was written, before git began.
    console.error(`[GF_SYNC] unreadable ${file}: ${errorText(error)}`);
    await rm(file, { force: true });
    return { finished: false, kept: [] };
  }
  const lock = join(own, "index.lock");
  const running = note.pid === undefined ? undefined : await processOf(note.pid);
  const age = existsSync(lock) ? Date.now() - (await stat(lock)).mtimeMs : Number.POSITIVE_INFINITY;
  // Without a process in the note, only a lock nobody has touched for long is known to be left behind.
  if (
    (running !== undefined && running === note.began) ||
    (note.pid === undefined && age < 600_000)
  )
    throw new GfError(
      "GF_SYNC_BUSY",
      "Git is still bringing this pack up to date. Try again in a moment.",
    );
  const head = await headOf(dir);
  if (head !== note.from) {
    // It had finished, or somebody has sorted it out since.
    if (head === note.to) await rm(lock, { force: true });
    await rm(file, { force: true });
    return { finished: false, kept: [] };
  }
  const steps = await stepsOf(dir, note.from, note.to);
  await checkMedia(dir, steps);
  const other: string[] = [];
  for (const step of steps) {
    const data = await readFile(join(dir, step.file)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return undefined;
      throw error;
    });
    if (data === undefined) continue;
    const [was, is] = [
      await contentIs(dir, step.was, step.file, data),
      await contentIs(dir, step.is, step.file, data),
    ];
    if (!was.same && !is.same && !is.begun) other.push(step.file);
  }
  const kept: string[] = [];
  if (other.length > 0) {
    if (keep === undefined)
      throw new GfError(
        "GF_SYNC_KEPT",
        `An update of this pack was interrupted. ${other.join(", ")} ${other.length === 1 ? "is" : "are"} neither the old version nor the new one, so ${other.length === 1 ? "it" : "they"} may hold your work. Nothing was touched.`,
        { more: { files: other } },
      );
    const place = join(keep, `${basename(dir)}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    for (const name of other) {
      const copy = join(place, name);
      await mkdir(dirname(copy), { recursive: true });
      const data = await readFile(join(dir, name));
      await writeFile(copy, data, { flag: "wx" });
      if (!(await readFile(copy)).equals(data))
        throw folderError(`The copy of ${name} is not whole. Nothing was touched.`, copy);
      kept.push(copy);
    }
  }
  await rm(lock, { force: true });
  await git(dir, ["read-tree", note.to]);
  const written = steps.filter((step) => step.is !== undefined).map((step) => step.file);
  if (written.length > 0)
    await git(dir, ["checkout-index", "-f", "-z", "--stdin"], {
      input: written.map((name) => `${name}\0`).join(""),
    });
  for (const step of steps)
    if (step.is === undefined) await rm(join(dir, step.file), { force: true });
  await git(dir, ["update-ref", "-m", "ArtDesign: finish an update", HEAD_REF, note.to, note.from]);
  await gitAsk(dir, ["update-index", "-q", "--refresh"]);
  await rm(file, { force: true });
  return { finished: true, kept };
}

export const isAncestor = async (dir: string, older: string, newer: string): Promise<boolean> =>
  (await gitAsk(dir, ["merge-base", "--is-ancestor", older, newer])) !== undefined;

/** The bytes of a file in a commit, from Git LFS when it is kept there. */
export async function fileAt(dir: string, commit: string, file: string): Promise<Buffer> {
  const id = await gitAsk(dir, ["rev-parse", "--verify", "--quiet", `${commit}:${file}`]);
  if (!id) throw new GfError("GF_MEDIA_MISSING", `no file ${file} in that version.`);
  const pointer = await pointerAt(dir, id, file);
  if (!pointer) return gitBytes(dir, ["cat-file", "blob", id]);
  try {
    return await readFile(inStore(await mediaStore(dir), pointer.oid));
  } catch (error) {
    throw new GfError("GF_MEDIA_ELSEWHERE", `${file} of that version is not on this computer.`, {
      cause: error,
    });
  }
}
