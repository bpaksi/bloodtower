import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { SourceAsset } from "../assets.ts";
import { INTRO_BEAT, introUnfinishedAssets } from "../beats/background.ts";
import type { SourceBeatBinding } from "../beats/binding.ts";
import { type RuntimePack, runtimePackSchema } from "../runtime.ts";
import {
  PACK_V3_FORMAT,
  type SourceBasePack,
  type SourcePack,
  sourcePackSchema,
} from "../source.ts";
import {
  backgroundIssues,
  type CompileMode,
  cycleIssues,
  draftIssues,
  emptyPoolIssues,
  maskIssues,
  storyIssues,
  talkIssues,
  timelineCheckIssues,
  withoutEmptyMasks,
} from "./checks.ts";
import { type CompileIssue, issue, schemaIssues } from "./issues.ts";
import {
  type MediaCopy,
  type MediaSync,
  mediaIssues,
  mediaPath,
  syncMedia,
  writeAtomic,
} from "./media.ts";
import { type MergedPack, mergePacks } from "./merge.ts";

/** A source pack folder holds its pack here; media paths are relative to the folder. */
export const SOURCE_FILE = "pack.json";
/** The compiled pack's manifest, in `<outDir>/<pack id>/`. */
export const MANIFEST_FILE = "manifest.json";

export interface CompileOptions {
  /** The Source Pack folder to compile (a base or a story pack). */
  sourceDir: string;
  /** The base pack folder a story pack extends. Needed for a story pack. */
  baseDir?: string | undefined;
  /** The compiled pack goes to `<outDir>/<pack id>/`. */
  outDir: string;
  checkOnly?: false;
  /** `release` fails on drafts and missing media; `dev` (the default) only warns. */
  mode?: CompileMode | undefined;
}

export interface CompileResult {
  /** True when the compile had no errors and wrote the manifest (or passed checkOnly). */
  ok: boolean;
  packId?: string | undefined;
  outPath?: string | undefined;
  errors: CompileIssue[];
  warnings: CompileIssue[];
  media: MediaSync;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function readSource(dir: string, issues: CompileIssue[]): Promise<SourcePack | undefined> {
  const file = join(dir, SOURCE_FILE);
  let input: unknown;
  try {
    input = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "pack-read",
        dir,
        SOURCE_FILE,
        `cannot read ${file}: ${errorText(error)}`,
      ),
    );
    return undefined;
  }
  const parsed = sourcePackSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  const id = (input as { id?: unknown } | null)?.id;
  const label = typeof id === "string" ? id : dir;
  const format = (input as { format?: unknown } | null)?.format;
  if (format !== PACK_V3_FORMAT) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "pack-schema",
        label,
        "format",
        `${file} is not a ${PACK_V3_FORMAT} source pack.`,
      ),
    );
    return undefined;
  }
  issues.push(...schemaIssues(parsed.error, label, "pack-schema"));
  return undefined;
}

/**
 * Drop authoring-only fields: prompts, lore, final review status, redo notes and rejected drafts.
 * Draft/missing-file status is retained in dev compiles so runtime gates (such as `shell.intro`)
 * can fall back while pieces are unfinished.
 */
function runtimeAsset(
  id: string,
  asset: SourceAsset,
  pack: MergedPack,
  missing: ReadonlySet<string>,
): unknown {
  if (asset.type !== "atomic") return asset;
  const { prompt: _p, lore: _l, status, redo: _r, rejects: _x, ...rest } = asset;
  const { file, stack, parts, mouth_map, ...kept } = rest;
  const owner = pack.assetOwner[id] ?? pack.id;
  return {
    ...kept,
    ...(status === "draft" || missing.has(id) ? { status: "draft" } : {}),
    ...(file === undefined ? {} : { file: mediaPath(owner, file) }),
    ...(stack === undefined
      ? {}
      : { stack: stack.map((layer) => ({ ...layer, file: mediaPath(owner, layer.file) })) }),
    // The words are the author's. The player needs only who speaks when.
    ...(parts === undefined
      ? {}
      : { parts: parts.map(({ words: _w, spoken: _k, ...part }) => part) }),
    ...(mouth_map === undefined ? {} : { mouth_map: mediaPath(owner, mouth_map) }),
  };
}

/** A binding's notes, context and style are authoring words: they stay in the source pack. */
const runtimeBinding = ({
  notes: _notes,
  context: _context,
  style: _style,
  ...kept
}: SourceBeatBinding) => kept;

/** The runtime pack: flat, stripped, media paths inside the compiled folder. Not yet validated. */
function runtimeOf(
  pack: MergedPack,
  missing: ReadonlySet<string>,
  incompleteBeats: readonly string[],
): unknown {
  return {
    format: "pack-v3-runtime",
    id: pack.id,
    version: pack.version,
    name: pack.name,
    compiledFrom: pack.compiledFrom,
    board: pack.board,
    characters: Object.fromEntries(
      Object.entries(pack.characters).map(([id, { profile: _profile, ...kept }]) => [id, kept]),
    ),
    assets: Object.fromEntries(
      Object.entries(pack.assets).map(([id, asset]) => [
        id,
        runtimeAsset(id, asset, pack, missing),
      ]),
    ),
    quests: pack.quests,
    cover: pack.cover,
    building_types: pack.building_types,
    quest_types: pack.quest_types,
    heroes: pack.heroes,
    tuning: pack.tuning,
    seal_boons: pack.seal_boons,
    settings: pack.settings,
    tower: pack.tower,
    scenes: pack.scenes,
    items: pack.items,
    endings: pack.endings,
    rumours: pack.rumours,
    route: pack.route,
    playable: pack.playable,
    tagline: pack.tagline,
    engine_min: pack.engine_min,
    players: pack.players,
    day: pack.day,
    start: pack.start,
    setup: pack.setup,
    first_move: pack.first_move,
    game: pack.game,
    chapters: pack.chapters,
    seals: pack.seals,
    objectives: pack.objectives,
    pieces: pack.pieces,
    beats: {
      story: pack.beats.story.map(runtimeBinding),
      base: pack.beats.base.map(runtimeBinding),
    },
    ...(incompleteBeats.length > 0 ? { incompleteBeats } : {}),
  };
}

/** What the compiler finds in one source pack, before it writes anything. */
export interface SourceCheck {
  /** The runtime pack, when it is one the host can read. */
  runtime?: RuntimePack | undefined;
  issues: CompileIssue[];
  /** The media to put in the compiled folder. */
  copies: MediaCopy[];
}

/**
 * Every rule the compiler holds a pack to, on a source pack that is already read, over its base when
 * it is a story. `dirs` is the folder each source pack's media is in. It writes nothing, so an editor
 * can ask what an edit would break before it saves it.
 */
export async function checkSources(
  source: SourcePack,
  base: SourceBasePack | undefined,
  dirs: Record<string, string>,
  mode: CompileMode,
): Promise<SourceCheck> {
  if (source.kind === "story" && base === undefined) {
    throw new Error(`story ${source.id} is checked over its base pack ${source.extends}.`);
  }
  const { pack, issues: found } =
    source.kind === "story" && base !== undefined
      ? mergePacks(base, source)
      : mergePacks(source as SourceBasePack);
  const files = await mediaIssues(pack, dirs, mode);
  // Check unfinished intro pieces BEFORE `withoutEmptyMasks` drops empty masks and their clips.
  const incompleteBeats = introUnfinishedAssets(pack, files.missing).length > 0 ? [INTRO_BEAT] : [];
  const kept = withoutEmptyMasks(pack, mode, files.missing);
  const issues = [
    ...found,
    ...storyIssues(pack),
    ...cycleIssues(pack),
    ...timelineCheckIssues(pack),
    ...maskIssues(pack),
    ...backgroundIssues(source, base),
    ...talkIssues(pack),
    ...draftIssues(pack, mode),
    ...emptyPoolIssues(pack),
    ...kept.issues,
  ];
  const runtime = runtimePackSchema.safeParse(runtimeOf(kept.pack, files.missing, incompleteBeats));
  if (!runtime.success) issues.push(...schemaIssues(runtime.error, pack.id, "runtime-schema"));
  issues.push(...files.issues);
  return {
    ...(runtime.success ? { runtime: runtime.data } : {}),
    issues,
    copies: files.copies,
  };
}

/**
 * Compile a Source Pack folder into a Compiled Runtime Pack folder, `<outDir>/<pack id>/`:
 * `manifest.json` plus the media it names under `media/<source pack>/`. A story pack is merged over
 * the base pack it extends. Any error blocks the compile and leaves the output as it was;
 * warnings do not. Media is copied incrementally. Never throws for a bad pack.
 */
export async function compilePack(
  options: CompileOptions | (Omit<CompileOptions, "outDir" | "checkOnly"> & { checkOnly: true }),
): Promise<CompileResult> {
  const mode = options.mode ?? "dev";
  const issues: CompileIssue[] = [];
  const media: MediaSync = { copied: [], skipped: [], removed: [] };
  const finish = (packId?: string, outPath?: string): CompileResult => {
    const errors = issues.filter((item) => item.severity === "error");
    return {
      ok:
        errors.length === 0 &&
        (outPath !== undefined || (options.checkOnly === true && packId !== undefined)),
      packId,
      outPath: errors.length === 0 ? outPath : undefined,
      errors,
      warnings: issues.filter((item) => item.severity === "warning"),
      media,
    };
  };

  const source = await readSource(options.sourceDir, issues);
  if (!source) return finish();
  const dirs: Record<string, string> = { [source.id]: options.sourceDir };

  let base: SourceBasePack | undefined;
  if (source.kind === "story") {
    if (options.baseDir === undefined) {
      issues.push(
        issue(
          "error",
          "P2-2",
          "pack-no-base",
          source.id,
          "extends",
          `story ${source.id} extends ${source.extends}; pass its base pack folder.`,
        ),
      );
      return finish(source.id);
    }
    const read = await readSource(options.baseDir, issues);
    if (!read) return finish(source.id);
    if (read.kind !== "base" || read.id !== source.extends) {
      issues.push(
        issue(
          "error",
          "P2-2",
          "pack-wrong-base",
          source.id,
          "extends",
          `story ${source.id} extends ${source.extends}, but ${options.baseDir} is ${read.kind} pack ${read.id}.`,
        ),
      );
      return finish(source.id);
    }
    base = read;
    dirs[base.id] = options.baseDir;
  }
  const { runtime, issues: found, copies } = await checkSources(source, base, dirs, mode);
  issues.push(...found);

  if (options.checkOnly) return finish(source.id);
  const outPath = join(options.outDir, source.id);
  if (runtime === undefined || issues.some((item) => item.severity === "error")) {
    return finish(source.id, outPath);
  }

  const synced = await syncMedia(outPath, copies, source.id, issues);
  Object.assign(media, synced);
  if (issues.some((item) => item.severity === "error")) return finish(source.id, outPath);

  try {
    await writeAtomic(join(outPath, MANIFEST_FILE), `${JSON.stringify(runtime, null, 2)}\n`);
  } catch (error) {
    issues.push(
      issue(
        "error",
        "P2-1",
        "manifest-write",
        source.id,
        MANIFEST_FILE,
        `cannot write ${MANIFEST_FILE}: ${errorText(error)}`,
      ),
    );
  }
  return finish(source.id, outPath);
}
