import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkTalks, dropFileData, dropStack, setAside } from "@dark-tower/pack-core";
import { AUDIO_KINDS } from "../drop.ts";
import { storedValueFor } from "../edit-target.ts";
import { errorText, GfError } from "../errors.ts";
import type { Row } from "../rows.ts";
import { assetOf, editableRow } from "./authoring.ts";
import {
  type Candidate,
  invalidCandidate,
  needsTimes,
  openPicture,
  readCandidate,
  sha256,
  stackLayers,
} from "./candidates.ts";
import type { Config } from "./config.ts";
import { rawOf, setIn, writePack } from "./edit.ts";
import { readMedia } from "./media-file.ts";
import { openWorkspace, resolveInside, type Workspace } from "./packs.ts";

type Target = { pack: string; row: string };
type Entry = Record<string, unknown>;

/** The piece as the author sees it, or a refusal when it is not theirs to change or has changed. */
async function opened(config: Config, target: Target, expected: unknown, final: boolean) {
  const ws = await openWorkspace(config, target.pack);
  const row = editableRow(ws, target.row);
  if (row.suppressed || !row.editPath)
    throw new GfError("GF_NOT_EDITABLE", "Select an editable piece of the open pack.");
  const asset = assetOf(row, "atomic") as Entry;
  if (
    !["image", "portrait", "mouth_set", ...AUDIO_KINDS].includes(String(asset.kind)) ||
    !isDeepStrictEqual(row.value, expected)
  )
    throw new GfError(
      "GF_NOT_EDITABLE",
      "This piece has changed. Reload the story and choose again.",
    );
  if ((asset.status === "final" || (asset.file && asset.status !== "draft")) && !final)
    throw new GfError("GF_NOT_EDITABLE", "Confirm replacing the final file with a draft.");
  return { ws, row, asset };
}

/** Put the changed entry in the pack in one write, unless the pack changed in the meantime. */
async function store(
  config: Config,
  { ws, row }: { ws: Workspace; row: Row },
  target: Target,
  next: Entry,
  touched: readonly string[],
) {
  const raw = rawOf(ws);
  if (!row.editPath) throw new GfError("GF_NOT_EDITABLE", "This piece cannot be changed here.");
  setIn(raw, row.editPath, storedValueFor(row, next, touched));
  const latest = await openWorkspace(config, target.pack);
  if (
    !isDeepStrictEqual(latest.active.raw, ws.active.raw) ||
    !isDeepStrictEqual(editableRow(latest, target.row).value, row.value)
  )
    throw new GfError("GF_NOT_EDITABLE", "Story changed while saving. Reload and choose again.");
  await writePack(ws, raw);
}

/** What a recording says of itself, for the pack. One person says all of it, whether timed or not. */
const partsOf = ({ parts }: Candidate) =>
  parts?.map(({ who, words, spoken, startMs, endMs }) => ({
    who,
    words,
    ...(spoken === undefined ? {} : { spoken }),
    ...(startMs === undefined || endMs === undefined ? {} : { startMs, endMs }),
  }));

/** A stack belongs to one painting. On another its images would show the wrong picture. */
async function samePainting(config: Config, row: Row, info: Candidate): Promise<void> {
  if (!row.media) return;
  const now = sha256(await readMedia(config, row.media.pack, row.media.file));
  if (info.made?.painting !== now)
    throw new GfError(
      "GF_NOT_EDITABLE",
      "The painting changed after this stack was cut from it. Make a new stack from the painting that is there now.",
    );
}

/** A mask belongs to one painting too, and is exactly as large (EF-6). */
async function maskFits(
  root: string,
  config: Config,
  ws: Workspace,
  painting: string,
  info: Candidate,
): Promise<void> {
  const media = ws.rows.find((row) => row.key === `assets:${painting}`)?.media;
  if (!media) return;
  const bytes = await readMedia(config, media.pack, media.file);
  // One from the piece's own page says nothing of a painting, so only its size can be checked.
  if (info.made?.painting !== undefined && info.made.painting !== sha256(bytes))
    throw new GfError(
      "GF_NOT_EDITABLE",
      "The painting changed after this mask was drawn on it. Make a new mask for the painting that is there now.",
    );
  const { width, height } = await openPicture(root, bytes);
  if (info.width !== width || info.height !== height)
    throw new GfError(
      "GF_NOT_EDITABLE",
      `This mask is ${info.width} × ${info.height}, and its painting is ${width} × ${height}. They have to be the same size.`,
    );
}

// Caller serializes the entire operation, including the compile-on-save.
export async function adopt(
  root: string,
  config: Config,
  target: Target,
  id: string,
  expected: unknown,
  final: boolean,
) {
  const open = await opened(config, target, expected, final);
  const { ws, row, asset } = open;
  const { info, bytes, image, format } = await readCandidate(root, target, id);
  if (
    (info.sound !== undefined) !==
    (AUDIO_KINDS as readonly string[]).includes(String(asset.kind))
  )
    throw new GfError(
      "GF_NOT_EDITABLE",
      "A recording cannot stand in for a picture, nor a picture for one.",
    );
  if ((asset.kind === "mouth_set") !== (info.frames !== undefined))
    throw new GfError("GF_NOT_EDITABLE", "Only mouth pictures can be a mouth, and nothing else.");
  if (needsTimes(info))
    throw new GfError("GF_NOT_EDITABLE", "Say where each part of this line ends first.");
  if (typeof asset.mask_of === "string") {
    if (info.stack) throw new GfError("GF_NOT_EDITABLE", "A mask is one flat picture.");
    await maskFits(root, config, ws, asset.mask_of, info);
  }
  const files = info.stack ? await stackLayers(root, target, id) : [];
  if (info.stack) {
    if (asset.kind !== "image")
      throw new GfError("GF_NOT_EDITABLE", "Only a picture can be a stack.");
    await samePainting(config, row, info);
  }
  const name = `${id}.${format}`;
  const layerName = (at: number, type: string) => `layer-${at + 1}-${id}.${type}`;
  const inUse = [asset.file, ...(Array.isArray(asset.stack) ? asset.stack : [])].map((item) =>
    basename(String((item as { file?: unknown } | null)?.file ?? item ?? "")),
  );
  if (inUse.includes(info.stack ? layerName(0, info.stack[0]?.type ?? "") : name))
    throw new GfError("GF_NOT_EDITABLE", "This candidate is already in use.");
  if (image)
    await image
      .raw()
      .toBuffer()
      .catch(() => {
        throw invalidCandidate();
      });
  // Write a fresh take first. Only the atomic pack.json rename makes it active.
  await mkdir(join(ws.active.dir, "media"), { recursive: true });
  const parent = await resolveInside(ws.active, "media");
  const dir = await mkdtemp(join(parent, "take-"));
  try {
    const path = (file: string) => `media/${basename(dir)}/${file}`;
    const next: Entry = { ...asset, status: "draft" };
    if (info.stack) {
      dropStack(next);
      // The painting stays and its images are new, so nobody has said which one a mouth is on.
      checkTalks(next);
      for (const [at, layer] of files.entries())
        await writeFile(join(dir, layerName(at, layer.type)), layer.bytes, { flag: "wx" });
      next.stack = info.stack.map(({ name: called, travel, drift, ground, foot, type }, at) => ({
        name: called,
        file: path(layerName(at, type)),
        // The pack works out the travel of the ground and of what stands on it (ST-8).
        ...(ground || foot !== undefined ? {} : { travel }),
        ...(drift === undefined ? {} : { drift }),
        ...(ground ? { ground } : {}),
        ...(foot === undefined ? {} : { foot }),
      }));
    }
    // A stack is laid over the painting it was cut from, and that one stays.
    if (!info.stack || typeof asset.file !== "string") {
      if (!info.stack) dropFileData(next);
      await writeFile(join(dir, name), bytes, { flag: "wx" });
      next.file = path(name);
      if (typeof asset.file === "string") setAside(next, [asset.file]);
    }
    const parts = partsOf(info);
    // Another recording of nobody knows what has not the old one's parts.
    if (info.sound) delete next.parts;
    if (parts) next.parts = parts;
    if (info.frames !== undefined) next.frames = info.frames;
    await writeFile(
      join(dir, "source.json"),
      `${JSON.stringify({ candidate: info, previous: asset }, null, 2)}\n`,
      { flag: "wx" },
    );
    delete next.redo;
    await store(config, open, target, next, [
      "file",
      "status",
      "rejects",
      "stack",
      "parts",
      "mouth_map",
      "talks",
      "frames",
    ]);
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch((e) =>
      console.error("[GF_PACK_WRITE]", errorText(e)),
    );
    throw error;
  }
}

/** Take a picture's stack off, so its painting shows as one flat image again. Nothing is deleted. */
export async function flatten(config: Config, target: Target, expected: unknown, final: boolean) {
  const open = await opened(config, target, expected, final);
  if (open.asset.stack === undefined)
    throw new GfError("GF_NOT_EDITABLE", "This picture is one flat image already.");
  const next: Entry = { ...open.asset, status: "draft" };
  dropStack(next);
  delete next.redo;
  await store(config, open, target, next, ["status", "rejects", "stack", "talks"]);
}
