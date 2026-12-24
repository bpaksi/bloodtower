// A picture's glow mask (#1029, DEC-401, DEC-844): `masters/glow.<entry>.png`, a PNG of the
// picture's own size, listed in `pack.json` as its own image asset `glow.<entry>`. The author makes
// the mask: nothing here paints one. A new mask is always a draft (DEC-384), and the old one is kept
// aside.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { imageSize } from "../compiler/image-size.ts";
import {
  atomicOf,
  errorText,
  markDraft,
  ownsAsset,
  rawAtomic,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
  saveStudioPack,
} from "./pack.ts";
import { isFile, refuseFinal, reopen } from "./single.ts";

export interface Glow {
  /** The mask's asset id. */
  id: string;
  /** The mask's file, relative to the folder of the pack that owns the picture. */
  file: string;
  exists: boolean;
  status?: "draft" | "final" | undefined;
}

/** `painting.hall` and `hall` both have the mask `glow.hall`. */
export const glowId = (painting: string): string => `glow.${painting.replace(/^painting\./, "")}`;
const glowFile = (painting: string): string => `masters/${glowId(painting)}.png`;

function picture(pack: StudioPack, id: string) {
  const asset = atomicOf(pack, id);
  if ((asset?.kind !== "image" && asset?.kind !== "portrait") || id.startsWith("glow.")) {
    throw new StudioError(STUDIO_CODE.unknownId, `${id} is not a picture that takes a glow mask.`);
  }
  return asset;
}

const folderOf = (pack: StudioPack, id: string): string =>
  pack.dirs[pack.merged.assetOwner[id] ?? pack.merged.id] ?? pack.dir;

/** The mask of a picture the open pack can see. */
export async function glowOf(pack: StudioPack, painting: string): Promise<Glow> {
  picture(pack, painting);
  const file = glowFile(painting);
  const mask = atomicOf(pack, glowId(painting));
  return {
    id: glowId(painting),
    file,
    exists: await isFile(join(folderOf(pack, painting), file)),
    ...(mask === undefined ? {} : { status: mask.status ?? "final" }),
  };
}

/** Throws PS-GLOW-1 unless `bytes` is a PNG of the picture's own size. */
async function checkMask(pack: StudioPack, painting: string, bytes: Uint8Array): Promise<void> {
  const bad = (message: string) => new StudioError(STUDIO_CODE.badGlow, message);
  const file = picture(pack, painting).file;
  if (file === undefined) throw bad(`${painting} has no file yet; make its picture first.`);
  let source: Uint8Array;
  try {
    source = await readFile(join(folderOf(pack, painting), file));
  } catch (error) {
    throw bad(`cannot read ${file}: ${errorText(error)}`);
  }
  const want = imageSize(source);
  const got = bytes[0] === 0x89 && bytes[1] === 0x50 ? imageSize(bytes) : undefined;
  if (got === undefined) throw bad("a glow mask is a PNG.");
  if (want === undefined) throw bad(`cannot read the size of ${file}.`);
  if (got.width !== want.width || got.height !== want.height) {
    throw bad(
      `the mask is ${got.width}×${got.height}; ${painting} is ${want.width}×${want.height}.`,
    );
  }
}

/** The picture and its mask must both be this pack's to write. */
function ownPainting(pack: StudioPack, painting: string): void {
  picture(pack, painting);
  rawAtomic(pack, painting);
  const id = glowId(painting);
  if (atomicOf(pack, id) !== undefined && !ownsAsset(pack, id)) {
    throw new StudioError(STUDIO_CODE.unknownId, `${id} is not an asset of ${pack.source.id}.`);
  }
}

const maskEntry = (pack: StudioPack, painting: string) =>
  atomicOf(pack, glowId(painting)) === undefined ? undefined : rawAtomic(pack, glowId(painting));

/** Move the mask on disk out of the way; returns where it went, when there was one. */
async function keepAside(pack: StudioPack, painting: string): Promise<string | undefined> {
  const file = glowFile(painting);
  if (!(await isFile(join(pack.dir, file)))) return undefined;
  for (let take = 1; ; take++) {
    const aside = `masters/${glowId(painting)}.${take}.png`;
    if (await isFile(join(pack.dir, aside))) continue;
    await rename(join(pack.dir, file), join(pack.dir, aside));
    return aside;
  }
}

/** List the mask in `pack.json` as a draft image asset. */
async function record(
  pack: StudioPack,
  painting: string,
  aside: string | undefined,
): Promise<void> {
  const fresh = await reopen(pack);
  let entry = maskEntry(fresh, painting);
  if (entry === undefined) {
    entry = { type: "atomic", kind: "image" };
    fresh.raw.assets = { ...(fresh.raw.assets as object), [glowId(painting)]: entry };
  }
  // Both the file the mask was listed under, when that was another one, and the one moved aside.
  const other = entry.file === glowFile(painting) ? undefined : entry.file;
  const dropped = [other, aside].filter((file) => typeof file === "string");
  if (dropped.length > 0) {
    const rejects = Array.isArray(entry.rejects) ? (entry.rejects as unknown[]) : [];
    entry.rejects = [...rejects.filter((old) => !dropped.includes(old as string)), ...dropped];
  }
  entry.file = glowFile(painting);
  markDraft(entry);
  await saveStudioPack(fresh);
}

/** Put the author's own mask in place. */
export async function attachGlow(
  pack: StudioPack,
  painting: string,
  bytes: Uint8Array,
  options: { final?: boolean | undefined } = {},
): Promise<Glow> {
  ownPainting(pack, painting);
  refuseFinal(glowId(painting), maskEntry(pack, painting) ?? {}, options.final);
  await checkMask(pack, painting, bytes);
  const target = join(pack.dir, glowFile(painting));
  await mkdir(dirname(target), { recursive: true });
  const aside = await keepAside(pack, painting);
  await writeFile(target, bytes);
  await record(pack, painting, aside);
  return glowOf(await reopen(pack), painting);
}

/** Use the mask the author has already put at `masters/glow.<entry>.png`. */
export async function adoptGlow(
  pack: StudioPack,
  painting: string,
  options: { final?: boolean | undefined } = {},
): Promise<Glow> {
  ownPainting(pack, painting);
  const file = glowFile(painting);
  const target = join(pack.dir, file);
  const entry = maskEntry(pack, painting);
  if (!(await isFile(target))) {
    throw new StudioError(
      "AS-GLOW-2",
      `there is no glow mask yet: put a PNG at ${file}, or add one from this page.`,
    );
  }
  await checkMask(pack, painting, await readFile(target));
  // The mask is already listed: nothing new was made, so an approval stands. Pointing a final
  // mask at another file is replacing it.
  if (entry?.file !== file) {
    refuseFinal(glowId(painting), entry ?? {}, options.final);
    await record(pack, painting, undefined);
  }
  return glowOf(await reopen(pack), painting);
}
