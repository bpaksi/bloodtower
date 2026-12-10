import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type CompileIssue,
  compilePack,
  MANIFEST_FILE,
  SOURCE_FILE,
} from "@dark-tower/pack-core/compiler";
import {
  compileFixturePacks,
  FIXTURE_PACKS,
  FIXTURE_SOURCE_DIR,
  FixtureCompileError,
} from "../pack/fixture.ts";
import { formatPackIssues, readCompiledPack } from "../pack/runtime.ts";

/*
 * The pack lint (#956). Packs are pack-v3 now: a Source Pack (`pack.json`) is checked by compiling
 * it with `@dark-tower/pack-core/compiler` into a throwaway folder, and a runtime pack (a compiled
 * folder with `manifest.json`) by reading it the way the host does. `--all` compiles the synthetic
 * fixture in `packs/fixture`, the pack set the tests and e2e play.
 */

/** Repo root from `src/server/scripts` (same layout as `config.ts`). */
const REPO_ROOT = resolve(import.meta.dirname, "../../../../..");

export interface LintReport {
  exitCode: number;
  lines: string[];
}

const resolveLintDir = (dir: string, cwd: string): string => {
  if (isAbsolute(dir)) return dir;
  if (dir === "packs" || dir.startsWith("packs/")) return resolve(REPO_ROOT, dir);
  return resolve(cwd, dir);
};

const formatCompileIssue = (item: CompileIssue) =>
  `file=${item.pack} path=${item.path} rule=${item.rule} message=${item.message}`;

/** The base folder a source pack extends: its sibling named after `extends`, else `base`. */
const baseDirFor = (dir: string): string | undefined => {
  let extendsId: unknown;
  try {
    extendsId = (
      JSON.parse(readFileSync(join(dir, SOURCE_FILE), "utf8")) as Record<string, unknown>
    ).extends;
  } catch {
    // An unreadable or broken pack.json: the compiler reports it with its own rule and path.
    return undefined;
  }
  if (typeof extendsId !== "string" || extendsId === "") return undefined;
  for (const name of [extendsId, "base"]) {
    const candidate = join(dirname(dir), name);
    if (existsSync(join(candidate, SOURCE_FILE))) return candidate;
  }
  return undefined;
};

const lintSource = async (dir: string, release: boolean): Promise<LintReport> => {
  const outDir = mkdtempSync(join(tmpdir(), "bloodtower-pack-lint-"));
  try {
    const baseDir = baseDirFor(dir);
    if (baseDir) {
      // A story compiles against its compiled base, so the base compiles first.
      const base = await compilePack({ sourceDir: baseDir, outDir, mode: "dev" });
      if (!base.ok) return { exitCode: 1, lines: base.errors.map(formatCompileIssue) };
    }
    const result = await compilePack({
      sourceDir: dir,
      baseDir,
      outDir,
      mode: release ? "release" : "dev",
    });
    if (!result.ok) {
      return {
        exitCode: 1,
        lines: [...result.errors, ...result.warnings].map(formatCompileIssue),
      };
    }
    return {
      exitCode: 0,
      lines: [
        `OK ${result.packId ?? dir} (pack-v3 source, ${release ? "release" : "dev"})`,
        ...result.warnings.map(formatCompileIssue),
      ],
    };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
};

/**
 * Lints one folder: a Source Pack is compiled, a runtime pack is read. With no folder, the
 * fixture story. `release` compiles a source in release mode (no drafts, every file present).
 */
export const lintPath = async (
  dir: string | undefined,
  cwd: string,
  release = false,
): Promise<LintReport> => {
  const resolved = dir ? resolveLintDir(dir, cwd) : join(FIXTURE_SOURCE_DIR, "story");
  if (existsSync(join(resolved, MANIFEST_FILE))) {
    const { pack, issues } = readCompiledPack(resolved, basename(resolved));
    if (!pack || issues.length > 0) {
      return { exitCode: 1, lines: formatPackIssues(issues) };
    }
    return { exitCode: 0, lines: [`OK ${pack.id} (compiled ${pack.kind} pack)`] };
  }
  if (existsSync(join(resolved, SOURCE_FILE))) return lintSource(resolved, release);
  if (existsSync(join(resolved, "pack.yaml"))) {
    return {
      exitCode: 1,
      lines: [
        `${resolved}: a pack-v2 pack.yaml. Bloodtower loads only compiled pack-v3 packs; port it in Gamefoundry.`,
      ],
    };
  }
  return { exitCode: 1, lines: [`${resolved}: no ${SOURCE_FILE} or ${MANIFEST_FILE} here.`] };
};

/** `pack:lint --all`: compiles the `packs/fixture` set (base, then the story) in release mode. */
export const lintBuildSet = async (): Promise<LintReport> => {
  const outDir = mkdtempSync(join(tmpdir(), "bloodtower-pack-lint-"));
  try {
    const warnings = await compileFixturePacks(outDir);
    return {
      exitCode: 0,
      lines: [
        `OK packs/fixture (${FIXTURE_PACKS.map((pack) => pack.id).join(", ")}) compiled in release mode`,
        ...warnings.map(formatCompileIssue),
      ],
    };
  } catch (error) {
    if (error instanceof FixtureCompileError) {
      return { exitCode: 1, lines: error.issues.map(formatCompileIssue) };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { exitCode: 1, lines: [`pack-lint: ${message}`] };
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
};

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const all = args.includes("--all");
  const release = args.includes("--release");
  const rest = args.filter((arg) => arg !== "--release" && arg !== "--all");
  if ((all && (rest.length > 0 || release)) || (!all && rest.length > 1)) {
    console.error("Usage: pack:lint [dir] [--release] | pack:lint --all");
    process.exit(2);
  }
  const report = all ? await lintBuildSet() : await lintPath(rest[0], process.cwd(), release);
  const write = report.exitCode === 0 ? console.log : console.error;
  for (const line of report.lines) write(line);
  process.exit(report.exitCode);
}
