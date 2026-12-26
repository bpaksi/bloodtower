// Render one asset (#1029). The take is a draft (DEC-384), it never writes over an earlier one, and
// a failed render leaves the pack as it was.
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { MEDIA_EXTENSIONS } from "../compiler/media.ts";
import { dropFileData, rejectMasksOf, setAside } from "../stack.ts";
import { buildJob, type JobItem, targetFor } from "./job.ts";
import { readLineJson } from "./line.ts";
import {
  atomicOf,
  errorText,
  loadStudioPack,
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

export interface SingleResult {
  id: string;
  file: string;
  /** The take this one replaced, now in `rejects`. */
  rejected?: string | undefined;
  /** A voice take's `line.json`, when the renderer wrote one. */
  timing?: string | undefined;
}

export const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") return false;
    throw error;
  }
};

/** Open the same folders again, to see what was saved while a renderer ran. */
export const reopen = (pack: StudioPack): Promise<StudioPack> =>
  loadStudioPack(pack.dir, {
    baseDir: pack.source.kind === "story" ? pack.dirs[pack.source.extends] : undefined,
  });

/** A final take is the author's decision: replacing it needs `final: true`. */
export function refuseFinal(
  id: string,
  entry: { file?: unknown; status?: unknown },
  final: boolean | undefined,
): void {
  // A missing status is final (R-AST-ORG-7); with no file there is nothing final to lose.
  if (entry.file === undefined || entry.status === "draft" || final === true) return;
  throw new StudioError(
    STUDIO_CODE.isFinal,
    `${id} is final. A new take replaces it with a draft; to do that anyway, tick the final box, or pass --final.`,
  );
}

/** The job item for one asset this pack owns, whether or not it already has a file. */
function jobItem(pack: StudioPack, id: string): JobItem {
  const item = buildJob(pack, [{ gap: "media-missing", id, path: `assets.${id}`, message: "" }])
    .items[0];
  if (item === undefined) {
    throw new StudioError(
      STUDIO_CODE.unknownId,
      `${id} is not an atomic media asset of pack ${pack.source.id}.`,
    );
  }
  return item;
}

/** Where a new take goes: the first `<kind>/<id>[.n]` that no file of the kind uses. */
async function freeTarget(pack: StudioPack, item: JobItem): Promise<string> {
  const extensions = MEDIA_EXTENSIONS[item.kind] ?? [];
  for (let takes = atomicOf(pack, item.id)?.rejects?.length ?? 0; ; takes++) {
    const target = targetFor(item.id, item.kind, takes);
    const names = item.kind === "voice" ? [...extensions, ".line.json"] : extensions;
    const used = await Promise.all(names.map((ext) => isFile(join(pack.dir, target + ext))));
    if (!used.includes(true)) return target;
  }
}

export async function renderAsset(
  pack: StudioPack,
  id: string,
  renderer: Renderer,
  options: { final?: boolean | undefined } = {},
): Promise<SingleResult> {
  const before = rawAtomic(pack, id);
  // A mask lives at `masters/glow.<entry>.png` and is put there with `attachGlow`.
  if (id.startsWith("glow.")) {
    throw new StudioError(
      STUDIO_CODE.unknownId,
      `${id} is a glow mask; add it from the picture it masks.`,
    );
  }
  refuseFinal(id, before, options.final);
  const item = jobItem(pack, id);
  const extensions = MEDIA_EXTENSIONS[item.kind] ?? [];
  const target = await freeTarget(pack, item);
  const out = join(pack.dir, target);
  const timing = item.kind === "voice" ? `${out}.line.json` : undefined;
  let file: string | undefined;
  let timed = false;
  try {
    await mkdir(dirname(out), { recursive: true });
    await renderer({
      item: { ...item, target },
      out,
      extensions,
      packDir: pack.dir,
      timing,
    });
    for (const ext of extensions) {
      if (await isFile(out + ext)) {
        file = target + ext;
        break;
      }
    }
    if (file === undefined) {
      throw new Error(`the renderer wrote no ${extensions.join("/")} file at ${target}`);
    }
    if (timing !== undefined) timed = (await readLineJson(timing)) !== undefined;
  } catch (error) {
    // These paths were free before the render, so anything there now is its partial output.
    const partial = timing === undefined ? extensions : [...extensions, ".line.json"];
    await Promise.all(partial.map((ext) => rm(out + ext, { force: true })));
    if (error instanceof StudioError) throw error;
    throw new StudioError(STUDIO_CODE.renderFailed, errorText(error));
  }

  const fresh = await reopen(pack);
  const entry = rawAtomic(fresh, id);
  refuseFinal(id, entry, options.final);
  const replaced = typeof entry.file === "string" && entry.file !== file ? entry.file : undefined;
  if (replaced !== undefined) setAside(entry, [replaced]);
  dropFileData(entry);
  rejectMasksOf(fresh.raw, id);
  entry.file = file;
  markDraft(entry);
  await saveStudioPack(fresh);
  return {
    id,
    file,
    ...(replaced === undefined ? {} : { rejected: replaced }),
    ...(timed ? { timing: `${target}.line.json` } : {}),
  };
}
