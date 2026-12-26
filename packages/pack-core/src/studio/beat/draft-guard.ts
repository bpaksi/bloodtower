// The draft guard (#1315). An asset with no status counts as final, so one that is added without a
// status looks approved. Compared with an earlier version of the pack, new or changed media must say
// `draft`, and everything newly `final` is listed for the person to see (DEC-384). Reads only.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { SOURCE_FILE } from "../../compiler/compile.ts";
import { errorText, isMediaKind, STUDIO_CODE, StudioError } from "../pack.ts";
import { isFile } from "../single.ts";

type Json = Record<string, unknown>;

export interface GuardItem {
  id: string;
  files: string[];
  message: string;
}

export interface GuardReport {
  /** New or changed media, or a Tower cue, with no status. */
  refused: GuardItem[];
  /** What is final now and was not, or whose file or Tower piece changed while it stayed final. */
  finals: GuardItem[];
}

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const badSince = (message: string) => new StudioError(STUDIO_CODE.badSince, message);

/** The pack's own media and Tower cues: its assets, and those it gives in place of its base's. */
function mediaEntries(pack: unknown): Map<string, Json> {
  const found = new Map<string, Json>();
  if (!isJson(pack)) return found;
  const add = (id: string, entry: unknown) => {
    if (!isJson(entry)) return;
    if (
      entry.kind === "tower_cue" ||
      (filesOf(entry).length > 0 && isMediaKind(String(entry.kind)))
    ) {
      found.set(id, entry);
    }
  };
  for (const [id, entry] of Object.entries(isJson(pack.assets) ? pack.assets : {})) add(id, entry);
  const overrides = isJson(pack.overrides) ? pack.overrides.assets : undefined;
  for (const [id, change] of Object.entries(isJson(overrides) ? overrides : {})) {
    if (isJson(change)) add(id, change.value);
  }
  return found;
}

/** A cue has no file. What it does is what somebody approved. */
const sameCue = (a: Json, b: Json) =>
  a.kind !== "tower_cue" || isDeepStrictEqual([a.tower, a.cue], [b.tower, b.cue]);

/** An entry's files: the media itself, then its stack's images. */
function filesOf(entry: Json): string[] {
  const stack = Array.isArray(entry.stack) ? entry.stack : [];
  return [entry.file, ...stack.map((layer) => (isJson(layer) ? layer.file : undefined))].filter(
    (file): file is string => typeof file === "string",
  );
}

/** Run git in a folder, without the variables a git hook sets for its own repository. */
function git(dir: string, args: readonly string[], input?: string): Promise<string> {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  return new Promise((done, reject) => {
    const child = spawn("git", ["-C", dir, ...args], {
      env,
      // With nothing to say to it, there is no pipe that git could close before it is written to.
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    let err = "";
    let unread: Error | undefined;
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 && unread === undefined
        ? done(Buffer.concat(out).toString("utf8"))
        : reject(new Error(err.trim() || unread?.message || `git ${args[0]} exited ${code}`)),
    );
    // Git left before it had read everything. Its own words, when it closes, say why.
    child.stdin?.on("error", (error) => {
      unread = error;
    });
    child.stdin?.end(input);
  });
}

interface Version {
  pack: unknown;
  /** A file's hash then, or `undefined` when it was not there. */
  hashThen: (file: string) => string | undefined;
  /** The hashes of files now, by the same kind of hash. */
  hashNow: (files: readonly string[]) => Promise<Map<string, string>>;
}

const sha256 = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");

async function present(dir: string, files: readonly string[]): Promise<string[]> {
  const there = await Promise.all(files.map((file) => isFile(join(dir, file))));
  return files.filter((_file, index) => there[index]);
}

async function folderVersion(dir: string, earlier: string): Promise<Version> {
  const pack: unknown = JSON.parse(await readFile(join(earlier, SOURCE_FILE), "utf8"));
  const hashes = async (root: string, files: readonly string[]) => {
    const there = await present(root, files);
    const all = await Promise.all(there.map((file) => sha256(join(root, file))));
    return new Map(there.map((file, index) => [file, all[index] as string]));
  };
  const old = await hashes(earlier, [...mediaEntries(pack).values()].flatMap(filesOf));
  return { pack, hashThen: (file) => old.get(file), hashNow: (files) => hashes(dir, files) };
}

/**
 * An earlier commit. Files are compared by their git ids, so media kept in Git LFS compares by its
 * pointer and nothing is downloaded.
 */
async function gitVersion(dir: string, ref: string): Promise<Version> {
  if (ref.startsWith("-")) throw new Error(`${ref} is not a commit`);
  const commit = (await git(dir, ["rev-parse", "--verify", `${ref}^{commit}`])).trim();
  const prefix = (await git(dir, ["rev-parse", "--show-prefix"])).trim();
  const tree = await git(dir, ["ls-tree", "-r", "-z", commit, "--", "."]);
  const old = new Map(
    tree.split("\0").flatMap((line): [string, string][] => {
      const [meta, file] = line.split("\t");
      const id = meta?.split(" ")[2];
      return file === undefined || id === undefined ? [] : [[file, id]];
    }),
  );
  // A pack that was not there yet: everything in it is new.
  const pack: unknown = old.has(SOURCE_FILE)
    ? JSON.parse(await git(dir, ["show", `${commit}:./${SOURCE_FILE}`]))
    : {};
  return {
    pack,
    hashThen: (file) => old.get(file),
    hashNow: async (files) => {
      const there = await present(dir, files);
      if (there.length === 0) return new Map();
      // Git reads these names from the top of the repository, whatever folder it is run in.
      const names = there.map((file) => `${prefix}${file}\n`).join("");
      const ids = await git(dir, ["hash-object", "--stdin-paths"], names);
      const list = ids.trim().split("\n");
      return new Map(there.map((file, index) => [file, list[index] as string]));
    },
  };
}

/**
 * Compare a pack folder with an earlier version: a folder with a `pack.json`, named from `cwd`, or
 * else a git commit of the repository the pack is in.
 */
export async function draftGuard(
  dir: string,
  since: string,
  cwd: string = process.cwd(),
): Promise<GuardReport> {
  let version: Version;
  let pack: unknown;
  try {
    const folder = resolve(cwd, since);
    pack = JSON.parse(await readFile(join(dir, SOURCE_FILE), "utf8"));
    version = (await isFile(join(folder, SOURCE_FILE)))
      ? await folderVersion(dir, folder)
      : await gitVersion(dir, since);
  } catch (error) {
    throw badSince(`cannot compare ${dir} with ${since}: ${errorText(error)}`);
  }
  const before = mediaEntries(version.pack);
  const entries = mediaEntries(pack);
  let hashes: Map<string, string>;
  try {
    hashes = await version.hashNow([...new Set([...entries.values()].flatMap(filesOf))]);
  } catch (error) {
    throw badSince(`cannot read the media of ${dir}: ${errorText(error)}`);
  }
  const report: GuardReport = { refused: [], finals: [] };
  for (const [id, entry] of entries) {
    const old = before.get(id);
    const files = filesOf(entry);
    const oldFiles = old === undefined ? [] : filesOf(old);
    const changed = files.filter(
      (file) =>
        !oldFiles.includes(file) ||
        (hashes.get(file) !== undefined && hashes.get(file) !== version.hashThen(file)),
    );
    const wasDraft = old?.status === "draft";
    const other = old === undefined || !sameCue(entry, old);
    if (changed.length === 0 && !other && !wasDraft) continue;
    if (entry.status === "draft") continue;
    const what =
      old === undefined
        ? "is new"
        : changed.length > 0
          ? `has a new ${changed.join(", ")}`
          : other
            ? "does something else on the Tower"
            : "was a draft";
    if (entry.status === undefined) {
      report.refused.push({
        id,
        files,
        message: `${id} ${what} and has no status, so it would count as final. Mark it \`draft\`.`,
      });
    } else {
      report.finals.push({ id, files, message: `${id} ${what} and is marked final.` });
    }
  }
  return report;
}
