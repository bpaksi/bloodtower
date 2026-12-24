// The compiler's own rules on one beat (#1315): what `pnpm beat check` reports.
import { compilePack } from "../../compiler/compile.ts";
import type { CompileIssue } from "../../compiler/issues.ts";
import type { StudioPack } from "../pack.ts";
import { type BeatReport, findBeat, reachedFrom, reportBeat } from "./report.ts";

export interface BeatCheck {
  errors: CompileIssue[];
  warnings: CompileIssue[];
}

/** The asset an issue's path is about. Asset ids hold dots, so the longest one that fits is it. */
function assetIn(path: string, ids: readonly string[]): string | undefined {
  return ids
    .filter((id) => path === `assets.${id}` || path.startsWith(`assets.${id}.`))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * Compile the pack without writing it, and keep what is about this beat, or everything when no beat
 * is named. An issue about no asset at all stays when it is an error, since it stops the pack.
 */
export async function checkBeat(pack: StudioPack, beat: string | undefined): Promise<BeatCheck> {
  const result = await compilePack({
    sourceDir: pack.dir,
    baseDir: pack.source.kind === "story" ? pack.dirs[pack.source.extends] : undefined,
    checkOnly: true,
    mode: "dev",
  });
  if (beat === undefined) return { errors: result.errors, warnings: result.warnings };
  const { binding, refs } = findBeat(pack, beat);
  const played = new Set(reachedFrom(pack, refs));
  const report: BeatReport = await reportBeat(pack, beat);
  for (const need of report.needs) if (need.id !== undefined) played.add(need.id);
  const ids = Object.keys(pack.merged.assets);
  const layers = [
    ["beats.story", pack.merged.beats.story],
    ["beats.base", pack.merged.beats.base],
  ] as const;
  const bindingPath = layers.flatMap(([prefix, list]) => {
    const index = binding === undefined ? -1 : list.indexOf(binding);
    return index === -1 ? [] : [`${prefix}.${index}`];
  })[0];
  const about = (item: CompileIssue): boolean | undefined => {
    const asset = assetIn(item.path, ids);
    if (asset !== undefined) return played.has(asset);
    if (item.path.startsWith("beats.")) return item.path.startsWith(`${bindingPath}.`);
    return undefined;
  };
  return {
    errors: result.errors.filter((item) => about(item) ?? true),
    warnings: result.warnings.filter((item) => about(item) ?? false),
  };
}
