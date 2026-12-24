import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicKindSchema, type SourceAsset } from "../assets.ts";
import { SOURCE_FILE } from "../compiler/compile.ts";
import { writeAtomic } from "../compiler/media.ts";
import { type MergedPack, mergePacks } from "../compiler/merge.ts";
import {
  PACK_V3_FORMAT,
  type SourceBasePack,
  type SourcePack,
  sourcePackSchema,
} from "../source.ts";

/** A studio failure with a code the person can look up. Never thrown for a gap: gaps are needs. */
export class StudioError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "StudioError";
    this.code = code;
  }
}

/** The codes the studio raises. */
export const STUDIO_CODE = {
  /** The folder has no readable `pack.json`. */
  noPack: "PS-PACK-1",
  /** `pack.json` is not a valid pack-v3 source pack. */
  badPack: "PS-PACK-2",
  /** A story pack's base folder is missing or is not the pack it extends. */
  badBase: "PS-PACK-3",
  /** The story does not merge over its base (a duplicate id, a bad override). */
  badMerge: "PS-PACK-4",
  /** `pack.json` was changed by someone else after it was read. */
  changed: "PS-PACK-5",
  /** Not an atomic media asset of this pack. */
  unknownId: "PS-ID-1",
  /** The asset is final; redoing it needs `--final`. */
  isFinal: "PS-REDO-1",
  /** No renderer is set. */
  noRenderer: "PS-RENDER-1",
  /** The renderer failed or wrote no file for an asset. */
  renderFailed: "PS-RENDER-2",
  /** The import folder cannot be read. */
  badImport: "PS-IMPORT-1",
  /** A media file is larger than `--max-kb`. */
  tooLarge: "PS-QA-1",
  /** Bad command-line arguments. */
  usage: "PS-USAGE-1",
  /** A glow mask that is not a PNG of its picture's size. */
  badGlow: "PS-GLOW-1",
  /** A voice take's `line.json` cannot be read or is not asset-studio's shape. */
  badTiming: "PS-LINE-1",
  /** No beat with this id. */
  unknownBeat: "PS-BEAT-1",
  /** A file `beat add` cannot use, or a place it cannot go. */
  badAdd: "PS-BEAT-2",
  /** The compiler would refuse the pack with this edit. */
  refused: "PS-BEAT-3",
  /** The earlier version to compare with cannot be read. */
  badSince: "PS-BEAT-4",
  /** Pictures of a beat cannot be taken. */
  shots: "PS-BEAT-5",
} as const;

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type Json = Record<string, unknown>;

/** A Source Pack folder opened for the studio: the raw JSON (edited in place) and the merged view. */
export interface StudioPack {
  dir: string;
  /** The parsed source pack, defaults filled. */
  source: SourcePack;
  /** `pack.json` as written, so a save keeps the author's shape. */
  raw: Json;
  /** The pack merged over its base (a base pack alone), as the compiler sees it. */
  merged: MergedPack;
  /** The folder each source pack's media is read from. */
  dirs: Record<string, string>;
  /** A story's base pack, read-only. */
  base?: SourceBasePack | undefined;
  /** The hash of `pack.json` as it was read or last saved here, so a save sees another's change. */
  savedHash: string;
  /** Ids of the characters this pack defines or overrides. */
  ownCharacters: Set<string>;
}

const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");

const readPack = async (
  dir: string,
): Promise<{ raw: Json; source: SourcePack; savedHash: string }> => {
  const file = join(dir, SOURCE_FILE);
  let raw: unknown;
  let savedHash: string;
  try {
    const text = await readFile(file, "utf8");
    savedHash = hashOf(text);
    raw = JSON.parse(text);
  } catch (error) {
    throw new StudioError(STUDIO_CODE.noPack, `cannot read ${file}: ${errorText(error)}`);
  }
  if ((raw as Json | null)?.format !== PACK_V3_FORMAT) {
    throw new StudioError(STUDIO_CODE.badPack, `${file} is not a ${PACK_V3_FORMAT} source pack.`);
  }
  const parsed = sourcePackSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues
      .slice(0, 5)
      .map((item) => `${item.path.join(".") || "(pack)"}: ${item.message}`);
    throw new StudioError(STUDIO_CODE.badPack, `${file} is not valid:\n  ${first.join("\n  ")}`);
  }
  return { raw: raw as Json, source: parsed.data, savedHash };
};

/** Open a Source Pack folder. A story pack needs its base pack folder. */
export async function loadStudioPack(
  dir: string,
  options: { baseDir?: string | undefined } = {},
): Promise<StudioPack> {
  const { raw, source, savedHash } = await readPack(dir);
  if (source.kind === "base") {
    const { pack } = mergePacks(source);
    return {
      dir,
      source,
      raw,
      savedHash,
      merged: pack,
      dirs: { [source.id]: dir },
      ownCharacters: new Set(Object.keys(source.characters)),
    };
  }
  if (options.baseDir === undefined) {
    throw new StudioError(
      STUDIO_CODE.badBase,
      `story ${source.id} extends ${source.extends}; pass its base pack folder with --base.`,
    );
  }
  const base = await readPack(options.baseDir);
  if (base.source.kind !== "base" || base.source.id !== source.extends) {
    throw new StudioError(
      STUDIO_CODE.badBase,
      `story ${source.id} extends ${source.extends}, but ${options.baseDir} is ${base.source.kind} pack ${base.source.id}.`,
    );
  }
  const { pack, issues } = mergePacks(base.source, source);
  const errors = issues.filter((item) => item.severity === "error");
  if (errors.length > 0) {
    throw new StudioError(
      STUDIO_CODE.badMerge,
      `story ${source.id} does not merge over ${base.source.id}:\n  ${errors.map((item) => item.message).join("\n  ")}`,
    );
  }
  return {
    dir,
    source,
    raw,
    savedHash,
    base: base.source,
    merged: pack,
    dirs: { [base.source.id]: options.baseDir, [source.id]: dir },
    ownCharacters: new Set([
      ...Object.keys(source.characters),
      ...Object.keys(source.overrides.characters),
    ]),
  };
}

/** True when this pack, not its base, owns the asset. */
export const ownsAsset = (pack: StudioPack, id: string): boolean =>
  (pack.merged.assetOwner[id] ?? pack.merged.id) === pack.source.id;

/** Kinds whose payload is a media file (not caption text or a tower cue). */
export const isMediaKind = (kind: string): boolean => kind !== "caption" && kind !== "tower_cue";

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The raw JSON entry of one of this pack's atomic media assets: its own `assets` entry or, in a
 * story, the value of a `replace` override. Throws PS-ID-1 for anything else.
 */
export function rawAtomic(pack: StudioPack, id: string): Json {
  const own = pack.raw.assets;
  const overrides = isJson(pack.raw.overrides) ? pack.raw.overrides.assets : undefined;
  const replaced =
    isJson(overrides) && isJson(overrides[id]) && overrides[id].op === "replace"
      ? overrides[id].value
      : undefined;
  const entry = isJson(own) && Object.hasOwn(own, id) ? own[id] : replaced;
  const kind = isJson(entry) ? atomicKindSchema.safeParse(entry.kind) : undefined;
  if (!isJson(entry) || entry.type !== "atomic" || !kind?.success || !isMediaKind(kind.data)) {
    throw new StudioError(
      STUDIO_CODE.unknownId,
      `${id} is not an atomic media asset of pack ${pack.source.id}.`,
    );
  }
  return entry;
}

/** The merged atomic asset for an id, or undefined. */
export const atomicOf = (
  pack: StudioPack,
  id: string,
): Extract<SourceAsset, { type: "atomic" }> | undefined => {
  const asset = Object.hasOwn(pack.merged.assets, id) ? pack.merged.assets[id] : undefined;
  return asset?.type === "atomic" ? asset : undefined;
};

/**
 * Validate the edited raw pack and write it whole. Refuses when `pack.json` is not the one that was
 * read, so an edit made meanwhile, by a person or another session, is never written over. Nothing here ever sets `status: "final"`:
 * approving an asset is the person's decision in the studio UI, never a CLI's (DEC-384).
 */
export async function saveStudioPack(pack: StudioPack): Promise<void> {
  const parsed = sourcePackSchema.safeParse(pack.raw);
  if (!parsed.success) {
    throw new StudioError(
      STUDIO_CODE.badPack,
      `the edited pack ${pack.source.id} is not valid, so it was not written: ${parsed.error.issues[0]?.message ?? "unknown"}`,
    );
  }
  const file = join(pack.dir, SOURCE_FILE);
  let now: string;
  try {
    now = hashOf(await readFile(file, "utf8"));
  } catch (error) {
    throw new StudioError(STUDIO_CODE.noPack, `cannot read ${file}: ${errorText(error)}`);
  }
  if (now !== pack.savedHash) {
    throw new StudioError(
      STUDIO_CODE.changed,
      `${file} was changed by someone else after it was read, so nothing was written. Run it again.`,
    );
  }
  const text = `${JSON.stringify(pack.raw, null, 2)}\n`;
  await writeAtomic(file, text);
  pack.savedHash = hashOf(text);
}

/** Mark a raw asset entry as a draft: the only status the studio core ever writes. */
export const markDraft = (entry: Json): void => {
  entry.status = "draft";
};
