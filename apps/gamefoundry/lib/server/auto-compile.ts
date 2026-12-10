// Compile-on-save: after a write, compile the open pack into PACKS_DIR (incremental: the compiler
// copies only changed media). Server-only. A failure to run is logged with its code and returned,
// never thrown, so it does not undo the save that triggered it.
import type { AutoCompile } from "../compile-report.ts";
import { errorText, GfError } from "../errors.ts";
import { compileOpenPack } from "./compile.ts";
import type { Config } from "./config.ts";

type Compile = typeof compileOpenPack;

/** Run the compile-on-save for `packId`, or report `off` when it is switched off. */
export async function autoCompile(
  config: Config,
  packId: string,
  compile: Compile = compileOpenPack,
): Promise<AutoCompile> {
  if (config.autoCompile !== true) return { status: "off" };
  try {
    const report = await compile(config, packId);
    if (!report.ok) {
      const first = report.errors[0];
      console.error(
        `[GF_COMPILE] auto-compile of ${packId}: ${report.errors.length} error(s)${first ? `, first ${first.code} ${first.path}: ${first.message}` : ""}`,
      );
    }
    return { status: report.ok ? "ok" : "failed", report };
  } catch (error) {
    const code = error instanceof GfError ? error.code : "GF_COMPILE";
    const message = errorText(error);
    console.error(`[${code}] auto-compile of ${packId}: ${message}`);
    return { status: "error", error: { code, message } };
  }
}
