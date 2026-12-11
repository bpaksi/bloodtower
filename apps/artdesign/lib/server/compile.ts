// The Compile button: runs the Node-only pack-v3 compiler on the open pack. Server-only.
import { compilePack } from "@dark-tower/pack-core/compiler";
import type { CompileReport } from "../compile-report.ts";
import { errorText, GfError } from "../errors.ts";
import type { Config } from "./config.ts";
import { openWorkspace } from "./packs.ts";

/** Compile the open pack (a story over its base) into `<PACKS_DIR>/<pack id>/`, in dev mode. */
export async function compileOpenPack(config: Config, packId: string): Promise<CompileReport> {
  const ws = await openWorkspace(config, packId);
  try {
    const result = await compilePack({
      sourceDir: ws.active.dir,
      baseDir: ws.mode === "story" ? ws.base.dir : undefined,
      outDir: config.packsDir,
      mode: "dev",
    });
    return {
      ok: result.ok,
      packId: result.packId,
      outPath: result.outPath,
      errors: result.errors,
      warnings: result.warnings,
      copied: result.media.copied.length,
      removed: result.media.removed.length,
    };
  } catch (error) {
    throw new GfError("GF_COMPILE", `the compiler failed on ${packId}: ${errorText(error)}`, {
      cause: error,
    });
  }
}
