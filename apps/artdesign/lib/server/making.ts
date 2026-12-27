// Making a piece outside ArtDesign (#1301): a copied prompt gets a run and a folder for its results, and
// a pasted block or the author's own file becomes a take. Nothing here makes a picture or a sound, asks a
// provider or writes to a pack. What a prompt was for is kept outside the results folder, so a session
// that writes there cannot change it.
import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";
import { rootedTravel, type StackLayer, stackIssues } from "@dark-tower/pack-core";
import {
  type EffectPart,
  isEffectPart,
  recordedParts,
  spokenWords,
  TRACK_NAMES,
} from "../beat-timeline.ts";
import { errorText, GfError } from "../errors.ts";
import {
  type LinePart,
  NARRATOR,
  partsFit,
  readParts,
  spokenOf,
  startingParts,
} from "../line-parts.ts";
import { isWhere, makePrompt, type SpokenPart, type Wanted, type Where } from "../make-prompt.ts";
import { isObject } from "../objects.ts";
import { type PastedTake, RUN, readTakes } from "../pasted.ts";
import { packMediaUrl } from "../stage.ts";
import { LOREMASTER_VOICE } from "../voices.ts";
import { doubtOf, heardIn, joinWavs, readWav, type Wav } from "../wav.ts";
import { clipName, nameOfPlaced, type OpenBeat, openBeat, type PlacedClip } from "./beat-facts.ts";
import { board, type Pin, pinCopy } from "./board.ts";
import {
  addCandidate,
  addRecording,
  addStack,
  type Candidate,
  type LayerIn,
  type Made,
  openPicture,
  PICTURE_MAX_BYTES,
  SOUND_MAX_BYTES,
  sha256,
  soundType,
  type TakePart,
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
  /** One image of the stack the picture has, to make again. The others stay as they are. */
  again?: string | undefined;
  /** Of an effect: which of its own pictures. */
  part?: EffectPart | undefined;
  /** The offered pictures the author ticked. */
  files: string[];
  /** A line, in the parts it is spoken in. */
  parts?: LinePart[] | undefined;
  /** Other lines of this beat that go in the same prompt. */
  others?: { clip: string; want: string; parts: LinePart[] }[] | undefined;
};
type RunPiece = {
  clip: string;
  row: string;
  track: string;
  name: string;
  /** What the piece played when the prompt was copied, by its content. */
  painting?: string | undefined;
  /** A line's parts as they were copied. A block names them by letter and never says their words. */
  parts?: LinePart[] | undefined;
  /** The one image of the stack that was asked for. */
  again?: string | undefined;
  /** Of an effect: which of its own pictures was asked for. */
  part?: EffectPart | undefined;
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

export function placed(
  open: OpenBeat,
  clip: string,
  part?: EffectPart | undefined,
): PlacedClip & { row: string } {
  const found = open.clips.find((item) => item.clip.id === clip && item.part === part);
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

/** The stack a picture has in the pack now, back to front. */
function stackIn(open: OpenBeat, { clip }: PlacedClip): readonly StackLayer[] {
  const id = clip.track === "picture" ? clip.ref : undefined;
  const asset = id !== undefined && Object.hasOwn(open.assets, id) ? open.assets[id] : undefined;
  return (asset?.type === "atomic" && asset.stack) || [];
}
const layerIn = (open: OpenBeat, item: PlacedClip, name: string): number => {
  const at = stackIn(open, item).findIndex((layer) => layer.name === name);
  if (at < 0) throw refused(`The stack has no image called “${name}” any more.`);
  return at;
};

export type Offer = Offered & { read: () => Promise<Buffer> };

/** The picture an effect is drawn on. */
const paintingOf = (open: OpenBeat, { clip, timeline }: PlacedClip): PlacedClip | undefined =>
  clip.track === "visual"
    ? open.clips.find((item) => item.timeline === timeline && item.clip.id === clip.picture)
    : undefined;

/** The painting a mask is for, which it cannot do without, and the mask there is now. */
async function maskOffers(config: Config, open: OpenBeat, item: PlacedClip): Promise<Offer[]> {
  const painting = paintingOf(open, item);
  if (!painting?.row) return [];
  // The mask is drawn from the painting, so it goes where the painting may go.
  const licence = await licenceOf(open.ws, painting.row);
  return [painting, item].flatMap((one): Offer[] => {
    const media = open.rows.find((entry) => entry.key === one.row);
    if (one.row === null || !media?.media || media.standIn) return [];
    const { pack, file } = media.media;
    const url = packMediaUrl(pack, file);
    return [
      {
        ...licence,
        key: `piece:${one.row}`,
        name: one === item ? "The mask it has now" : nameOfPlaced(open, one),
        small: `${url}&size=small`,
        full: url,
        ...(one === painting ? { needed: true } : {}),
        read: () => readMedia(config, pack, file),
      },
    ];
  });
}

/** EF-6: a mask is exactly as large as its painting. */
async function fitsPainting(
  root: string,
  config: Config,
  open: OpenBeat,
  item: PlacedClip,
  bytes: Buffer,
): Promise<void> {
  const row = paintingOf(open, item)?.row;
  const media = open.rows.find((entry) => entry.key === row)?.media;
  if (!media) throw refused("The painting this mask is for is not there.");
  const mask = await openPicture(root, bytes);
  const painting = await openPicture(root, await readMedia(config, media.pack, media.file));
  if (mask.width !== painting.width || mask.height !== painting.height)
    throw refused(
      `The mask is ${mask.width} × ${mask.height}, and its painting is ${painting.width} × ${painting.height}. They have to be the same size.`,
    );
}

/** Every picture that could go with a prompt for this piece. The refused ones are listed with why. */
async function offers(
  root: string,
  config: Config,
  open: OpenBeat,
  item: PlacedClip & { row: string },
  stack: boolean,
  again = false,
): Promise<Offer[]> {
  if (item.part === "mask") return maskOffers(config, open, item);
  if (!PICTURES.has(item.clip.track) && item.part !== "art") return [];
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
  if (again && found[0]) {
    // The other images are cut from the same painting, so they have its licence.
    const licence = await licenceOf(open.ws, item.row);
    const pack =
      open.rows.find((entry) => entry.key === item.row)?.media?.pack ?? open.ws.active.id;
    for (const [at, layer] of stackIn(open, item).entries()) {
      const url = packMediaUrl(pack, layer.file);
      found.push({
        ...licence,
        key: `layer:${at}`,
        name: `Image ${at + 1}, ${layer.name}`,
        small: `${url}&size=small`,
        full: url,
        read: () => readMedia(config, pack, layer.file),
      });
    }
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
  ask: {
    pack: string;
    beat: string;
    clip: string;
    stack: boolean;
    again?: boolean;
    part?: EffectPart | undefined;
  },
): Promise<Offered[]> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const { again = false } = ask;
  const list = await offers(
    root,
    config,
    open,
    placed(open, ask.clip, ask.part),
    ask.stack || again,
    again,
  );
  return list.map(({ read: _, ...item }) => item);
}

const EXTENSIONS: Record<string, string> = { "/9j/": "jpg", iVBO: "png", UklG: "webp" };
export const extensionOf = (bytes: Buffer) => EXTENSIONS[bytes.toString("base64", 0, 3)] ?? "png";

type LineAsk = Pick<Ask, "want" | "parts" | "stack" | "again">;

/** The line's parts, once they are known to be its words. */
function partsFor(open: OpenBeat, item: PlacedClip, ask: LineAsk): LinePart[] | undefined {
  const { clip, timeline } = item;
  if (clip.track !== "dialogue") return undefined;
  const caption = spokenWords(open.assets, clip);
  const name = open.namer.clip(clip, timeline);
  if (caption === undefined)
    throw new GfError("GF_BAD_REQUEST", `“${name}” has no written words to speak.`);
  const mouth = timeline.clips.find(
    (other) => other.track === "mouth" && other.follows === clip.id,
  );
  const parts =
    ask.parts ??
    startingParts(
      caption,
      mouth?.track === "mouth" ? mouth.character : undefined,
      recordedParts(open.assets, clip.voice),
    );
  if (!partsFit(parts, caption))
    throw new GfError(
      "GF_BAD_REQUEST",
      `The parts of “${name}” are not the words of the line. The story has changed them, so split it again.`,
    );
  for (const { who } of parts)
    if (who !== NARRATOR && !open.rows.some((row) => row.key === `characters:${who}`))
      throw new GfError("GF_BAD_REQUEST", `Nobody in this pack is called ${who}.`);
  return parts;
}

/** The voice a character has, and how it always sounds. */
export function voiceOf(rows: OpenBeat["rows"], who: string): { voice: string; style: string } {
  const value = rows.find((row) => row.key === `characters:${who}`)?.value;
  const voice = isObject(value) && isObject(value.voice) ? value.voice : {};
  return {
    voice: isText(voice.voice) && voice.voice ? voice.voice : LOREMASTER_VOICE,
    style: isText(voice.style) ? voice.style : "",
  };
}

const spokenParts = (open: OpenBeat, parts: readonly LinePart[]): SpokenPart[] =>
  parts.map((part) => {
    const own = voiceOf(open.rows, part.who);
    return {
      id: part.id,
      who: part.who === NARRATOR ? "Loremaster" : open.namer.character(part.who),
      voice: part.voice ?? own.voice,
      // How one voice sounds says nothing about another that is being tried.
      style: part.voice === undefined || part.voice === own.voice ? own.style : "",
      spoken: spokenOf(part),
    };
  });

function againText(open: OpenBeat, item: PlacedClip, name: string): string[] {
  const at = layerIn(open, item, name);
  const layers = stackIn(open, item);
  return [
    `This picture is a stack of ${layers.length} images. Make only image ${at + 1}, “${name}”, again, 1920 x 1080 and lined up with the others${at === 0 ? ". It is the back, so nothing shows through it" : ", with a transparent background"}. The others stay as they are.`,
    `Give it back as one "image" named “${name}”.`,
    ...layers.map((layer, i) => `${i + 1}. ${layer.name}${i === 0 ? " (the back)" : ""}`),
  ];
}

const MASK_TEXT = [
  "This is a mask for the painting that goes with it, and not a new picture: a black picture of exactly the painting's size, white where the effect shows.",
  "Grey is part of the effect, so a soft edge goes from white to black. Follow what is in the painting.",
];
const ART_TEXT = [
  "This is a fire on its own, on pure black, with nothing else in the picture. The game adds its light to the painting, so black is where nothing shows.",
];

function wantedOf(
  open: OpenBeat,
  item: PlacedClip,
  ask: LineAsk,
  parts: LinePart[] | undefined,
): Wanted {
  const { clip, part } = item;
  return {
    ...(parts ? { parts: spokenParts(open, parts) } : {}),
    clip: clip.id,
    track: clip.track,
    kind: part === "mask" ? "mask" : part ? "picture" : TRACK_NAMES[clip.track].toLowerCase(),
    name: nameOfPlaced(open, item),
    want: ask.want,
    more: part
      ? part === "mask"
        ? MASK_TEXT
        : ART_TEXT
      : ask.again !== undefined
        ? againText(open, item, ask.again)
        : ask.stack && [
            `Take this picture apart into ${ask.stack.length} images, one for each distance, all 1920 x 1080 and lined up. All but the back have a transparent background. Fill in what each nearer image was hiding.`,
            ...ask.stack.map(
              ({ name }, at) => `${at + 1}. ${name}${at === 0 ? " (the back)" : ""}`,
            ),
          ],
  };
}

type Asked = { item: PlacedClip & { row: string }; wanted: Wanted; parts: LinePart[] | undefined };

/** Every piece one prompt asks for, checked against the saved beat. */
function askedOf(open: OpenBeat, ask: Ask): Asked[] {
  const others = ask.others ?? [];
  const clips = [ask.clip, ...others.map(({ clip }) => clip)];
  if (new Set(clips).size < clips.length)
    throw new GfError("GF_BAD_REQUEST", "One line is asked for twice.");
  return [ask, ...others].map((one) => {
    const item = placed(open, one.clip, one === ask ? ask.part : undefined);
    if (one !== ask && item.clip.track !== "dialogue")
      throw new GfError("GF_BAD_REQUEST", "Only lines can share a prompt.");
    const parts = partsFor(open, item, one);
    return { item, parts, wanted: wantedOf(open, item, one, parts) };
  });
}

/** The prompt as it would be copied now. Reads only. */
export async function readPrompt(root: string, config: Config, ask: Ask): Promise<string> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const item = placed(open, ask.clip, ask.part);
  const again = ask.again !== undefined;
  const list = await offers(root, config, open, item, again || ask.stack !== undefined, again);
  const files = list.filter((file) => file.may && ask.files.includes(file.key));
  return makePrompt({
    where: ask.where,
    facts: open.facts,
    wanted: askedOf(open, ask).map(({ wanted }) => wanted),
    files: files.map(({ name }, at) => ({ path: `given/${at + 1}`, name })),
  });
}

/** The pictures the author ticked, each allowed to go now. */
function chosenOf(list: readonly Offer[], keys: readonly string[]): Offer[] {
  return keys.map((key) => {
    const file = list.find((entry) => entry.key === key);
    if (!file) throw new GfError("GF_LICENCE", "A picture that was ticked is no longer here.");
    if (!file.may) throw new GfError("GF_LICENCE", `“${file.name}” cannot go. ${file.why}`);
    return file;
  });
}

/** One flat picture to make on a web page: its words, and the pictures that go with them. */
export async function handPicture(
  root: string,
  config: Config,
  open: OpenBeat,
  clip: string,
  want: string,
  pick: { files: readonly string[] } | { ticks: Readonly<Record<string, boolean>> },
): Promise<{ row: string; name: string; prompt: string; files: Offer[]; left: string[] }> {
  const item = placed(open, clip);
  if (!PICTURES.has(item.clip.track))
    throw new GfError("GF_BAD_REQUEST", "Only a picture has a folder of its own.");
  const list = await offers(root, config, open, item, false);
  const goes = (file: Offer) =>
    file.may && (("ticks" in pick ? pick.ticks[file.key] : undefined) ?? file.ticked);
  const files = "files" in pick ? chosenOf(list, pick.files) : list.filter(goes);
  return {
    row: item.row,
    name: open.namer.clip(item.clip, item.timeline),
    prompt: makePrompt({
      where: "hand",
      facts: open.facts,
      wanted: [wantedOf(open, item, { want }, undefined)],
      files: files.map(({ name }) => ({ path: "attach", name })),
    }),
    files,
    left: list.filter((file) => !files.includes(file)).map(({ name }) => name),
  };
}

/** Copy the prompt: give it a run, a folder for its results, and the files that go with it. */
export async function startRun(
  root: string,
  config: Config,
  ask: Ask,
): Promise<{ run: string; prompt: string }> {
  const open = await openBeat(config, ask.pack, ask.beat);
  const item = placed(open, ask.clip, ask.part);
  const again = ask.again !== undefined;
  const mask = ask.part === "mask";
  const list = await offers(root, config, open, item, again || ask.stack !== undefined, again);
  const chosen = chosenOf(list, ask.files);
  const painting = list.find((file) => file.needed);
  if ((ask.stack || again || mask) && (!painting || !chosen.includes(painting)))
    throw new GfError(
      "GF_LICENCE",
      painting
        ? `${mask ? "A mask is drawn on" : "A stack is cut from"} “${painting.name}”, so it has to go with the prompt. ${painting.why}`
        : mask
          ? "There is no picture here to draw a mask on yet."
          : "There is no picture here to take apart yet.",
    );
  const asked = askedOf(open, ask);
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
    const wanted = asked.map((one) => one.wanted);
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
      pieces: asked.map(({ item: one, parts }) => ({
        clip: one.clip.id,
        row: one.row,
        track: one.clip.track,
        name: nameOfPlaced(open, one),
        ...(one.part ? { part: one.part } : {}),
        ...(painting && (ask.stack || again || mask)
          ? { painting: sent[chosen.indexOf(painting)]?.sha256 }
          : {}),
        ...(ask.again === undefined ? {} : { again: ask.again }),
        ...(parts ? { parts } : {}),
      })),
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
    if (read < bytes.length) throw refused(`${file} changed while it was read. Try again.`);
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
export function refuseWrongKind(track: string, file: string, bytes: Buffer): void {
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
  /** A line's parts, when they are known. */
  parts?: readonly LinePart[] | undefined;
  /** The stack the picture has now, which one new image is put in. */
  stack?: (() => Promise<LayerIn[]>) | undefined;
  /** Refuses a picture that is no use to this piece, before it is kept. */
  fits?: ((bytes: Buffer) => Promise<void>) | undefined;
  /** Reads one of the take's files. */
  read: (file: string, most: number) => Promise<Buffer>;
};

const filesOfTake = (take: PastedTake): string[] => {
  if (take.is === "file") return [take.file];
  if (take.is === "image") return [take.image.file];
  return (take.is === "stack" ? take.files : take.parts).map(({ file }) => file);
};
const nameOf = (file: string) => file.split(/[\\/]/).pop() ?? file;

const asTold = ({ who, words, spoken }: LinePart): TakePart => ({
  who,
  words,
  ...(spoken === undefined ? {} : { spoken }),
});

/** What can be heard in one recording, or a refusal when that is nothing. */
function listened(file: string, bytes: Buffer): { wav: Wav; stops: boolean } | undefined {
  if (soundType(bytes) !== "wav") return undefined;
  const wav = readWav(bytes, nameOf(file));
  const heard = heardIn(wav);
  if (heard?.silent) throw refused(`${nameOf(file)} is silent.`);
  return { wav, stops: heard?.stops ?? false };
}

type Heard = {
  part: string | undefined;
  file: string;
  bytes: Buffer;
  wav?: Wav;
  stops?: boolean;
};

/** A line as one take: one recording of all of it, or one for each part, joined in order. */
async function keepLine(take: PastedTake, keep: Keep): Promise<Candidate> {
  const { root, target, track, made, read, parts } = keep;
  const files =
    take.is === "file"
      ? [{ part: undefined, file: take.file }]
      : take.is === "parts"
        ? take.parts
        : [];
  const heard: Heard[] = [];
  for (const { part, file } of files) {
    const bytes = await read(file, SOUND_MAX_BYTES);
    refuseWrongKind(track, file, bytes);
    heard.push({ part, file, bytes, ...listened(file, bytes) });
  }
  const [first] = heard;
  if (!first) throw refused("A line needs a recording.");
  const doubt = (list: readonly { wav?: Wav; stops?: boolean; words: string }[]) =>
    list
      .map(({ wav, stops, words }) => wav && doubtOf(wav.ms, words, stops ?? false))
      .find((why) => why !== undefined);
  const more = (told: TakePart[] | undefined, why: string | undefined) => ({
    made,
    ...(told ? { parts: told } : {}),
    ...(why ? { doubt: why } : {}),
  });
  // One recording of the whole line. With several voices the author still has to say where each ends.
  if (take.is === "file" || (heard.length === 1 && (parts?.length ?? 1) === 1)) {
    if (first.part !== undefined && parts && first.part !== parts[0]?.id)
      throw refused(`The line has no part ${first.part}.`);
    const all = parts?.map(({ words }) => words).join(" ") ?? "";
    const told = parts?.map(asTold);
    const [only] = told ?? [];
    if (told?.length === 1 && only && first.wav) {
      only.startMs = 0;
      only.endMs = Math.round(first.wav.ms);
    }
    return addRecording(root, target, nameOf(first.file), null, first.bytes, null, {
      ...more(told, doubt([{ ...first, words: all }])),
    });
  }
  if (!parts) throw refused("ArtDesign does not know the parts of this line. Copy a new prompt.");
  const missing = parts.filter(({ id }) => !heard.some(({ part }) => part === id));
  const unknown = heard.find(({ part }) => !parts.some(({ id }) => id === part));
  if (unknown) throw refused(`The line has no part ${unknown.part}.`);
  if (missing.length > 0 || heard.length > parts.length)
    throw refused(
      missing.length > 0
        ? `Part ${missing.map(({ id }) => id).join(" and ")} is missing, so the line is not whole.`
        : "Two recordings are for the same part.",
    );
  const inOrder = parts.map((part) => {
    const found = heard.find((item) => item.part === part.id);
    if (!found?.wav)
      throw refused(
        `${nameOf(found?.file ?? part.id)} is not a WAV, and only WAV recordings can be joined.`,
      );
    return { ...found, wav: found.wav, name: nameOf(found.file), words: part.words };
  });
  const { bytes, times } = joinWavs(inOrder);
  if (bytes.length > SOUND_MAX_BYTES) throw refused("The joined line is over 50 MB.");
  return addRecording(root, target, "line.wav", null, Buffer.from(bytes.buffer), null, {
    ...more(
      parts.map((part, at) => ({ ...asTold(part), ...times[at] })),
      doubt(inOrder),
    ),
  });
}

/** One take, checked and kept beside the piece. The pack is not touched. */
export async function keepTake(take: PastedTake, keep: Keep): Promise<Candidate> {
  const { root, target, track, made, read } = keep;
  if (track === "dialogue" && (take.is === "file" || take.is === "parts"))
    return keepLine(take, keep);
  if (take.is === "parts") throw refused("Only a line is spoken in parts.");
  if (take.is === "file") {
    const sound = SOUNDS.has(track);
    const bytes = await read(take.file, sound ? SOUND_MAX_BYTES : PICTURE_MAX_BYTES);
    refuseWrongKind(track, take.file, bytes);
    if (sound) listened(take.file, bytes);
    await keep.fits?.(bytes);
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
        // The ground and what stands on it have their travel worked out, never filled in.
        travel: image.travel ?? rootedTravel(take.files, image) ?? travels[at] ?? 0,
        // No drift and a drift of nought are the same thing, and the pack has one way to say it.
        drift: image.drift || undefined,
        bytes: await read(image.file, PICTURE_MAX_BYTES),
      });
    const [issue] = stackIssues(layers);
    if (issue) throw refused(issue.message);
    return addStack(root, target, "Stack", null, layers, null, { made });
  }
  const layers = (await keep.stack?.()) ?? [];
  const { name, file } = take.image;
  const at = layers.findIndex((layer) => layer.name === name);
  if (at < 0) throw refused(`The picture has no stack with an image called “${name}”.`);
  const bytes = await read(file, PICTURE_MAX_BYTES);
  const next = layers.map((layer, i) => (i === at ? { ...layer, file, bytes } : layer));
  return addStack(root, target, "Stack", null, next, null, { made });
}

/** The images of a picture's stack as they are in the pack, read when they are needed. */
const stackNow =
  (config: Config, open: OpenBeat, item: PlacedClip) => async (): Promise<LayerIn[]> => {
    const pack = open.rows.find((row) => row.key === item.row)?.media?.pack ?? open.ws.active.id;
    return Promise.all(
      stackIn(open, item).map(async (layer) => ({
        ...layer,
        bytes: await readMedia(config, pack, layer.file),
      })),
    );
  };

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
      if (piece.parts) {
        const [line] = now.filter((item) => item.row === piece.row);
        const caption = line?.clip.track === "dialogue" && spokenWords(open.assets, line.clip);
        if (!caption || !partsFit(piece.parts, caption))
          throw refused(
            `The story's words for “${piece.name}” changed after the prompt was copied. Copy a new prompt.`,
          );
      }
      if (take.is === "image" && take.image.name !== piece.again)
        throw refused(
          piece.again === undefined
            ? "This prompt did not ask for one image of a stack."
            : `This prompt asked for “${piece.again}”, not “${take.image.name}”.`,
        );
      const here = now.find((item) => item.row === piece.row);
      const key = JSON.stringify([take.clip, ...filesOfTake(take)]);
      if (record.pasted[key]) {
        results.push({ ...about, again: true });
        continue;
      }
      const kept = await keepTake(take, {
        root,
        target: { pack: record.pack, row: piece.row },
        track: piece.track,
        parts: piece.parts,
        ...(here ? { stack: stackNow(config, open, here) } : {}),
        ...(here?.part === "mask"
          ? { fits: (bytes: Buffer) => fitsPainting(root, config, open, here, bytes) }
          : {}),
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
  const part = isEffectPart(form.part) ? form.part : undefined;
  const piece = placed(open, clip, part);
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
  const told = isText(form.parts) ? readParts(JSON.parse(form.parts)) : undefined;
  // A recording of a line nobody wrote down can still be brought in.
  const written = piece.clip.track === "dialogue" && spokenWords(open.assets, piece.clip);
  const line = written ? partsFor(open, piece, { want: "", parts: told }) : undefined;
  if (line && form["part-0"] !== undefined) {
    const files = [];
    for (const [at, { id }] of line.entries())
      files.push({ part: id, file: await one(`part-${at}`) });
    take = { ...by, is: "parts", parts: files };
  } else if (isText(form.layer))
    take = { ...by, is: "image", image: { name: form.layer, file: await one("file") } };
  else if (names === undefined) take = { ...by, is: "file", file: await one("file") };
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
  const mask = part === "mask";
  const shows = mask ? paintingOf(open, piece)?.row : piece.row;
  const media = open.rows.find((row) => row.key === shows)?.media;
  // A stack or a mask belongs to the painting it was cut from. Without a prompt that is the one there now.
  const painting =
    take.is === "stack" || take.is === "image" || mask
      ? (asked?.painting ?? (media && sha256(await readMedia(config, media.pack, media.file))))
      : undefined;
  return keepTake(take, {
    root,
    target: { pack, row: piece.row },
    track: piece.clip.track,
    parts: line,
    stack: stackNow(config, open, piece),
    ...(mask ? { fits: (bytes: Buffer) => fitsPainting(root, config, open, piece, bytes) } : {}),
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
  const { pack, beat, clip, where, want, stack, files, parts, others, again, part } = body;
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
  if (again !== undefined && !(isText(again) && again !== "")) throw bad("again");
  if (part !== undefined && !isEffectPart(part)) throw bad("part");
  const partsIn = (value: unknown, what: string): LinePart[] => {
    const read = readParts(value);
    if (!read) throw bad(what);
    return read;
  };
  if (others !== undefined && (!Array.isArray(others) || others.length > 40)) throw bad("others");
  return {
    pack,
    beat,
    clip,
    where,
    want,
    files,
    stack: stack as Ask["stack"],
    ...(again === undefined ? {} : { again }),
    ...(part === undefined ? {} : { part }),
    ...(parts === undefined ? {} : { parts: partsIn(parts, "parts") }),
    ...(others === undefined
      ? {}
      : {
          others: others.map((item: unknown) => {
            if (!isObject(item) || !isText(item.clip) || !isText(item.want)) throw bad("others");
            if (item.want.length > 5000) throw bad("others");
            return { clip: item.clip, want: item.want, parts: partsIn(item.parts, "others") };
          }),
        }),
  };
}
