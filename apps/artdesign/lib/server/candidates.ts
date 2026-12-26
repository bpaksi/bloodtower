import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Ground, TowerMood } from "@dark-tower/pack-core";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { GfError } from "../errors.ts";
import type { Where } from "../make-prompt.ts";
import { MOUTH_PICTURES } from "../mouths.ts";
import type { Credit } from "./gamefoundry/contract.ts";
import { refuseLookOnly } from "./look-only.ts";
import { resolveInside } from "./packs.ts";
import { digest } from "./pair.ts";

type Target = { pack: string; row: string };
export type Candidate = Target & {
  id: string;
  source: string;
  /** A recording's file type. Left out for a picture. */
  sound?: SoundType;
  /** Zero for a recording. */
  width: number;
  height: number;
  revision: string | null;
  brief?: string | null;
  created: string;
  size: number;
  sha256?: string;
  /** Whose work it is, when it came from the open art catalog. It stays with the file. */
  credit?: Credit;
  /** How it was made, when it came from a prompt ArtDesign copied (#1301). */
  made?: Made;
  /** The images of a stack, back to front. The picture itself then shows them laid together. */
  stack?: StackFile[];
  /** Who says what in a recorded line, in the story's words and as spoken (#1303). */
  parts?: TakePart[];
  /** The mood of the Tower this version of the picture is for. A beat's picture has one place for all. */
  version?: TowerMood;
  /** How many mouths stand side by side in a strip of them (#1279). */
  frames?: number;
  /** Why the recording may not be whole. The author is asked before it is used. */
  doubt?: string;
  /** A picture ArtDesign once had painted itself, before #1301. Shown, never made any more. */
  generation?: { id: string; tool: string; model: string; cost: string; revision: string };
};
export type Made = {
  run?: string | undefined;
  where: Where;
  model: string;
  note: string;
  prompt: string;
  /** The files that went with the prompt. */
  sent: { name: string; sha256: string }[];
  /** The painting a stack was cut from. It is no use on any other. */
  painting?: string | undefined;
};
/** One part of a recorded line. Its times are both there or both missing. */
export type TakePart = {
  who: string;
  words: string;
  spoken?: string | undefined;
  startMs?: number | undefined;
  endMs?: number | undefined;
};
/** A line of one voice is the whole recording. One of several needs to know where each ends. */
export const needsTimes = (take: Pick<Candidate, "parts">): boolean =>
  (take.parts?.length ?? 0) > 1 &&
  take.parts?.some((part) => part.startMs === undefined || part.endMs === undefined) === true;
export type StackFile = {
  name: string;
  travel: number;
  drift?: number | undefined;
  ground?: Ground | undefined;
  foot?: number | undefined;
  type: "png" | "webp";
  size: number;
  sha256: string;
};
type More = {
  credit?: Credit | undefined;
  made?: Made | undefined;
  parts?: TakePart[] | undefined;
  doubt?: string | undefined;
  version?: TowerMood | undefined;
};
export type SoundType = "ogg" | "mp3" | "wav" | "m4a";
const SOUND_MIME: Record<SoundType, string> = {
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
};
/** Music is longer than a picture is large. */
export const SOUND_MAX_BYTES = 50 * 1024 * 1024;

/** What a recording is, by its first bytes: a name can be wrong. */
export function soundType(bytes: Buffer): SoundType | null {
  const text = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (text(0, 4) === "RIFF" && text(8, 12) === "WAVE") return "wav";
  if (text(0, 4) === "OggS") return "ogg";
  if (text(4, 8) === "ftyp") return "m4a";
  if (text(0, 3) === "ID3" || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe6) === 0xe2))
    return "mp3";
  return null;
}
const directory = (root: string, { pack, row }: Target) =>
  join(root, "candidates", digest(JSON.stringify([pack, row])));
export const invalidCandidate = () =>
  new GfError(
    "GF_DROP_INVALID",
    "Choose a valid PNG, JPEG or WebP up to 16 MiB and 32 megapixels.",
  );
const badName = (source: string) =>
  !source || /[\\/\0]/.test(source) || source === ".." || source === ".";

/** The largest picture ArtDesign keeps. `check.mjs` of the beat-make skill has the same limit. */
export const PICTURE_MAX_BYTES = 16 * 1024 * 1024;
export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function addCandidate(
  root: string,
  target: Target,
  source: string,
  revision: string | null,
  bytes: Buffer,
  brief: string | null = null,
  more: More = {},
) {
  if (badName(source)) throw invalidCandidate();
  return keepPicture(root, target, source, revision, await openPicture(root, bytes), brief, more);
}

/** A picture whose every pixel was read. Only `openPicture` makes one. */
export type OpenedPicture = { bytes: Buffer; width: number; height: number };

/** Read a whole picture and refuse a damaged, moving or look-only one. Nothing is kept yet. */
export async function openPicture(root: string, bytes: Buffer): Promise<OpenedPicture> {
  if (!bytes.length || bytes.length > PICTURE_MAX_BYTES) throw invalidCandidate();
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
    failOn: "warning",
  });
  const info = await image.metadata().catch(() => {
    throw invalidCandidate();
  });
  if (!["png", "jpeg", "webp"].includes(info.format) || (info.pages ?? 1) > 1)
    throw invalidCandidate();
  // Decode all pixels before publishing the original bytes.
  await image
    .raw()
    .toBuffer()
    .catch(() => {
      throw invalidCandidate();
    });
  await refuseLookOnly(root, bytes);
  return { bytes, width: info.width, height: info.height };
}

export const keepPicture = (
  root: string,
  target: Target,
  source: string,
  revision: string | null,
  { bytes, width, height }: OpenedPicture,
  brief: string | null = null,
  more: More = {},
) => keep(root, target, bytes, { source, revision, brief, width, height, ...kept(more) });

export type LayerIn = {
  name: string;
  travel: number;
  drift?: number | undefined;
  ground?: Ground | undefined;
  foot?: number | undefined;
  /** What the file is called where it came from, to say which one is wrong. */
  file: string;
  bytes: Buffer;
};
const STACK_WIDTH = 1920;
const STACK_HEIGHT = 1080;

/** One image of a stack: its size, and whether anything can be seen through it. */
async function layerOf({ file, bytes }: LayerIn, back: boolean): Promise<"png" | "webp"> {
  const bad = (why: string) => new GfError("GF_DROP_INVALID", `${file} ${why}`);
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
    failOn: "warning",
  });
  try {
    const { format, width, height, pages } = await image.metadata();
    if ((format !== "png" && format !== "webp") || (pages ?? 1) > 1)
      throw bad("is not a still PNG or WebP.");
    if (width !== STACK_WIDTH || height !== STACK_HEIGHT)
      throw bad(
        `is ${width} × ${height}. Every image of a stack is ${STACK_WIDTH} × ${STACK_HEIGHT}.`,
      );
    // Decode every pixel, so a file cut short is refused here.
    await image.raw().toBuffer();
    const clear = !(await image.stats()).isOpaque;
    if (back && clear) throw bad("is the back of the stack, so nothing may show through it.");
    if (!back && !clear) throw bad("has no transparent part, so it would hide what is behind it.");
    return format;
  } catch (error) {
    if (error instanceof GfError) throw error;
    throw new GfError("GF_DROP_INVALID", `${file} cannot be opened as a picture.`, {
      cause: error,
    });
  }
}

/** A stack as one take: its images back to front, and a picture of them laid together. */
export async function addStack(
  root: string,
  target: Target,
  source: string,
  revision: string | null,
  layers: readonly LayerIn[],
  brief: string | null = null,
  more: More = {},
) {
  const stack: StackFile[] = [];
  for (const [at, layer] of layers.entries()) {
    if (layer.bytes.length > PICTURE_MAX_BYTES)
      throw new GfError("GF_DROP_INVALID", `${layer.file} is over 16 MiB.`);
    const type = await layerOf(layer, at === 0);
    await refuseLookOnly(root, layer.bytes);
    const { name, travel, drift, ground, foot, bytes } = layer;
    stack.push({
      name,
      travel,
      ...(drift ? { drift } : {}),
      ...(ground ? { ground } : {}),
      ...(foot === undefined ? {} : { foot }),
      type,
      size: bytes.length,
      sha256: sha256(bytes),
    });
  }
  const [back, ...near] = layers.map((layer) => layer.bytes);
  const whole = await getSharp(
    undefined,
    undefined,
  )(back)
    .composite(near.map((input) => ({ input })))
    .webp({ quality: 88 })
    .toBuffer();
  await refuseLookOnly(root, whole);
  return keep(
    root,
    target,
    whole,
    {
      source,
      revision,
      brief,
      width: STACK_WIDTH,
      height: STACK_HEIGHT,
      stack,
      ...kept(more),
    },
    layers.map((layer) => layer.bytes),
  );
}

/**
 * A character's mouths as one take (#1279): a strip of eight, or eight pictures joined into one here.
 * Left to right they are Rhubarb's shapes: closed (X and A), then B to H.
 */
export async function addMouths(
  root: string,
  target: Target,
  files: readonly { file: string; bytes: Buffer }[],
  brief: string | null = null,
  more: More = {},
) {
  const [first] = files;
  if (!first || (files.length !== 1 && files.length !== MOUTH_PICTURES))
    throw new GfError(
      "GF_DROP_INVALID",
      `Bring one strip of ${MOUTH_PICTURES} mouths, or ${MOUTH_PICTURES} pictures. This is ${files.length}.`,
    );
  const pictures = [];
  for (const { file, bytes } of files) {
    if (bytes.length > PICTURE_MAX_BYTES)
      throw new GfError("GF_DROP_INVALID", `${file} is over 16 MiB.`);
    await refuseLookOnly(root, bytes);
    pictures.push(await mouthOf(file, bytes));
  }
  const [{ width, height }] = pictures as [(typeof pictures)[number]];
  let strip = first.bytes;
  if (files.length === 1) {
    if (width % MOUTH_PICTURES !== 0)
      throw new GfError(
        "GF_DROP_INVALID",
        `${first.file} is ${width} wide, which is not ${MOUTH_PICTURES} mouths of one width.`,
      );
  } else {
    const other = pictures.findIndex((one) => one.width !== width || one.height !== height);
    const odd = pictures[other];
    if (odd)
      throw new GfError(
        "GF_DROP_INVALID",
        `${files[other]?.file} is ${odd.width} × ${odd.height}, and ${first.file} is ${width} × ${height}. Every mouth has one size.`,
      );
    if (width * MOUTH_PICTURES * height > 32000000)
      throw new GfError("GF_DROP_INVALID", "The mouths together are over 32 megapixels.");
    strip = await getSharp(
      undefined,
      undefined,
    )({
      create: {
        width: width * MOUTH_PICTURES,
        height,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite(pictures.map(({ upright }, at) => ({ input: upright, left: at * width, top: 0 })))
      .png()
      .toBuffer();
  }
  if (strip.length > PICTURE_MAX_BYTES)
    throw new GfError("GF_DROP_INVALID", "The mouths together are over 16 MiB.");
  return keep(root, target, strip, {
    source: files.length === 1 ? first.file : "Mouths",
    revision: null,
    brief,
    frames: MOUTH_PICTURES,
    width: files.length === 1 ? width : width * MOUTH_PICTURES,
    height,
    ...kept(more),
  });
}

/** One picture of a mouth, whole and the right way up. */
async function mouthOf(file: string, bytes: Buffer) {
  try {
    const image = getSharp(undefined, undefined)(bytes, {
      limitInputPixels: 32000000,
      failOn: "warning",
    });
    const { format, pages } = await image.metadata();
    if (["png", "jpeg", "webp"].includes(format) && (pages ?? 1) === 1) {
      const { data, info } = await image.autoOrient().png().toBuffer({ resolveWithObject: true });
      return { upright: data, width: info.width, height: info.height };
    }
  } catch (error) {
    throw new GfError("GF_DROP_INVALID", `${file} cannot be opened as a picture.`, {
      cause: error,
    });
  }
  throw new GfError("GF_DROP_INVALID", `${file} is not a still PNG, JPEG or WebP.`);
}

/** A recording as a take (#1252). Its samples are read by the page, which is what plays it. */
export async function addRecording(
  root: string,
  target: Target,
  source: string,
  revision: string | null,
  bytes: Buffer,
  brief: string | null = null,
  more: More = {},
) {
  const sound = soundType(bytes);
  if (!sound || bytes.length > SOUND_MAX_BYTES || badName(source))
    throw new GfError("GF_DROP_INVALID", "Choose a WAV, MP3, Ogg or M4A recording up to 50 MiB.");
  await refuseLookOnly(root, bytes);
  return keep(root, target, bytes, {
    source,
    sound,
    revision,
    brief,
    width: 0,
    height: 0,
    ...kept(more),
  });
}

const kept = ({ credit, made, parts, doubt, version }: More) => ({
  ...(version ? { version } : {}),
  ...(parts ? { parts } : {}),
  ...(doubt ? { doubt } : {}),
  ...(credit ? { credit } : {}),
  ...(made ? { made } : {}),
});

async function keep(
  root: string,
  target: Target,
  bytes: Buffer,
  about: Omit<Candidate, "pack" | "row" | "id" | "created" | "size" | "sha256">,
  layers: readonly Buffer[] = [],
): Promise<Candidate> {
  const id = randomUUID();
  const record: Candidate = {
    pack: target.pack,
    row: target.row,
    id,
    ...about,
    created: new Date().toISOString(),
    size: bytes.length,
    sha256: sha256(bytes),
  };
  const dir = directory(root, target);
  const stage = join(dir, `.${id}`);
  await mkdir(stage, { recursive: true, mode: 0o700 });
  try {
    await writeFile(join(stage, "image"), bytes);
    for (const [at, layer] of layers.entries()) await writeFile(join(stage, `layer-${at}`), layer);
    await writeFile(join(stage, "info.json"), JSON.stringify(record));
    await rename(stage, join(dir, id));
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  return record;
}
export async function candidates(root: string, target: Target) {
  const dir = directory(root, target);
  const ids = await readdir(dir).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const records = await Promise.all(
    ids
      .filter((id) => /^[a-f0-9-]{36}$/.test(id))
      .map(async (id) => {
        try {
          const path = join(dir, id);
          const item: Candidate = JSON.parse(await readFile(join(path, "info.json"), "utf8"));
          if (
            (item.generation != null &&
              [item.generation.id, item.generation.cost, item.generation.revision].some(
                (field) => typeof field !== "string",
              )) ||
            typeof item.created !== "string" ||
            typeof item.source !== "string" ||
            (item.brief != null && typeof item.brief !== "string") ||
            (item.revision != null && typeof item.revision !== "string") ||
            !Number.isSafeInteger(item.width) ||
            !Number.isSafeInteger(item.height) ||
            !Number.isSafeInteger(item.size) ||
            item.id !== id ||
            item.pack !== target.pack ||
            item.row !== target.row
          )
            throw new GfError("GF_DROP_INVALID", "Candidate record does not match this asset.");
          const size = await stat(join(path, "image"))
            .then((s) => s.size)
            .catch((error) => {
              if (error.code === "ENOENT") return null;
              throw error;
            });
          return { ...item, missing: size !== item.size };
        } catch (error) {
          console.error(
            "[GF_DROP_INVALID] Cannot read candidate",
            id,
            error instanceof Error ? error.name : "Unknown error",
          );
          return { id, created: "", unreadable: true as const };
        }
      }),
  );
  return records.sort((a, b) => b.created.localeCompare(a.created));
}

/** Say where each part of a recorded line ends. The last end is the end of the recording. */
export async function markParts(
  root: string,
  target: Target,
  id: string,
  ends: readonly number[],
): Promise<Candidate> {
  const { info } = await readCandidate(root, target, id);
  const parts = info.parts ?? [];
  if (
    !info.sound ||
    parts.length < 2 ||
    ends.length !== parts.length ||
    ends.some((end, at) => !Number.isSafeInteger(end) || end <= (ends[at - 1] ?? 0))
  )
    throw new GfError("GF_BAD_REQUEST", "Each part has to end after the one before it.");
  const next: Candidate = {
    ...info,
    parts: parts.map((part, at) => ({ ...part, startMs: ends[at - 1] ?? 0, endMs: ends[at] })),
  };
  const path = join(directory(root, target), id, "info.json");
  const temp = `${path}.${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(next), { flag: "wx" });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
  return next;
}

export async function readCandidate(root: string, target: Target, id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw invalidCandidate();
  const relative = join("candidates", digest(JSON.stringify([target.pack, target.row])), id);
  const info: Candidate = JSON.parse(
    await readFile(await resolveInside({ dir: root }, join(relative, "info.json")), "utf8"),
  );
  if (info.id !== id || info.row !== target.row || info.pack !== target.pack)
    throw invalidCandidate();
  const path = await resolveInside({ dir: root }, join(relative, "image"));
  if (
    (await stat(path)).size !== info.size ||
    info.size > (info.sound ? SOUND_MAX_BYTES : PICTURE_MAX_BYTES)
  )
    throw invalidCandidate();
  const bytes = await readFile(path);
  if (info.sha256 && sha256(bytes) !== info.sha256) throw invalidCandidate();
  if (info.sound) {
    if (soundType(bytes) !== info.sound) throw invalidCandidate();
    return { info, bytes, image: null, format: info.sound };
  }
  const image = getSharp(undefined, undefined)(bytes, {
    limitInputPixels: 32000000,
  });
  const { format } = await image.metadata().catch(() => {
    throw invalidCandidate();
  });
  if (!["png", "jpeg", "webp"].includes(format)) throw invalidCandidate();
  return { info, bytes, image, format };
}
/** The images of a kept stack, whole and unchanged, back to front. */
export async function stackLayers(root: string, target: Target, id: string) {
  const { info } = await readCandidate(root, target, id);
  const folder = join("candidates", digest(JSON.stringify([target.pack, target.row])), id);
  return Promise.all(
    (info.stack ?? []).map(async (layer, at) => {
      const path = await resolveInside({ dir: root }, join(folder, `layer-${at}`));
      const bytes = await readFile(path);
      if (sha256(bytes) !== layer.sha256) throw invalidCandidate();
      return { ...layer, bytes };
    }),
  );
}

export async function candidateImage(root: string, target: Target, id: string, small = false) {
  const { info, image, format, bytes } = await readCandidate(root, target, id);
  const output =
    small && image
      ? await image
          .autoOrient()
          .resize(240, 144, { fit: "inside", withoutEnlargement: true })
          .webp()
          .toBuffer()
      : bytes;
  return new Response(new Uint8Array(output), {
    headers: {
      "Content-Type": info.sound
        ? SOUND_MIME[info.sound]
        : small
          ? "image/webp"
          : `image/${format}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
