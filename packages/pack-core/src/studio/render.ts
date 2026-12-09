import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { MEDIA_EXTENSIONS } from "../compiler/media.ts";
import { buildJob, type JobItem, ONLY_KINDS, type Only } from "./job.ts";
import { findNeeds } from "./needs.ts";
import {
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

/** The job items a render or an import would make, filtered by `only`. */
export async function makeableItems(pack: StudioPack, only?: Only): Promise<JobItem[]> {
  const job = buildJob(pack, await findNeeds(pack));
  const kinds = only === undefined ? undefined : ONLY_KINDS[only];
  return job.items.filter((item) => kinds === undefined || kinds.includes(item.kind));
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
  entry.file = file;
  markDraft(entry);
  await saveStudioPack(pack);
}

/**
 * Render every asset this pack is missing with `renderer`. Each new file is recorded in
 * `pack.json` as a draft as soon as it is made, so a later failure keeps the earlier takes.
 * A failed asset is reported and the render goes on.
 */
export async function renderPack(
  pack: StudioPack,
  renderer: Renderer,
  options: { only?: Only | undefined; dryRun?: boolean } = {},
): Promise<MakeResult> {
  const result: MakeResult = { made: [], failed: [], skipped: [] };
  for (const item of await makeableItems(pack, options.only)) {
    if (options.dryRun) {
      result.skipped.push({ id: item.id, reason: "dry run" });
      continue;
    }
    const extensions = MEDIA_EXTENSIONS[item.kind] ?? [];
    const out = join(pack.dir, item.target);
    try {
      await mkdir(dirname(out), { recursive: true });
      await renderer({ item, out, extensions, packDir: pack.dir });
      const ext = await writtenFile(out, extensions);
      if (ext === undefined) {
        throw new Error(`the renderer wrote no ${extensions.join("/")} file at ${item.target}`);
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
  for (const item of await makeableItems(pack, options.only)) {
    const extensions = MEDIA_EXTENSIONS[item.kind] ?? [];
    try {
      const ext = await writtenFile(join(from, item.id), extensions);
      if (ext === undefined) {
        result.skipped.push({ id: item.id, reason: `no ${item.id}{${extensions.join(",")}}` });
        continue;
      }
      const file = `${item.target}${ext}`;
      await mkdir(dirname(join(pack.dir, file)), { recursive: true });
      await copyFile(join(from, `${item.id}${ext}`), join(pack.dir, file));
      await recordTake(pack, item, file);
      result.made.push({ id: item.id, file });
    } catch (error) {
      result.failed.push({
        id: item.id,
        code: error instanceof StudioError ? error.code : STUDIO_CODE.badImport,
        message: errorText(error),
      });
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

/**
 * A renderer that runs an outside program once per asset: `<command> <request.json>`, where the
 * request is a `RenderRequest`. The program writes the file and exits 0.
 */
export function commandRenderer(command: string, io: RendererOutput): Renderer {
  return async (request) => {
    const dir = await mkdtemp(join(tmpdir(), "pack-studio-render-"));
    const file = join(dir, "request.json");
    try {
      await writeFile(file, `${JSON.stringify(request, null, 2)}\n`);
      const code = await new Promise<number>((resolve, reject) => {
        const child = spawn(command, [file], {
          env: io.env as NodeJS.ProcessEnv,
          stdio: ["ignore", "pipe", "pipe"],
        });
        child.stdout.on("data", (chunk: Buffer) => io.out(chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => io.err(chunk.toString()));
        child.on("error", reject);
        child.on("close", (exit, signal) => resolve(exit ?? (signal === null ? 1 : 128)));
      });
      if (code !== 0) throw new Error(`${command} exited ${code} for ${request.item.id}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
