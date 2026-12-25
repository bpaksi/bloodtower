import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MEDIA_EXTENSIONS } from "../compiler/media.ts";
import { dropFileData, rejectMasksOf } from "../stack.ts";
import { buildJob, type JobItem, ONLY_KINDS, type Only } from "./job.ts";
import { lineTimingFile, readLineJson } from "./line.ts";
import { findNeeds } from "./needs.ts";
import {
  atomicOf,
  errorText,
  markDraft,
  rawAtomic,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
  saveStudioPack,
} from "./pack.ts";

/** What a renderer is asked to make: write one file at `out` plus one of `extensions`. */
export interface RenderRequest {
  item: JobItem;
  /** Set for a voice line: where to write its lip-sync `line.json`, when the renderer has one. */
  timing?: string | undefined;
  /** Absolute path of the new file, without its extension. */
  out: string;
  /** The extensions this kind may use, e.g. `.png`. */
  extensions: readonly string[];
  packDir: string;
}

/** Makes one asset. Throws (or rejects) when it cannot. */
export type Renderer = (request: RenderRequest) => Promise<void>;

export interface Failure {
  id: string;
  code: string;
  message: string;
}

export interface MakeResult {
  /** Assets given a new draft file, with the file. */
  made: { id: string; file: string }[];
  failed: Failure[];
  /** Assets left as they were (nothing to import, or `dryRun`). */
  skipped: { id: string; reason: string }[];
}

const exists = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return false;
    throw error;
  }
};

/** Refuse a bad `line.json`, and remove it so no take is left beside it. */
async function checkTiming(path: string): Promise<void> {
  try {
    await readLineJson(path);
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
}

/** The job items a render or an import would make, filtered by `only`. */
export async function makeableItems(pack: StudioPack, only?: Only): Promise<JobItem[]> {
  const job = buildJob(pack, await findNeeds(pack));
  const kinds = only === undefined ? undefined : ONLY_KINDS[only];
  // A mask comes after the paintings: a painting's new take sends the masks it had to rejects.
  const isMask = (item: JobItem) => atomicOf(pack, item.id)?.mask_of !== undefined;
  return job.items
    .filter((item) => kinds === undefined || kinds.includes(item.kind))
    .sort((a, b) => Number(isMask(a)) - Number(isMask(b)));
}

/** The file a take was written to: the first allowed extension present at `out`. */
async function writtenFile(
  out: string,
  extensions: readonly string[],
): Promise<string | undefined> {
  for (const ext of extensions) {
    if (await exists(`${out}${ext}`)) return ext;
  }
  return undefined;
}

/** Point the asset at its new take, as a draft, and save the pack. Never final (DEC-384). */
async function recordTake(pack: StudioPack, item: JobItem, file: string): Promise<void> {
  const entry = rawAtomic(pack, item.id);
  dropFileData(entry);
  rejectMasksOf(pack.raw, item.id);
  entry.file = file;
  markDraft(entry);
  await saveStudioPack(pack);
}

/** After this no take can be recorded: every later save is refused the same way. */
const packChanged = (error: unknown): boolean =>
  error instanceof StudioError && error.code === STUDIO_CODE.changed;

const stopped = (result: MakeResult, rest: readonly JobItem[]): MakeResult => {
  const reason = "stopped, because pack.json was changed meanwhile";
  result.skipped.push(...rest.map(({ id }) => ({ id, reason })));
  return result;
};

/**
 * Render every asset this pack is missing with `renderer`. Each new file is recorded in
 * `pack.json` as a draft as soon as it is made, so a later failure keeps the earlier takes.
 * A failed asset is reported and the render goes on, unless `pack.json` was changed by someone else:
 * then nothing more could be recorded, so nothing more is made.
 */
export async function renderPack(
  pack: StudioPack,
  renderer: Renderer,
  options: { only?: Only | undefined; dryRun?: boolean } = {},
): Promise<MakeResult> {
  const result: MakeResult = { made: [], failed: [], skipped: [] };
  const items = await makeableItems(pack, options.only);
  for (const [index, item] of items.entries()) {
    if (options.dryRun) {
      result.skipped.push({ id: item.id, reason: "dry run" });
      continue;
    }
    const extensions = MEDIA_EXTENSIONS[item.kind] ?? [];
    const out = join(pack.dir, item.target);
    const timing = item.kind === "voice" ? lineTimingFile(`${out}.wav`) : undefined;
    try {
      await mkdir(dirname(out), { recursive: true });
      // A file left here by an earlier try would time the new audio wrongly.
      if (timing !== undefined) await rm(timing, { force: true });
      await renderer({ item, out, extensions, packDir: pack.dir, timing });
      const ext = await writtenFile(out, extensions);
      if (ext === undefined) {
        throw new Error(`the renderer wrote no ${extensions.join("/")} file at ${item.target}`);
      }
      if (timing !== undefined) {
        try {
          await checkTiming(timing);
        } catch (error) {
          // A refused take's audio must not be picked up by a later render.
          await rm(`${out}${ext}`, { force: true });
          throw error;
        }
      }
      const file = `${item.target}${ext}`;
      await recordTake(pack, item, file);
      result.made.push({ id: item.id, file });
    } catch (error) {
      result.failed.push({
        id: item.id,
        code: error instanceof StudioError ? error.code : STUDIO_CODE.renderFailed,
        message: errorText(error),
      });
      if (packChanged(error)) return stopped(result, items.slice(index + 1));
    }
  }
  return result;
}

/**
 * Import files a person already has: `<from>/<asset id><ext>` fills that asset when it is
 * missing. Each import is a draft for review, never final.
 */
export async function importMedia(
  pack: StudioPack,
  from: string,
  options: { only?: Only | undefined } = {},
): Promise<MakeResult> {
  try {
    if (!(await stat(from)).isDirectory()) throw new Error("not a folder");
  } catch (error) {
    throw new StudioError(STUDIO_CODE.badImport, `cannot read ${from}: ${errorText(error)}`);
  }
  const result: MakeResult = { made: [], failed: [], skipped: [] };
  const items = await makeableItems(pack, options.only);
  for (const [index, item] of items.entries()) {
    const extensions = MEDIA_EXTENSIONS[item.kind] ?? [];
    try {
      const ext = await writtenFile(join(from, item.id), extensions);
      if (ext === undefined) {
        result.skipped.push({ id: item.id, reason: `no ${item.id}{${extensions.join(",")}}` });
        continue;
      }
      const file = `${item.target}${ext}`;
      await mkdir(dirname(join(pack.dir, file)), { recursive: true });
      if (item.kind === "voice") {
        const timing = join(pack.dir, lineTimingFile(file));
        await rm(timing, { force: true });
        const source = join(from, `${item.id}.line.json`);
        if ((await readLineJson(source)) !== undefined) await copyFile(source, timing);
      }
      await copyFile(join(from, `${item.id}${ext}`), join(pack.dir, file));
      await recordTake(pack, item, file);
      result.made.push({ id: item.id, file });
    } catch (error) {
      result.failed.push({
        id: item.id,
        code: error instanceof StudioError ? error.code : STUDIO_CODE.badImport,
        message: errorText(error),
      });
      if (packChanged(error)) return stopped(result, items.slice(index + 1));
    }
  }
  return result;
}

/** Output callbacks for a child renderer. */
export interface RendererOutput {
  env: Readonly<Record<string, string | undefined>>;
  out: (text: string) => void;
  err: (text: string) => void;
}

/** A tool or lint code a renderer printed, such as `AS-GLOW-2` or `A1-28`. */
const RENDERER_CODE = /\b(?:AS-[A-Z]+-\d+|A1-\d+)\b/;

/**
 * A renderer that runs an outside program once per asset: `<command> <request.json>`, where the
 * request is a `RenderRequest`. The program writes the file and exits 0. Nothing in this repo is
 * such a program: it is there for one the author names with `--renderer`.
 * A failure that prints an `AS-*` or `A1-*` code is raised with that code and its line.
 */
export function commandRenderer(command: string, io: RendererOutput): Renderer {
  return async (request) => {
    const dir = await mkdtemp(join(tmpdir(), "pack-studio-render-"));
    const file = join(dir, "request.json");
    try {
      await writeFile(file, `${JSON.stringify(request, null, 2)}\n`);
      let errors = "";
      const code = await new Promise<number>((resolve, reject) => {
        const child = spawn(command, [file], {
          env: io.env as NodeJS.ProcessEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        child.stdout.on("data", (chunk: Buffer) => io.out(chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => {
          errors = `${errors}${chunk.toString()}`.slice(-4000);
          io.err(chunk.toString());
        });
        child.on("error", reject);
        child.on("close", (exit, signal) => resolve(exit ?? (signal === null ? 1 : 128)));
      });
      if (code !== 0) {
        const line = errors.split("\n").find((text) => RENDERER_CODE.test(text));
        const known = line?.match(RENDERER_CODE)?.[0];
        if (line !== undefined && known !== undefined) throw new StudioError(known, line.trim());
        throw new Error(`${command} exited ${code} for ${request.item.id}`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
