// A folder for each picture made by hand (#1301), in a pictures folder the author chooses. ArtDesign
// writes a prompt and what goes with it there, and reads what the author saves in `results`. It only
// ever adds new files: nothing in that folder is changed, renamed or deleted. Which piece a folder
// belongs to is kept outside it, so a file's name says nothing.
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, sep } from "node:path";
import type { TowerMood } from "@dark-tower/pack-core";
import { aloneBeat, aloneClip, assetsOf, beatsOf } from "../beats.ts";
import { errorText, GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import {
  attachName,
  fold,
  freeName,
  lastNumber,
  MOOD_NAMES,
  moodOf,
  moodPrompt,
  passedOver,
  promptName,
  promptOf,
  safeName,
} from "../picture-folders.ts";
import { type OpenBeat, openBeat, readPack } from "./beat-facts.ts";
import {
  type Candidate,
  candidates,
  keepPicture,
  type Made,
  openPicture,
  PICTURE_MAX_BYTES,
  sha256,
} from "./candidates.ts";
import type { Config } from "./config.ts";
import { extensionOf, handPicture, placed, readResult, refuseWrongKind } from "./making.ts";
import { serialize } from "./serialize.ts";

type Sent = Made["sent"];
type Taken = {
  /** Where it stands in `results`. */
  file: string;
  size: number;
  mtimeMs: number;
  sha256: string;
  take: string;
};
type Link = {
  pack: string;
  row: string;
  name: string;
  taken: Taken[];
  /** What went with each prompt ArtDesign wrote here, by its number. */
  sent: Record<string, Sent>;
};
type Store = {
  folder?: string | undefined;
  /** By where the piece's folder is in the pictures folder. */
  links: Record<string, Link>;
};

const refused = (why: string) => new GfError("GF_PASTE", why);
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;
const storeOf = (root: string) => join(root, "pictures.json");

async function readStore(root: string): Promise<Store> {
  try {
    const store: unknown = JSON.parse(await readFile(storeOf(root), "utf8"));
    if (!isObject(store) || !isObject(store.links))
      throw new GfError("GF_INTERNAL", "The list of picture folders is damaged.");
    return store as Store;
  } catch (error) {
    if (codeOf(error) === "ENOENT") return { links: {} };
    throw error;
  }
}
async function writeStore(root: string, store: Store): Promise<void> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temp = `${storeOf(root)}.${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(store, null, 1), { flag: "wx", mode: 0o600 });
    await rename(temp, storeOf(root));
  } finally {
    await rm(temp, { force: true });
  }
}
const linkOf = (store: Store, pack: string, row: string): [string, Link] | undefined =>
  Object.entries(store.links).find(([, link]) => link.pack === pack && link.row === row);

// The pictures folder itself.

const holds = (outer: string, inner: string) => inner === outer || inner.startsWith(outer + sep);
const real = (path: string) =>
  realpath(path).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT") return path;
    throw error;
  });
const there = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (codeOf(error) === "ENOENT") return false;
    throw error;
  }
};

/** A git work tree this folder is in, or one near its top. */
async function inGit(folder: string): Promise<boolean> {
  for (let at = folder; ; at = dirname(at)) {
    if (await there(join(at, ".git"))) return true;
    if (dirname(at) === at) break;
  }
  const under = async (dir: string, deep: number): Promise<boolean> => {
    if (await there(join(dir, ".git"))) return true;
    if (deep === 0) return false;
    for (const entry of await readdir(dir, { withFileTypes: true }))
      if (entry.isDirectory() && (await under(join(dir, entry.name), deep - 1))) return true;
    return false;
  };
  return under(folder, 2);
}

export async function choosePictures(root: string, config: Config, path: string): Promise<void> {
  const typed = path.trim().replace(/^(["'])(.*)\1$/, "$2");
  const full = typed === "~" || typed.startsWith("~/") ? join(homedir(), typed.slice(1)) : typed;
  if (!isAbsolute(full)) throw refused("Give the whole path of the folder, from / or ~.");
  let folder: string;
  let entry: Awaited<ReturnType<typeof lstat>>;
  try {
    folder = await realpath(full);
    entry = await lstat(folder);
  } catch (error) {
    throw new GfError("GF_PASTE", `There is no folder at ${full}.`, { cause: error });
  }
  if (!entry.isDirectory()) throw refused(`${full} is not a folder.`);
  const own = [
    root,
    config.packsRoot,
    config.packsDir,
    ...(config.baseDir ? [config.baseDir] : []),
  ];
  for (const other of await Promise.all(own.map(real)))
    if (holds(other, folder) || holds(folder, other))
      throw refused("Choose a folder apart from the packs and ArtDesign's own files.");
  if (await inGit(folder)) throw refused("Choose a folder that is not in a git repository.");
  const store = await readStore(root);
  await writeStore(root, { ...store, folder });
}

/** A folder in the pictures folder, each step of the way a real one. Undefined when it is not there. */
async function dirIn(
  base: string,
  steps: readonly string[],
  make = false,
): Promise<string | undefined> {
  let at = base;
  for (const step of ["", ...steps]) {
    if (step === "." || step === ".." || /[\\/\0]/.test(step))
      throw refused("That is not a folder in the pictures folder.");
    at = step === "" ? at : join(at, step);
    let entry = await lstat(at).catch((error: unknown) => {
      if (codeOf(error) === "ENOENT") return undefined;
      throw error;
    });
    if (!entry && make && step !== "") {
      await mkdir(at);
      entry = await lstat(at);
    }
    if (!entry) return undefined;
    if (!entry.isDirectory()) throw refused(`${at} is not a folder of its own.`);
  }
  return at;
}
const stepsOf = (path: string) => path.split("/");
async function openFolder(store: Store): Promise<string> {
  if (store.folder === undefined) throw refused("Choose a pictures folder first.");
  if (!(await dirIn(store.folder, [])))
    throw refused(`The pictures folder is not there: ${store.folder}`);
  return store.folder;
}
const entriesOf = (dir: string): Promise<Dirent[]> => readdir(dir, { withFileTypes: true });

/** The name that is there already, however it is spelled. */
const same = (entries: readonly Dirent[], name: string): Dirent | undefined =>
  entries.find((entry) => fold(entry.name) === fold(name));

/** The folder of one piece has `results`, an `attach` or a prompt in it, or nothing yet. */
const PARTS = /^(results|attach( \d+)?)$/;
const hasParts = (entries: readonly Dirent[]): boolean =>
  entries.some((entry) =>
    entry.isDirectory() ? PARTS.test(fold(entry.name)) : promptOf(entry.name) !== undefined,
  );
const isBare = (entries: readonly Dirent[]): boolean =>
  !entries.some((entry) => entry.isDirectory());

/** Folders of this pack that belong to no piece yet, such as ones made by hand. */
async function unlinked(store: Store, folder: string, pack: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (path: string, deep: number): Promise<void> => {
    const entries = await entriesOf(join(folder, path));
    // One with nothing in it, right under the pack, is a beat's.
    const deepest = stepsOf(path).length > 2 && isBare(entries);
    if (path !== pack && (hasParts(entries) || deepest)) {
      if (!Object.keys(store.links).some((key) => fold(key) === fold(path))) found.push(path);
      return;
    }
    if (deep === 0) return;
    for (const entry of entries)
      if (entry.isDirectory() && !entry.name.startsWith("."))
        await walk(`${path}/${entry.name}`, deep - 1);
  };
  if (await dirIn(folder, [pack])) await walk(pack, 4);
  return found.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

// Writing a folder.

type Goes = { name: string; bytes: Buffer };
export type Written = {
  name: string;
  /** The piece's folder on this computer. */
  path: string;
  prompt: string;
  /** The prompts for the other moods, to paste after the first. */
  then: string[];
  attach: string;
  attached: number;
  /** The newest prompt says this already, so nothing was written. */
  same: boolean;
};

/** What is in an attach folder now, by content. Undefined when it cannot be told. */
async function setIn(piece: string, name: string): Promise<string | undefined> {
  const dir = await dirIn(piece, [name]);
  if (!dir) return "";
  const hashes = [];
  try {
    for (const entry of await entriesOf(dir))
      if (!passedOver(entry.name))
        hashes.push(sha256(await readResult(dir, entry.name, PICTURE_MAX_BYTES)));
  } catch (error) {
    // Something else is in it, so it is not the set that was put there.
    console.debug(`[pictures] ${dir}: ${errorText(error)}`);
    return undefined;
  }
  return hashes.sort().join();
}
const PROMPT_BYTES = 64 * 1024;

async function putPrompt(
  piece: string,
  texts: readonly { mood: TowerMood | undefined; text: string }[],
  files: readonly Goes[],
): Promise<{ n: number; same: boolean }> {
  const names = (await entriesOf(piece)).map(({ name }) => name);
  const nameFor = (n: number, mood: TowerMood | undefined) =>
    promptName(n, MOOD_NAMES.find((item) => item.mood === mood)?.name);
  const newest = Math.max(0, ...names.map((name) => promptOf(name)?.n ?? 0));
  if (newest > 0) {
    const here = names.filter((name) => promptOf(name)?.n === newest);
    const wanted = texts.map(({ mood }) => nameFor(newest, mood));
    const alike =
      here.length === wanted.length && wanted.every((name) => here.some((h) => fold(h) === name));
    const set = files.map(({ bytes }) => sha256(bytes)).sort();
    if (alike && (await setIn(piece, attachName(newest))) === set.join()) {
      const read = await Promise.all(
        wanted.map((name) => readResult(piece, name, PROMPT_BYTES).then(String)),
      );
      if (read.every((text, at) => text === texts[at]?.text)) return { n: newest, same: true };
    }
  }
  const n = lastNumber(names) + 1;
  // The pictures first and the first prompt last, so no prompt is ever there without them.
  const attach = join(piece, attachName(n));
  await mkdir(attach);
  const used = new Set<string>();
  for (const { name, bytes } of files) {
    const own = freeName(safeName(name), (item) => used.has(fold(item)));
    used.add(fold(own));
    await writeFile(join(attach, `${own}.${extensionOf(bytes)}`), bytes, { flag: "wx" });
  }
  for (const { mood, text } of [...texts].reverse())
    await writeFile(join(piece, nameFor(n, mood)), text, { flag: "wx" });
  return { n, same: false };
}

/** Where a new piece's folder goes. One that is there already is never written into. */
async function newPlace(
  store: Store,
  folder: string,
  pack: string,
  beat: string,
  piece: string,
): Promise<string> {
  const packDir = await dirIn(folder, [pack], true);
  const beats = await entriesOf(packDir as string);
  const beatName = same(beats, beat)?.name ?? beat;
  const beatDir = await dirIn(folder, [pack, beatName], true);
  const pieces = await entriesOf(beatDir as string);
  if (hasParts(pieces))
    throw refused(`${pack}/${beatName} is the folder of one picture. Link it to its piece first.`);
  const linked = new Set(Object.keys(store.links).map(fold));
  const pathOf = (name: string) => `${pack}/${beatName}/${name}`;
  const name = freeName(piece, (item) => linked.has(fold(pathOf(item))));
  if (same(pieces, name))
    throw refused(`A folder with this name is already there: ${pathOf(name)}. Link it to use it.`);
  return pathOf(name);
}

export type WriteAsk = {
  pack: string;
  beat: string;
  clip: string;
  want: string;
  /** Three versions, one for each mood of the Tower. */
  moods: boolean;
};
async function writePiece(
  root: string,
  config: Config,
  store: Store,
  folder: string,
  open: OpenBeat,
  ask: WriteAsk,
  pick: Parameters<typeof handPicture>[5],
): Promise<Written & { left: string[] }> {
  if (!ask.want.trim()) throw refused("Write what to make first.");
  const made = await handPicture(root, config, open, ask.clip, ask.want, pick);
  const { row, name, left } = made;
  const files: Goes[] = [];
  for (const file of made.files) files.push({ name: file.name, bytes: await file.read() });
  const known = linkOf(store, ask.pack, row);
  const beat = open.card.id.startsWith("piece:") ? "No beat" : safeName(open.card.title);
  const path = known?.[0] ?? (await newPlace(store, folder, ask.pack, beat, safeName(name)));
  const piece = await dirIn(folder, stepsOf(path), known === undefined);
  if (!piece)
    throw refused(`The folder of this piece is gone: ${path}. Put it back, or unlink it.`);
  const link: Link = known?.[1] ?? { pack: ask.pack, row, name, taken: [], sent: {} };
  store.links[path] = link;
  await writeStore(root, store);
  await dirIn(piece, ["results"], true);
  const texts = ask.moods
    ? MOOD_NAMES.map(({ mood }) => ({
        mood,
        text: mood === "watching" ? made.prompt : moodPrompt(mood),
      }))
    : [{ mood: undefined, text: made.prompt }];
  if (ask.moods) for (const { name } of MOOD_NAMES) await dirIn(piece, ["results", name], true);
  const { n, same } = await putPrompt(piece, texts, files);
  if (!same) {
    link.sent[n] = files.map(({ name, bytes }) => ({ name, sha256: sha256(bytes) }));
    await writeStore(root, store);
  }
  const [first = "", ...then] = ask.moods
    ? MOOD_NAMES.map((item) => promptName(n, item.name))
    : [promptName(n)];
  return {
    name,
    path: piece,
    prompt: first,
    then,
    attach: attachName(n),
    attached: files.length,
    same,
    left,
  };
}

/** Write the folder of one piece, or a new prompt beside the ones it has. */
export async function writePictures(
  root: string,
  config: Config,
  ask: WriteAsk & { files: readonly string[] },
): Promise<Written> {
  const store = await readStore(root);
  const folder = await openFolder(store);
  const open = await openBeat(config, ask.pack, ask.beat);
  const { left: _, ...done } = await writePiece(root, config, store, folder, open, ask, {
    files: ask.files,
  });
  return done;
}

/** What the author has typed and ticked on the page for a piece, by its row. */
export type Typed = Record<string, { want?: string; ticks?: Record<string, boolean> }>;
export type Missing = {
  written: { name: string; path: string; left: string[] }[];
  /** Pieces that have a folder already. */
  had: number;
  /** Pieces left out, each with why. */
  left: { name: string; why: string }[];
  /** Folders here that belong to no piece. Nothing was written: the author has to say so first. */
  unlinked?: string[] | undefined;
};

/** A folder for every picture of a beat, or of the pack, that is not there yet. */
export async function writeMissing(
  root: string,
  config: Config,
  ask: { pack: string; beat?: string | undefined; typed: Typed; sure: boolean },
): Promise<Missing> {
  const store = await readStore(root);
  const folder = await openFolder(store);
  const apart = ask.sure ? [] : await unlinked(store, folder, ask.pack);
  if (apart.length > 0) return { written: [], had: 0, left: [], unlinked: apart };
  const pack = await readPack(config, ask.pack);
  const { ws, rows } = pack;
  const assets = assetsOf(rows);
  const from = { rows, pack: ws.active.raw, base: ws.base.raw, bindings: ws.active.bindings };
  const missing = new Map(
    rows.flatMap((row) =>
      row.section === "assets" &&
      !row.suppressed &&
      !row.readOnly &&
      !row.id.startsWith("glow.") &&
      (row.media === undefined || row.standIn) &&
      aloneClip(row.id, assets)?.track === "picture"
        ? [[row.key, row] as const]
        : [],
    ),
  );
  const beats = ask.beat
    ? [ask.beat]
    : [
        ...beatsOf(from).flatMap((group) => group.beats.map(({ id }) => id)),
        // Last, so a piece some beat plays stands under that beat.
        ...[...missing.values()].map(({ id }) => aloneBeat(id)),
      ];
  const done: Missing = { written: [], had: 0, left: [] };
  for (const beat of beats) {
    if (missing.size === 0) break;
    const open = await openBeat(config, ask.pack, beat, async () => pack);
    for (const { clip, row, timeline } of open.clips) {
      const found = row === null ? undefined : missing.get(row);
      if (row === null || !found) continue;
      missing.delete(row);
      if (linkOf(store, ask.pack, row)) {
        done.had += 1;
        continue;
      }
      const name = open.namer.clip(clip, timeline);
      const typed = Object.hasOwn(ask.typed, row) ? ask.typed[row] : undefined;
      const asset = assets[found.id];
      const want = typed?.want ?? (asset?.type === "atomic" ? asset.prompt : undefined) ?? "";
      if (!want.trim()) {
        done.left.push({ name, why: "Nobody has written what to make." });
        continue;
      }
      try {
        const { path, left } = await writePiece(
          root,
          config,
          store,
          folder,
          open,
          { pack: ask.pack, beat, clip: clip.id, want, moods: false },
          { ticks: typed?.ticks ?? {} },
        );
        done.written.push({ name, path, left });
      } catch (error) {
        if (!(error instanceof GfError)) throw error;
        console.error(`[${error.code}] a folder for ${row}: ${error.message}`);
        done.left.push({ name, why: error.message });
      }
    }
  }
  return done;
}

// Folders and pieces.

/** Give a piece a folder the author made. Nothing in the folder changes. */
export async function linkPictures(
  root: string,
  config: Config,
  ask: { pack: string; beat: string; clip: string; path: string },
): Promise<void> {
  const store = await readStore(root);
  const folder = await openFolder(store);
  const open = await openBeat(config, ask.pack, ask.beat);
  const item = placed(open, ask.clip);
  if (item.clip.track !== "picture") throw refused("Only a picture has a folder of its own.");
  const has = linkOf(store, ask.pack, item.row);
  if (has) throw refused(`This piece has a folder already: ${has[0]}.`);
  if (!(await unlinked(store, folder, ask.pack)).includes(ask.path))
    throw refused("That folder is gone, or belongs to another piece.");
  const name = open.namer.clip(item.clip, item.timeline);
  store.links[ask.path] = { pack: ask.pack, row: item.row, name, taken: [], sent: {} };
  await writeStore(root, store);
}
export async function unlinkPictures(root: string, pack: string, row: string): Promise<void> {
  const store = await readStore(root);
  const found = linkOf(store, pack, row);
  if (!found) return;
  delete store.links[found[0]];
  await writeStore(root, store);
}

export type PictureFolders = {
  /** The pictures folder, or nothing while none is chosen. */
  folder?: string | undefined;
  /** This piece's own folder. */
  piece?: { path: string; gone: boolean } | undefined;
  unlinked: string[];
};
export async function pictureFolders(
  root: string,
  pack: string,
  row?: string,
): Promise<PictureFolders> {
  const store = await readStore(root);
  if (store.folder === undefined) return { unlinked: [] };
  const folder = await openFolder(store);
  const found = row === undefined ? undefined : linkOf(store, pack, row);
  return {
    folder,
    ...(found
      ? {
          piece: {
            path: join(folder, found[0]),
            gone: (await dirIn(folder, stepsOf(found[0]))) === undefined,
          },
        }
      : {}),
    unlinked: await unlinked(store, folder, pack),
  };
}

// What the author saved.

export type Look = {
  /** A pictures folder is chosen, and one of these pieces has a folder in it. */
  linked: boolean;
  found: { row: string; name: string; take: Candidate }[];
  /** Files still being saved or synced. They are taken on a later look. */
  waiting: number;
  problems: { file: string; why: string }[];
};
const SETTLED_MS = 3000;

type Saved = { file: string; mood: TowerMood | undefined };

/** The files in `results`, and in the folder of each mood there. */
async function savedIn(
  results: string,
  problem: (file: string, why: string) => void,
): Promise<Saved[]> {
  const files: Saved[] = [];
  for (const entry of await entriesOf(results)) {
    if (passedOver(entry.name)) continue;
    if (!entry.isDirectory()) {
      files.push({ file: entry.name, mood: undefined });
      continue;
    }
    const mood = moodOf(entry.name);
    if (!mood) {
      problem(entry.name, "ArtDesign does not know this folder, so it did not look in it.");
      continue;
    }
    for (const inner of await entriesOf(join(results, entry.name))) {
      const file = join(entry.name, inner.name);
      if (inner.isDirectory()) problem(file, "It is a folder in the folder of a mood.");
      else if (!passedOver(inner.name)) files.push({ file, mood });
    }
  }
  return files;
}

/** The newest prompt that was there before the picture. */
async function promptBefore(
  piece: string,
  mood: TowerMood | undefined,
  when: number,
): Promise<{ n: number; text: string } | undefined> {
  const found = [];
  for (const { name } of await entriesOf(piece)) {
    const prompt = promptOf(name);
    if (!prompt || prompt.mood !== mood) continue;
    if ((await lstat(join(piece, name))).mtimeMs <= when) found.push({ name, n: prompt.n });
  }
  const last = found.sort((a, b) => b.n - a.n)[0];
  if (!last) return undefined;
  try {
    return { n: last.n, text: (await readResult(piece, last.name, PROMPT_BYTES)).toString("utf8") };
  } catch (error) {
    console.error(`[GF_PASTE] the prompt beside a picture: ${errorText(error)}`);
    return undefined;
  }
}

/** Turn what was saved in these pieces' folders into takes. The folders are only read. */
export async function lookForPictures(
  root: string,
  pack: string,
  rows: readonly string[],
  now: () => number = Date.now,
): Promise<Look> {
  const look: Look = { linked: false, found: [], waiting: 0, problems: [] };
  const store = await readStore(root);
  if (store.folder === undefined) return look;
  const links = Object.entries(store.links).filter(
    ([, link]) => link.pack === pack && rows.includes(link.row),
  );
  if (links.length === 0) return look;
  look.linked = true;
  const folder = await openFolder(store);
  for (const [path, link] of links) {
    const problem = (file: string, why: string) => {
      console.error(`[GF_PASTE] ${path}/results/${file}: ${why}`);
      look.problems.push({ file: `${basename(path)}: ${file}`, why });
    };
    try {
      const piece = await dirIn(folder, stepsOf(path));
      if (!piece) {
        look.problems.push({ file: path, why: "This folder is gone. Put it back, or unlink it." });
        continue;
      }
      const results = await dirIn(piece, ["results"]);
      if (!results) continue;
      for (const saved of await savedIn(results, problem)) {
        const { file } = saved;
        try {
          const take = await takeSaved(root, { path, link, piece, results, saved, now });
          if (take === "waiting") look.waiting += 1;
          else if (take) look.found.push({ row: link.row, name: link.name, take });
        } catch (error) {
          if (!(error instanceof GfError)) throw error;
          problem(
            file,
            error.code === "GF_DROP_INVALID"
              ? "It cannot be opened as a PNG, JPEG or WebP. It may not have arrived whole."
              : error.message,
          );
        }
      }
    } catch (error) {
      if (!(error instanceof GfError)) throw error;
      problem("", error.message);
    }
  }
  return look;
}

async function takeSaved(
  root: string,
  from: {
    path: string;
    link: Link;
    piece: string;
    results: string;
    saved: Saved;
    now: () => number;
  },
): Promise<Candidate | "waiting" | undefined> {
  const { path, link, piece, results, saved, now } = from;
  const { file, mood } = saved;
  const full = join(results, file);
  // Moved or renamed since the folder was listed, as a cloud folder does: there is nothing to take.
  const fileAt = (at: string) =>
    lstat(at).catch((error: unknown) => {
      if (codeOf(error) === "ENOENT") return undefined;
      throw error;
    });
  const before = await fileAt(full);
  if (!before) return undefined;
  const known = (item: Taken) =>
    item.file === file && item.size === before.size && item.mtimeMs === before.mtimeMs;
  if (link.taken.some(known)) return undefined;
  // A cloud file that is not here yet has a size and nothing on the disk. Reading it would fetch it.
  if (before.isFile() && (before.size === 0 || before.blocks === 0)) return "waiting";
  if (now() - before.ctimeMs < SETTLED_MS) return "waiting";
  const bytes = await readResult(results, file, PICTURE_MAX_BYTES);
  const after = await fileAt(full);
  if (
    !after ||
    after.size !== before.size ||
    after.ctimeMs !== before.ctimeMs ||
    after.ino !== before.ino
  )
    return "waiting";
  refuseWrongKind("picture", basename(file), bytes);
  const picture = await openPicture(root, bytes);
  const hash = sha256(bytes);
  const prompt = await promptBefore(piece, mood, before.mtimeMs);
  const { pack, row } = link;
  return serialize(async () => {
    // Another look, or another page, may have been here while the picture was read.
    const store = await readStore(root);
    const own = Object.hasOwn(store.links, path) ? store.links[path] : undefined;
    if (!own || own.pack !== pack || own.row !== row || own.taken.some(known)) return undefined;
    const takes = await candidates(root, { pack, row });
    const has = takes.find((take) => !("unreadable" in take) && take.sha256 === hash);
    const take = has
      ? undefined
      : await keepPicture(root, { pack, row }, basename(file), null, picture, null, {
          made: {
            where: "hand",
            model: "By hand",
            note: "From its pictures folder",
            prompt: prompt?.text ?? "",
            sent: (prompt && own.sent[prompt.n]) ?? [],
          },
          version: mood,
        });
    own.taken.push({
      file,
      size: before.size,
      mtimeMs: before.mtimeMs,
      sha256: hash,
      take: take?.id ?? has?.id ?? "",
    });
    await writeStore(root, store);
    return take;
  });
}

/** Read what the page typed and ticked for each piece. */
export function typedOf(value: unknown): Typed {
  const bad = () => new GfError("GF_BAD_REQUEST", '"typed" is wrong.');
  if (value === undefined) return {};
  if (!isObject(value)) throw bad();
  return Object.fromEntries(
    Object.entries(value).map(([row, item]) => {
      if (!isObject(item)) throw bad();
      const { want, ticks } = item;
      if (want !== undefined && (typeof want !== "string" || want.length > 5000)) throw bad();
      if (
        ticks !== undefined &&
        !(isObject(ticks) && Object.values(ticks).every((tick) => typeof tick === "boolean"))
      )
        throw bad();
      return [
        row,
        {
          ...(want === undefined ? {} : { want }),
          ...(ticks === undefined ? {} : { ticks: ticks as Record<string, boolean> }),
        },
      ];
    }),
  );
}
