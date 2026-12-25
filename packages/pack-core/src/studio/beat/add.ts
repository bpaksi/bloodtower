// Put a file in a pack as a draft take of one piece, and on a beat's timeline (#1315). The edit is
// held to the compiler's own rules before anything is saved, and a refused one leaves no file behind.
import { constants } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, rmdir } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { type AtomicKind, atomicKindSchema } from "../../assets.ts";
import { checkSources } from "../../compiler/compile.ts";
import { type ImageSize, imageSize } from "../../compiler/image-size.ts";
import type { CompileIssue } from "../../compiler/issues.ts";
import { MEDIA_EXTENSIONS } from "../../compiler/media.ts";
import { assetIdSchema } from "../../ids.ts";
import { sourcePackSchema } from "../../source.ts";
import {
  checkTalks,
  dropFileData,
  dropStack,
  type Ground,
  rejectMasksOf,
  setAside,
} from "../../stack.ts";
import { clipsOn, type Timeline } from "../../timeline.ts";
import { targetFor } from "../job.ts";
import { lineTimingFile, readLineJson } from "../line.ts";
import {
  errorText,
  isMediaKind,
  markDraft,
  rawAtomic,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
  saveStudioPack,
} from "../pack.ts";
import { isFile, refuseFinal } from "../single.ts";
import { soundMs } from "./duration.ts";
import { findBeat } from "./report.ts";

type Json = Record<string, unknown>;

/** One image of a stack to add, back to front. */
export interface AddLayer {
  file: string;
  name: string;
  travel?: number | undefined;
  drift?: number | undefined;
  ground?: Ground | undefined;
  foot?: number | undefined;
}

export interface AddPlace {
  /** A binding's id, or a timeline's. */
  beat: string;
  /** Where it starts. Left out, the clip that plays this piece already takes the new length. */
  atMs?: number | undefined;
  /** In place of the measured length. */
  forMs?: number | undefined;
  row?: number | undefined;
  /** The caption of a voice line. `<id>.caption` when there is one. */
  caption?: string | undefined;
}

export interface AddRequest {
  id: string;
  /** Absolute path of the file. Left out when only a stack is added to a painting that is there. */
  file?: string | undefined;
  layers?: readonly AddLayer[] | undefined;
  /** Needed for an asset the pack does not have yet. */
  kind?: AtomicKind | undefined;
  /** Makes this image a mask of that painting. */
  maskOf?: string | undefined;
  final?: boolean | undefined;
  place?: AddPlace | undefined;
}

export interface AddResult {
  id: string;
  kind: AtomicKind;
  /** Every file it wrote, relative to the pack folder. */
  files: string[];
  /** A picture's size, or a sound's length. */
  size?: ImageSize | undefined;
  durationMs?: number | undefined;
  /** The earlier files, now in `rejects`. */
  rejected: string[];
  /** The painting's masks that were sent to `rejects` with it. */
  masks: string[];
  clip?:
    | { timeline: string; id: string; track: string; startMs: number; durationMs: number }
    | undefined;
}

const bad = (message: string) => new StudioError(STUDIO_CODE.badAdd, message);
const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const TRACK_OF: Partial<
  Record<AtomicKind, "picture" | "dialogue" | "ambience" | "music" | "effects">
> = {
  image: "picture",
  portrait: "picture",
  voice: "dialogue",
  ambient: "ambience",
  music: "music",
  sfx: "effects",
};

/** What a file is, read from the file itself. */
async function measure(
  file: string,
  kind: AtomicKind,
): Promise<{ size?: ImageSize; durationMs?: number }> {
  const allowed = MEDIA_EXTENSIONS[kind] ?? [];
  if (!allowed.includes(extname(file).toLowerCase())) {
    throw bad(`${basename(file)} is not a file for a ${kind}, which is ${allowed.join(", ")}.`);
  }
  let bytes: Uint8Array;
  try {
    bytes = await readFile(file);
  } catch (error) {
    throw bad(`cannot read ${file}: ${errorText(error)}`);
  }
  if (allowed.includes(".png")) {
    const size = imageSize(bytes);
    if (size === undefined) throw bad(`${basename(file)} is not a readable PNG, JPEG or WebP.`);
    return { size };
  }
  const durationMs = soundMs(bytes);
  if (durationMs === undefined) throw bad(`cannot read how long ${basename(file)} plays.`);
  return { durationMs };
}

/** This pack's entry for the id, a new one, or a refusal for one that is its base's. */
function entryFor(pack: StudioPack, request: AddRequest): { entry: Json; kind: AtomicKind } {
  const { id } = request;
  if (!assetIdSchema.safeParse(id).success) throw bad(`${id} is not an asset id.`);
  if (id.startsWith("glow.")) {
    throw bad(`${id} is a glow mask; add it from the picture it masks, in ArtDesign.`);
  }
  const owner = Object.hasOwn(pack.merged.assets, id) ? pack.merged.assetOwner[id] : undefined;
  if (owner !== undefined && owner !== pack.source.id) {
    throw bad(
      `${id} belongs to the base pack ${owner}, and a story never writes to its base. Add it under an id of ${pack.source.id}.`,
    );
  }
  if (owner !== undefined) {
    const entry = rawAtomic(pack, id);
    const kind = atomicKindSchema.parse(entry.kind);
    if (request.kind !== undefined && request.kind !== kind) {
      throw bad(`${id} is a ${kind}, not a ${request.kind}.`);
    }
    return { entry, kind };
  }
  const { kind } = request;
  if (kind === undefined) throw bad(`${id} is new, so say what it is with --kind.`);
  if (!isMediaKind(kind)) throw bad(`a ${kind} has no file to add.`);
  const entry: Json = { type: "atomic", kind };
  pack.raw.assets = { ...(isJson(pack.raw.assets) ? pack.raw.assets : {}), [id]: entry };
  return { entry, kind };
}

/** Names for a take that no file in its folder uses, with or without a stack's `~1`. */
async function freeName(pack: StudioPack, id: string, kind: AtomicKind, first: number) {
  const dir = dirname(targetFor(id, kind, 0));
  let names: string[];
  try {
    names = await readdir(join(pack.dir, dir));
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") throw error;
    names = [];
  }
  for (let take = first; ; take++) {
    const target = targetFor(id, kind, take);
    const stem = basename(target);
    const used = names.some((name) => {
      const rest = name.startsWith(stem) ? name.slice(stem.length) : undefined;
      return rest !== undefined && /^(?:~\d+)?(?:\.line)?\.[a-z0-9]+$/i.test(rest);
    });
    if (!used) return target;
  }
}

/** The clip a piece gets, or the one it has, on a timeline this pack owns. */
function place(
  pack: StudioPack,
  request: AddRequest,
  kind: AtomicKind,
  measured: number | undefined,
): AddResult["clip"] {
  const want = request.place;
  if (want === undefined) return undefined;
  const track = TRACK_OF[kind];
  if (track === undefined) throw bad(`a ${kind} has no place of its own on a timeline.`);
  const timelines = findBeat(pack, want.beat).refs.filter(
    (ref) => pack.merged.assets[ref]?.type === "timeline",
  );
  const [ref, ...more] = timelines;
  if (ref === undefined) {
    throw bad(`${want.beat} is not a timeline yet. Its first edit in ArtDesign makes it one.`);
  }
  if (more.length > 0) {
    throw bad(`${want.beat} draws one of ${timelines.join(", ")}. Name the one you mean.`);
  }
  const own = isJson(pack.raw.assets) ? pack.raw.assets[ref] : undefined;
  const overrides = isJson(pack.raw.overrides) ? pack.raw.overrides.assets : undefined;
  const change = isJson(overrides) ? overrides[ref] : undefined;
  const raw = own ?? (isJson(change) && change.op === "replace" ? change.value : undefined);
  if (!isJson(raw) || !Array.isArray(raw.clips)) {
    throw bad(`${ref} belongs to the base pack, and a story never writes to its base.`);
  }
  const timeline = pack.merged.assets[ref] as Timeline;
  const clips = raw.clips as Json[];

  const { atMs } = want;
  if (atMs === undefined) {
    if (want.row !== undefined || want.caption !== undefined) {
      throw bad("a row and a caption are for a new clip, so say when it starts with --at.");
    }
    const old = clips.find(
      (clip) => clip.track === track && (clip.ref === request.id || clip.voice === request.id),
    );
    if (old === undefined) {
      throw bad(`${ref} does not play ${request.id} yet, so say when with --at.`);
    }
    // A picture and a bed fill the time they were given. A line and an effect play once.
    const length = want.forMs ?? (kind === "voice" || kind === "sfx" ? measured : undefined);
    if (length !== undefined) old.durationMs = length;
    return {
      timeline: ref,
      id: String(old.id),
      track,
      startMs: Number(old.startMs),
      durationMs: Number(old.durationMs),
    };
  }
  const left = timeline.durationMs - atMs;
  if (left <= 0) throw bad(`${ref} is ${timeline.durationMs / 1000} s long, and ends before that.`);
  const next = clipsOn(timeline, "picture").find((clip) => clip.startMs > atMs)?.startMs;
  const durationMs =
    want.forMs ??
    (track === "picture"
      ? (next ?? timeline.durationMs) - atMs
      : // A bed repeats or stops with its clip, so it fills at most the rest of the beat.
        track === "ambience" || track === "music"
        ? Math.min(measured ?? left, left)
        : (measured ?? left));
  const stem = request.id.replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "") || "clip";
  const used = new Set(clips.map((clip) => clip.id));
  let id = stem;
  for (let n = 2; used.has(id); n++) id = `${stem}-${n}`;
  const caption =
    want.caption ??
    (Object.hasOwn(pack.merged.assets, `${request.id}.caption`)
      ? `${request.id}.caption`
      : undefined);
  clips.push({
    id,
    track,
    ...(want.row ? { row: want.row } : {}),
    ...(track === "dialogue"
      ? { voice: request.id, ...(caption === undefined ? {} : { caption }) }
      : { ref: request.id }),
    startMs: atMs,
    durationMs,
  });
  return { timeline: ref, id, track, startMs: atMs, durationMs };
}

/** What the compiler would refuse in this pack, as it is in memory. */
export async function compilerErrors(pack: StudioPack, raw: Json): Promise<CompileIssue[]> {
  const parsed = sourcePackSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new StudioError(
      STUDIO_CODE.refused,
      `the pack would not be valid: ${first?.path.map(String).join(".")}: ${first?.message}`,
    );
  }
  const { issues } = await checkSources(parsed.data, pack.base, pack.dirs, "dev");
  return issues.filter((item) => item.severity === "error");
}

/** Copy a file into the pack as a draft take of one piece, and place it when asked. */
export async function addPiece(opened: StudioPack, request: AddRequest): Promise<AddResult> {
  // The caller's pack stays as it is on disk until the save.
  const pack: StudioPack = { ...opened, raw: structuredClone(opened.raw) };
  const { id, file, layers } = request;
  if (file === undefined && layers === undefined) throw bad("give a --file, or a stack's --layer.");
  const { entry, kind } = entryFor(pack, request);
  if (layers !== undefined && kind !== "image")
    throw bad(`only an image is a stack, not a ${kind}.`);
  if (file === undefined && typeof entry.file !== "string") {
    throw bad(
      `${id} has no painting yet. A stack also needs the whole picture: add it with --file.`,
    );
  }
  refuseFinal(id, entry, request.final);
  const measured = file === undefined ? {} : await measure(file, kind);
  for (const layer of layers ?? []) await measure(layer.file, kind);

  const rejects = Array.isArray(entry.rejects) ? entry.rejects.length : 0;
  const target = await freeName(pack, id, kind, rejects);
  const copied: string[] = [];
  const madeFolders: string[] = [];
  const copy = async (from: string, to: string): Promise<string> => {
    const folder = dirname(join(pack.dir, to));
    // The topmost folder it had to make, if any.
    const top = await mkdir(folder, { recursive: true });
    for (let made = folder; top !== undefined; made = dirname(made)) {
      madeFolders.push(made);
      if (made === top) break;
    }
    // Never over a file that is there, even one that came since the name was chosen.
    await copyFile(from, join(pack.dir, to), constants.COPYFILE_EXCL);
    copied.push(to);
    return to;
  };
  try {
    const before = new Set((Array.isArray(entry.rejects) ? entry.rejects : []) as string[]);
    let masks: string[] = [];
    // One by one, so a failure leaves no copy still running when the rest are removed.
    const stackFiles: string[] = [];
    for (const [index, layer] of (layers ?? []).entries()) {
      const ext = extname(layer.file).toLowerCase();
      stackFiles.push(await copy(layer.file, `${target}~${index + 1}${ext}`));
    }
    if (file !== undefined) {
      const placed = await copy(file, `${target}${extname(file).toLowerCase()}`);
      if (kind === "voice") {
        const timing = lineTimingFile(file);
        // Checked before it is copied: a bad one is refused with its own code.
        if ((await isFile(timing)) && (await readLineJson(timing)) !== undefined) {
          await copy(timing, lineTimingFile(placed));
        }
      }
      if (typeof entry.file === "string") setAside(entry, [entry.file]);
      entry.file = placed;
      masks = rejectMasksOf(pack.raw, id);
    }
    // Another take, or another stack: the old images were cut for the old one.
    if (file !== undefined) dropFileData(entry);
    else dropStack(entry);
    if (layers !== undefined) {
      checkTalks(entry);
      entry.stack = layers.map(({ file: _file, name, ...how }, index) => ({
        name,
        file: stackFiles[index],
        ...Object.fromEntries(Object.entries(how).filter(([, value]) => value !== undefined)),
      }));
    }
    if (request.maskOf !== undefined) entry.mask_of = request.maskOf;
    markDraft(entry);

    // The timeline may name a piece the merged view does not have yet, so it is placed on the raw one.
    const clip = place(pack, request, kind, measured.durationMs);
    const key = (item: CompileIssue) => `${item.rule} ${item.path} ${item.message}`;
    const old = new Set((await compilerErrors(opened, opened.raw)).map(key));
    const fresh = (await compilerErrors(pack, pack.raw)).filter((item) => !old.has(key(item)));
    if (fresh.length > 0) {
      throw new StudioError(
        STUDIO_CODE.refused,
        `the compiler would refuse this, so nothing was saved:\n  ${fresh.map((item) => item.message).join("\n  ")}`,
      );
    }
    await saveStudioPack(pack);
    const now = (Array.isArray(entry.rejects) ? entry.rejects : []) as string[];
    return {
      id,
      kind,
      files: [...copied].sort(),
      ...measured,
      rejected: now.filter((name) => !before.has(name)),
      masks,
      ...(clip === undefined ? {} : { clip }),
    };
  } catch (error) {
    await Promise.all(copied.map((name) => rm(join(pack.dir, name), { force: true })));
    for (const folder of madeFolders) {
      // Only ever an empty one: somebody else may have put a file there meanwhile.
      if ((await readdir(folder)).length === 0) await rmdir(folder);
    }
    if (error instanceof StudioError) throw error;
    throw bad(`cannot add ${id}: ${errorText(error)}`);
  }
}
