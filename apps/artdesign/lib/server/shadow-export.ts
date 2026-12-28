// The three TV backdrops of a painting (#1138, DEC-997): Watching as it is, and Hungry and Furious
// laid over it. Each export starts from the painting and the saved shapes, and replaces the one before
// it in a staging folder on this computer. Nothing here writes to a pack. Server-only.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { CameraMove } from "@dark-tower/pack-core";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { errorText, GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import {
  compositeShadow,
  isBackdropShape,
  isStale,
  MOOD_NAMES,
  MOODS,
  type Mood,
  maskSvg,
  type Shadow,
  VIEWS,
  type View,
} from "../shadow.ts";
import { sha256 } from "./candidates.ts";
import type { Config } from "./config.ts";
import { readMedia } from "./media-file.ts";
import { openWorkspace } from "./packs.ts";
import { digest } from "./pair.ts";
import { revision } from "./review.ts";
import { openShadows } from "./shadows.ts";

/** How one exported picture is framed. All three of a set are framed alike. */
export type Frame = { width: number; height: number; camera: CameraMove | null };
export type Exported = {
  pack: string;
  row: string;
  /** The revision of the painting all three were made from. */
  painting: string;
  shadows: Record<Mood, Shadow>;
  views: Record<View, Frame & { sha256: string }>;
};
export type ExportState = Exported & {
  /** False once the painting, a shape or the camera move has changed since. */
  current: boolean;
};

const folder = (root: string, pack: string, row: string) =>
  join(root, "shadow-exports", digest(JSON.stringify([pack, row])));

const sharp = () => getSharp(undefined, undefined);
const LIMIT = { limitInputPixels: 32_000_000 };

/** The painting's pixels, turned the way the editor shows it, so the shapes land where drawn. */
export async function paintingPixels(data: Buffer) {
  const { data: pixels, info } = await sharp()(data, LIMIT)
    .autoOrient()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { pixels, width: info.width, height: info.height };
}

/** How much of each pixel the shadow covers, from 0 to 255. */
export async function shadowMask(shadow: Shadow, width: number, height: number): Promise<Buffer> {
  const { svg, margin } = maskSvg(shadow, width, height);
  // Larger than the painting by its margin, so it has its own limit.
  const { data, info } = await sharp()(Buffer.from(svg), { limitInputPixels: 128_000_000 })
    .extract({ left: margin, top: margin, width, height })
    .ensureAlpha()
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== width || info.height !== height) {
    throw new GfError("GF_MEDIA_LOAD", "The shadow was not drawn at the painting's size.");
  }
  return data;
}

const png = (pixels: Uint8Array, width: number, height: number): Promise<Buffer> =>
  sharp()(Buffer.from(pixels), { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();

/** The painting, its saved shapes and its camera move, as they are now. */
async function source(config: Config, packId: string, rowKey: string) {
  const found = await openShadows(config, packId, rowKey);
  const ws = await openWorkspace(config, packId);
  const row = ws.rows.find((item) => item.key === rowKey);
  if (!row) throw new GfError("GF_ROW_UNKNOWN", "This piece is no longer in the pack.");
  const camera = isObject(row.value)
    ? ((row.value.camera as CameraMove | undefined) ?? null)
    : null;
  return { ...found, camera };
}

/** Make all three backdrops and put them in place of the last export. Callers serialize this. */
export async function exportShadows(
  root: string,
  config: Config,
  packId: string,
  rowKey: string,
): Promise<ExportState> {
  const found = await source(config, packId, rowKey);
  const shadows = {} as Record<Mood, Shadow>;
  for (const mood of MOODS) {
    const shadow = found.shadows[mood];
    if (!shadow) {
      throw new GfError("GF_BAD_REQUEST", `Save the ${MOOD_NAMES[mood]} shadow first.`);
    }
    if (isStale(shadow, found.painting)) {
      throw new GfError(
        "GF_SHADOW_STALE",
        `The painting changed since the ${MOOD_NAMES[mood]} shadow was drawn. Look at it and save it again first.`,
      );
    }
    shadows[mood] = shadow;
  }
  const data = await readMedia(config, found.pack, found.file);
  if (revision(found.file, data) !== found.painting) {
    throw new GfError("GF_SHADOW_STALE", "The painting changed while exporting. Export again.");
  }
  const { pixels, width, height } = await paintingPixels(data);
  if (!isBackdropShape(width, height)) {
    throw new GfError(
      "GF_NOT_EDITABLE",
      `A TV backdrop is 16:9, and this painting is ${width} × ${height}. Nothing was cropped or stretched.`,
    );
  }
  const made = { watching: await png(pixels, width, height) } as Record<View, Buffer>;
  for (const mood of MOODS) {
    const mask = await shadowMask(shadows[mood], width, height);
    made[mood] = await png(compositeShadow(pixels, mask, shadows[mood].opacity), width, height);
  }
  const views = {} as Exported["views"];
  for (const view of VIEWS) {
    views[view] = { width, height, camera: found.camera, sha256: sha256(made[view]) };
  }
  const set: Exported = { pack: packId, row: rowKey, painting: found.painting, shadows, views };

  const dir = folder(root, packId, rowKey);
  const next = `${dir}.${randomUUID()}`;
  try {
    await mkdir(next, { recursive: true, mode: 0o700 });
    for (const view of VIEWS) await writeFile(join(next, `${view}.png`), made[view]);
    await writeFile(join(next, "set.json"), JSON.stringify(set));
    await rm(dir, { recursive: true, force: true });
    await rename(next, dir);
  } finally {
    await rm(next, { recursive: true, force: true });
  }
  return { ...set, current: true };
}

async function readSet(root: string, packId: string, rowKey: string): Promise<Exported | null> {
  let text: string;
  try {
    text = await readFile(join(folder(root, packId, rowKey), "set.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const set = JSON.parse(text) as Exported;
    if (set.pack === packId && set.row === rowKey && VIEWS.every((view) => set.views?.[view])) {
      return set;
    }
  } catch (error) {
    console.error(`[GF_MEDIA_READ] shadow export record: ${errorText(error)}`);
  }
  throw new GfError("GF_MEDIA_READ", "The last export cannot be read. Export again.");
}

/** The last export of a painting, or null when there is none. */
export async function lastExport(
  root: string,
  config: Config,
  packId: string,
  rowKey: string,
): Promise<ExportState | null> {
  const set = await readSet(root, packId, rowKey);
  if (!set) return null;
  const now = await source(config, packId, rowKey);
  const current =
    now.painting === set.painting &&
    isDeepStrictEqual(now.shadows, set.shadows) &&
    isDeepStrictEqual(now.camera, set.views.watching.camera);
  return { ...set, current };
}

/** One exported picture, only if it is the one the record names. */
export async function exportedImage(
  root: string,
  packId: string,
  rowKey: string,
  view: View,
  /** The picture the caller was shown, so a newer export is not handed over in its place. */
  expected?: string | null,
): Promise<Buffer> {
  const set = await readSet(root, packId, rowKey);
  if (!set) throw new GfError("GF_MEDIA_MISSING", "Nothing has been exported yet.");
  let data: Buffer;
  try {
    data = await readFile(join(folder(root, packId, rowKey), `${view}.png`));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new GfError("GF_MEDIA_MISSING", "The exported picture is gone. Export again.");
  }
  if (
    sha256(data) !== set.views[view].sha256 ||
    (expected && expected !== set.views[view].sha256)
  ) {
    throw new GfError("GF_MEDIA_READ", "The exported picture changed. Export again.");
  }
  return data;
}
