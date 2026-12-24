// Making a piece outside ArtDesign (#1301): a copied prompt gets a run and a folder for its results, and
// a pasted block or the author's own file becomes a take. Nothing here makes a picture or a sound, asks a
// provider or writes to a pack. What a prompt was for is kept outside the results folder, so a session
// that writes there cannot change it.
import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { stackIssues } from "@dark-tower/pack-core";
import { TRACK_NAMES } from "../beat-timeline.ts";
import { errorText, GfError } from "../errors.ts";
import { isWhere, makePrompt, type Wanted, type Where } from "../make-prompt.ts";
import { isObject } from "../objects.ts";
import { type PastedTake, RUN, readTakes } from "../pasted.ts";
import { packMediaUrl } from "../stage.ts";
import { clipName, type OpenBeat, openBeat, type PlacedClip } from "./beat-facts.ts";
import { board, type Pin, pinCopy } from "./board.ts";
import {
  addCandidate,
  addRecording,
  addStack,
  type Candidate,
  type Made,
  PICTURE_MAX_BYTES,
  SOUND_MAX_BYTES,
  sha256,
  soundType,
} from "./candidates.ts";
import type { Config } from "./config.ts";
import { type Answer, answerFor, licenceOf, no, stricter } from "./licence.ts";
import { readMedia } from "./media-file.ts";
import { openWorkspace } from "./packs.ts";

const isText = (value: unknown): value is string => typeof value === "string";

/** A picture that could go with a prompt, and whether it may. */
export type Offered = Answer & {
  key: string;
  name: string;
  /** The picture at a small size, to look at. */
  small: string;
  /** The whole file, to save and attach by hand. */
  full: string;
  /** The painting a stack is cut from: without it there is nothing to do. */
  needed?: boolean | undefined;
};
export type Ask = {
  pack: string;
  beat: string;
  clip: string;
  where: Where;
  /** What to make, as it is written on the page now. */
  want: string;
  /** Three or four images, back to front, or none for one flat picture. */
  stack?: { name: string }[] | undefined;
  /** The offered pictures the author ticked. */
  files: string[];
};
type RunPiece = {
  clip: string;
  row: string;
  track: string;
  name: string;
  /** What the piece played when the prompt was copied, by its content. */
  painting?: string | undefined;
};
export type Run = {
  run: string;
  pack: string;
  beat: string;
  title: string;
  where: Where;
  created: string;
  prompt: string;
  pieces: RunPiece[];
  sent: { name: string; sha256: string }[];
  /** Files of this run that are takes already, by the take each became. */
  pasted: Record<string, string>;
};
export type PasteResult = {
  /** The piece it is for, in words, when that is known. */
  name?: string | undefined;
  row?: string | undefined;
  take?: Candidate | undefined;
  /** It was pasted before, so nothing was added. */
  again?: true | undefined;
  why?: string | undefined;
};

export const PICTURES: ReadonlySet<string> = new Set(["picture"]);
const runsOf = (root: string) => join(root, "runs");
const recordOf = (root: string, run: string) => join(runsOf(root), `${run}.json`);
export const resultsOf = (root: string, run: string) => join(root, "making", run);

async function writeRun(root: string, run: Run): Promise<void> {
  await mkdir(runsOf(root), { recursive: true, mode: 0o700 });
  const path = recordOf(root, run.run);
  const temp = `${path}.${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(run), { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function readRun(root: string, run: string): Promise<Run> {
  if (!RUN.test(run)) throw new GfError("GF_PASTE", "That is not a prompt ArtDesign copied.");
  let text: string;
  try {
    text = await readFile(recordOf(root, run), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new GfError(
      "GF_PASTE",
      "ArtDesign has no record of the prompt this answers. It was copied on another computer, or long ago. Copy a new prompt.",
    );
  }
  return JSON.parse(text) as Run;
}

function placed(open: OpenBeat, clip: string): PlacedClip & { row: string } {
  const found = open.clips.find((item) => item.clip.id === clip);
  if (!found?.row)
    throw new GfError(
      "GF_ROW_UNKNOWN",
      "This piece is not in the saved beat. Save the beat first.",
    );
  return found as PlacedClip & { row: string };
}

// What goes with a prompt.

const pinAnswer = async (config: Config, pin: Pin): Promise<Answer> => {
  if (pin.ref.from === "library")
    return no("It is from your reference library, which is for looking only.");
  if (pin.ref.from !== "packs") return answerFor(pin.credit?.licenses ?? []);
  if (!pin.licence) return no("It was pinned before ArtDesign kept licences. Pin it again.");
  try {
    const now = await licenceOf(await openWorkspace(config, pin.ref.pack), pin.ref.row);
    return stricter([pin.licence, now]);
  } catch (error) {
    console.error(`[GF_LICENCE] ${pin.title}: ${errorText(error)}`);
    return no("The pack it came from cannot be read.");
  }
};

type Offer = Offered & { read: () => Promise<Buffer> };

/** Every picture that could go with a prompt for this piece. The refused ones are listed with why. */
async function offers(
  root: string,
  config: Config,
  open: OpenBeat,
  item: PlacedClip & { row: string },
  stack: boolean,
): Promise<Offer[]> {
  if (!PICTURES.has(item.clip.track)) return [];
  const pack = open.ws.active.id;
  const seen = new Set<string>();
  const found: Offer[] = [];
  const own = open.clips.filter(({ clip }) => clip.track === "picture");
  // A stack is cut from its own painting and from nothing else.
  for (const { row, clip, timeline } of stack ? [item] : [item, ...own]) {
    const media = open.rows.find((entry) => entry.key === row);
    if (row === null || seen.has(row) || !media?.media || media.standIn) continue;
    seen.add(row);
    const { pack: owner, file } = media.media;
    const url = packMediaUrl(owner, file);
    found.push({
      ...(await licenceOf(open.ws, row)),
      key: `piece:${row}`,
      name: open.namer.clip(clip, timeline),
      small: `${url}&size=small`,
      full: url,
      ...(stack ? { needed: true } : {}),
      read: () => readMedia(config, owner, file),
    });
  }
  if (stack) return found;
  const piece = { pack, row: item.row };
  for (const pin of await board(root, piece)) {
    if (pin.shows !== "picture") continue;
    const url = `/api/board?${new URLSearchParams({ ...piece, id: pin.id })}`;
    found.push({
      ...(await pinAnswer(config, pin)),
      key: `pin:${pin.id}`,
      name: pin.title,
      small: url,
      full: url,
      read: async () => (await pinCopy(root, piece, pin.id)).bytes,
    });
  }
  return found;
}

export async function offered(
  root: string,
  config: Config,
  ask: { pack: string; beat: string; clip: string; stack: boolean },
): Promise<Offered[]> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const list = await offers(root, config, open, placed(open, ask.clip), ask.stack);
  return list.map(({ read: _, ...item }) => item);
}

const EXTENSIONS: Record<string, string> = { "/9j/": "jpg", iVBO: "png", UklG: "webp" };
const extensionOf = (bytes: Buffer) => EXTENSIONS[bytes.toString("base64", 0, 3)] ?? "png";

function wantedOf(open: OpenBeat, item: PlacedClip, ask: Ask): Wanted {
  const { clip, timeline } = item;
  return {
    clip: clip.id,
    track: clip.track,
    kind: TRACK_NAMES[clip.track].toLowerCase(),
    name: open.namer.clip(clip, timeline),
    want: ask.want,
    more: ask.stack && [
      `Take this picture apart into ${ask.stack.length} images, one for each distance, all 1920 x 1080 and lined up. All but the back have a transparent background. Fill in what each nearer image was hiding.`,
      ...ask.stack.map(({ name }, at) => `${at + 1}. ${name}${at === 0 ? " (the back)" : ""}`),
    ],
  };
}

/** The prompt as it would be copied now. Reads only. */
export async function readPrompt(root: string, config: Config, ask: Ask): Promise<string> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const item = placed(open, ask.clip);
  const list = await offers(root, config, open, item, ask.stack !== undefined);
  const files = list.filter((file) => file.may && ask.files.includes(file.key));
  return makePrompt({
    where: ask.where,
    facts: open.facts,
    wanted: [wantedOf(open, item, ask)],
    files: files.map(({ name }, at) => ({ path: `given/${at + 1}`, name })),
  });
}

/** Copy the prompt: give it a run, a folder for its results, and the files that go with it. */
export async function startRun(
  root: string,
  config: Config,
  ask: Ask,
): Promise<{ run: string; prompt: string }> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const item = placed(open, ask.clip);
  const list = await offers(root, config, open, item, ask.stack !== undefined);
  const chosen: Offer[] = [];
  for (const key of ask.files) {
    const file = list.find((entry) => entry.key === key);
    if (!file) throw new GfError("GF_LICENCE", "A picture that was ticked is no longer here.");
    if (!file.may) throw new GfError("GF_LICENCE", `“${file.name}” cannot go. ${file.why}`);
    chosen.push(file);
  }
  const painting = list.find((file) => file.needed);
  if (ask.stack && (!painting || !chosen.includes(painting)))
    throw new GfError(
      "GF_LICENCE",
      painting
        ? `A stack is cut from “${painting.name}”, so it has to go with the prompt. ${painting.why}`
        : "There is no picture here to take apart yet.",
    );
  const run = randomUUID().replaceAll("-", "").slice(0, 20);
  const folder = resultsOf(root, run);
  await mkdir(join(folder, "given"), { recursive: true, mode: 0o700 });
  const files: { path: string; name: string }[] = [];
  const sent: Run["sent"] = [];
  try {
    for (const [at, file] of chosen.entries()) {
      const bytes = await file.read();
      const path = `given/${at + 1}.${extensionOf(bytes)}`;
      await writeFile(join(folder, path), bytes, { flag: "wx", mode: 0o600 });
      files.push({ path, name: file.name });
      sent.push({ name: file.name, sha256: sha256(bytes) });
    }
    const wanted = [wantedOf(open, item, ask)];
    const results = { run, folder: await realpath(folder) };
    const prompt = makePrompt({ where: ask.where, facts: open.facts, wanted, files, results });
    await writeRun(root, {
      run,
      pack: ask.pack,
      beat: ask.beat,
      title: open.card.title,
      where: ask.where,
      created: new Date().toISOString(),
      prompt,
      pieces: [
        {
          clip: item.clip.id,
          row: item.row,
          track: item.clip.track,
          name: open.namer.clip(item.clip, item.timeline),
          ...(ask.stack ? { painting: sent[0]?.sha256 } : {}),
        },
      ],
      sent,
      pasted: {},
    });
    return { run, prompt };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

// What comes back.

const refused = (why: string) => new GfError("GF_PASTE", why);
const MB = 1024 * 1024;

/** A file in a results folder, opened once: what is checked is what is kept. */
export async function readResult(folder: string, file: string, most: number): Promise<Buffer> {
  if (isAbsolute(file) || file.split(/[\\/]/).includes("..") || file.includes("\0"))
    throw refused(`${file} is outside the results folder.`);
  let real: string;
  try {
    real = await realpath(folder);
  } catch (error) {
    throw new GfError("GF_PASTE", "The results folder of this prompt is gone.", { cause: error });
  }
  const path = join(real, file);
  if (!path.startsWith(real + sep)) throw refused(`${file} is outside the results folder.`);
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ELOOP") throw refused(`${file} is a link, not a file.`);
      if (error.code === "ENOENT") throw refused(`${file} is not in the results folder.`);
      throw new GfError("GF_PASTE", `${file} cannot be read (${error.code}).`, { cause: error });
    },
  );
  try {
    const stat: Stats = await handle.stat();
    // A folder in the path could be a link, and a second name for a file elsewhere is one too.
    if ((await realpath(path)) !== path || stat.nlink > 1)
      throw refused(`${file} is a link, not a file.`);
    if (!stat.isFile()) throw refused(`${file} is not a file.`);
    if (stat.size > most)
      throw refused(
        `${file} is ${(stat.size / MB).toFixed(1)} MB. The most is ${Math.floor(most / MB)} MB.`,
      );
    const bytes = Buffer.alloc(stat.size);
    let read = 0;
    while (read < bytes.length) {
      const { bytesRead } = await handle.read(bytes, read, bytes.length - read, read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    if (read < bytes.length) throw refused(`${file} changed while it was read. Paste it again.`);
    return bytes;
  } finally {
    await handle.close();
  }
}

const SOUNDS: ReadonlySet<string> = new Set(["dialogue", "ambience", "music", "effects"]);
const isPictureFile = (bytes: Buffer): boolean =>
  bytes.toString("latin1", 1, 4) === "PNG" ||
  (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
  (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP");

/** Say why a file is no use to a piece before anything is kept. */
function refuseWrongKind(track: string, file: string, bytes: Buffer): void {
  const sound = soundType(bytes) !== null;
  const picture = isPictureFile(bytes);
  if (!sound && !picture) throw refused(`${file} is neither a picture nor a sound.`);
  if (SOUNDS.has(track) && !sound)
    throw refused(`${file} is a picture, and this piece is a sound.`);
  if (!SOUNDS.has(track) && !picture)
    throw refused(`${file} is a sound, and this piece is a picture.`);
}

/** A stack without its travels gets even ones: the nearer, the further. */
const TRAVELS: Record<number, readonly number[]> = {
  3: [0.02, 0.1, 0.22],
  4: [0.02, 0.08, 0.14, 0.24],
};

export type Keep = {
  root: string;
  target: { pack: string; row: string };
  track: string;
  made: Made;
  /** Reads one of the take's files. */
  read: (file: string, most: number) => Promise<Buffer>;
};

const filesOfTake = (take: PastedTake): string[] => {
  if (take.is === "file") return [take.file];
  if (take.is === "image") return [take.image.file];
  return (take.is === "stack" ? take.files : take.parts).map(({ file }) => file);
};
const nameOf = (file: string) => file.split(/[\\/]/).pop() ?? file;

/** One take, checked and kept beside the piece. The pack is not touched. */
export async function keepTake(take: PastedTake, keep: Keep): Promise<Candidate> {
  const { root, target, track, made, read } = keep;
  if (take.is === "file") {
    const sound = SOUNDS.has(track);
    const bytes = await read(take.file, sound ? SOUND_MAX_BYTES : PICTURE_MAX_BYTES);
    refuseWrongKind(track, take.file, bytes);
    const add = sound ? addRecording : addCandidate;
    return add(root, target, nameOf(take.file), null, bytes, null, { made });
  }
  if (take.is === "stack") {
    if (track !== "picture") throw refused("Only a picture can be a stack.");
    const travels = TRAVELS[take.files.length] ?? [];
    const layers = [];
    for (const [at, image] of take.files.entries())
      layers.push({
        ...image,
        travel: image.travel ?? travels[at] ?? 0,
        // No drift and a drift of nought are the same thing, and the pack has one way to say it.
        drift: image.drift || undefined,
        bytes: await read(image.file, PICTURE_MAX_BYTES),
      });
    const [issue] = stackIssues(layers);
    if (issue) throw refused(issue.message);
    return addStack(root, target, "Stack", null, layers, null, { made });
  }
  throw refused("This ArtDesign cannot use that kind of take yet.");
}

/** Turn a pasted block into takes. Each take is judged alone; the pack is not touched. */
export async function pasteTakes(
  root: string,
  config: Config,
  here: { pack: string; beat: string; text: string },
): Promise<PasteResult[]> {
  const block = readTakes(here.text);
  const record = await readRun(root, block.run);
  if (block.pack !== record.pack || block.beat !== record.beat)
    throw refused(
      `The block says ${block.pack}, ${block.beat}, but its prompt was for “${record.title}” in ${record.pack}. Copy the block from T3 again.`,
    );
  if (record.pack !== here.pack || record.beat !== here.beat)
    throw refused(
      `This block is for “${record.title}”${record.pack === here.pack ? "" : ` in the pack ${record.pack}`}. Open that beat and paste it there.`,
    );
  const open = await openBeat(config, here.pack, here.beat);
  const results: PasteResult[] = [];
  for (const judged of block.takes) {
    const clip = judged.ok ? judged.take.clip : judged.clip;
    const piece = record.pieces.find((item) => item.clip === clip);
    const about = piece && { name: piece.name, row: piece.row };
    if (!judged.ok) {
      results.push({ ...about, why: judged.why });
      continue;
    }
    const { take } = judged;
    try {
      if (!piece) throw refused(`“${clip}” is not a piece this prompt asked for.`);
      const now = open.clips.filter((item) => item.clip.id === piece.clip);
      if (!now.some((item) => item.row === piece.row)) {
        const other = now[0];
        throw refused(
          other
            ? `“${piece.name}” is ${clipName(open, other)} now, so this take has no place. Copy a new prompt.`
            : `“${piece.name}” is no longer in the beat.`,
        );
      }
      const key = JSON.stringify([take.clip, ...filesOfTake(take)]);
      if (record.pasted[key]) {
        results.push({ ...about, again: true });
        continue;
      }
      const kept = await keepTake(take, {
        root,
        target: { pack: record.pack, row: piece.row },
        track: piece.track,
        read: (file, most) => readResult(resultsOf(root, record.run), file, most),
        made: {
          run: record.run,
          where: record.where,
          model: take.model,
          note: take.note,
          prompt: record.prompt,
          sent: record.sent,
          ...(piece.painting ? { painting: piece.painting } : {}),
        },
      });
      record.pasted[key] = kept.id;
      await writeRun(root, record);
      results.push({ ...about, take: kept });
    } catch (error) {
      if (!(error instanceof GfError)) throw error;
      console.error(`[${error.code}] a pasted take for ${piece?.row ?? clip}: ${error.message}`);
      results.push({ ...about, why: error.message });
    }
  }
  return results;
}

/**
 * The author's own files as one take: a picture, a sound, or one file for each image of a stack. They
 * come as `file`, or as `layer-0`, `layer-1`… with their names in `names`. `run` is the prompt they
 * answer, when it was copied from here.
 */
export async function bringTake(
  root: string,
  config: Config,
  form: Record<string, unknown>,
): Promise<Candidate> {
  const { pack, beat, clip, run, names } = form;
  if (!isText(pack) || !isText(beat) || !isText(clip))
    throw new GfError("GF_BAD_REQUEST", "Say which piece the file is for.");
  const open = await openBeat(config, pack, beat);
  const piece = placed(open, clip);
  const files = new Map<string, Buffer>();
  const one = async (name: string): Promise<string> => {
    const file = form[name];
    if (!(file instanceof File)) throw new GfError("GF_BAD_REQUEST", "A file is missing.");
    // Two images can have one name, so each is known by where it stands.
    const key = files.has(file.name) ? `${name} ${file.name}` : file.name;
    files.set(key, Buffer.from(await file.arrayBuffer()));
    return key;
  };
  let take: PastedTake;
  const by = { clip, model: "By hand", note: "Brought in by hand" };
  if (names === undefined) take = { ...by, is: "file", file: await one("file") };
  else {
    const list: unknown = isText(names) ? JSON.parse(names) : undefined;
    if (!Array.isArray(list) || !list.every(isText) || list.length < 3 || list.length > 4)
      throw new GfError("GF_BAD_REQUEST", "A stack has 3 or 4 images.");
    if (new Set(list).size < list.length || list.some((name) => !name.trim() || name.length > 40))
      throw refused("Give each image of the stack its own name, up to 40 characters.");
    const images = [];
    for (const [at, name] of list.entries()) images.push({ name, file: await one(`layer-${at}`) });
    take = { ...by, is: "stack", files: images };
  }
  const record = isText(run) && run !== "" ? await readRun(root, run) : undefined;
  const asked = record?.pieces.find((item) => item.clip === clip && item.row === piece.row);
  const media = open.rows.find((row) => row.key === piece.row)?.media;
  // A stack belongs to the painting it was cut from. Without a prompt that is what the piece shows now.
  const painting =
    take.is === "stack"
      ? (asked?.painting ?? (media && sha256(await readMedia(config, media.pack, media.file))))
      : undefined;
  return keepTake(take, {
    root,
    target: { pack, row: piece.row },
    track: piece.clip.track,
    made: {
      ...(asked && record
        ? { run: record.run, prompt: record.prompt, sent: record.sent }
        : { prompt: "", sent: [] }),
      where: "hand",
      model: take.model,
      note: take.note,
      ...(painting ? { painting } : {}),
    },
    read: async (file, most) => {
      const bytes = files.get(file);
      if (!bytes) throw refused(`${file} did not arrive.`);
      if (bytes.length > most)
        throw refused(
          `${file} is ${(bytes.length / MB).toFixed(1)} MB. The most is ${Math.floor(most / MB)} MB.`,
        );
      return bytes;
    },
  });
}

// Clearing up.

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 30;
const PICTURE = /\.(png|jpe?g|webp)$/i;
const SOUND = /\.(wav|mp3|ogg|m4a)$/i;

/** The files the skill offered as takes. A stack has many tries, and only the offered one is a take. */
async function offeredIn(folder: string): Promise<Set<string> | undefined> {
  try {
    const { takes } = readTakes(await readFile(join(folder, "block.json"), "utf8"));
    return new Set(takes.flatMap((item) => (item.ok ? filesOfTake(item.take) : [])));
  } catch (error) {
    // No block, or one that cannot be read: every file counts as something made.
    console.debug(`[making] no block in ${folder}: ${errorText(error)}`);
    return undefined;
  }
}

async function filesIn(folder: string): Promise<{ file: string; size: number }[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const found = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      found.push({ file: path.slice(folder.length + 1), size: (await handle.stat()).size });
    } finally {
      await handle.close();
    }
  }
  return found;
}

/**
 * Old results folders. One whose block was pasted whole, or that holds nothing made, is cleared after
 * 30 days. Any other may hold a sound somebody paid for, so it is only listed.
 */
export async function clearOldResults(
  root: string,
  now = Date.now(),
): Promise<{ folder: string; title: string; bytes: number }[]> {
  let names: string[];
  try {
    names = await readdir(join(root, "making"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const left = [];
  for (const name of names) {
    if (!RUN.test(name)) continue;
    const folder = resultsOf(root, name);
    try {
      const record = await readRun(root, name);
      if (now - Date.parse(record.created) < KEEP_DAYS * DAY_MS) continue;
      const files = await filesIn(folder);
      const pasted = new Set(Object.keys(record.pasted).flatMap((key) => JSON.parse(key)));
      const offer = await offeredIn(folder);
      const made = files
        .map(({ file }) => file.split(sep).join("/"))
        .filter((file) => !file.startsWith("given/"))
        // A sound was paid for, whether it was offered or not.
        .filter((file) => SOUND.test(file) || (PICTURE.test(file) && (offer?.has(file) ?? true)));
      if (made.every((file) => pasted.has(file)))
        await rm(folder, { recursive: true, force: true });
      else
        left.push({
          folder,
          title: record.title,
          bytes: files.reduce((sum, { size }) => sum + size, 0),
        });
    } catch (error) {
      // A folder that cannot be read is left alone. It never stops the work at hand.
      console.error(`[GF_INTERNAL] old results in ${folder}: ${errorText(error)}`);
    }
  }
  return left;
}

/** Read what the page sent as a request to make something. */
export function askOf(body: Record<string, unknown>): Ask {
  const { pack, beat, clip, where, want, stack, files } = body;
  const bad = (what: string) => new GfError("GF_BAD_REQUEST", `"${what}" is missing or wrong.`);
  if (!isText(pack) || !isText(beat) || !isText(clip)) throw bad("clip");
  if (!isWhere(where)) throw bad("where");
  if (!isText(want) || want.length > 5000) throw bad("want");
  if (!Array.isArray(files) || !files.every(isText)) throw bad("files");
  if (stack !== undefined) {
    const ok =
      Array.isArray(stack) &&
      (stack.length === 3 || stack.length === 4) &&
      stack.every((item) => isObject(item) && isText(item.name) && item.name.trim() !== "");
    if (!ok) throw bad("stack");
  }
  return { pack, beat, clip, where, want, files, stack: stack as Ask["stack"] };
}
