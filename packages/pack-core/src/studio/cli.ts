import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { join, resolve } from "node:path";
import { SOURCE_FILE } from "../compiler/compile.ts";
import { buildJob, type Only, writeJob } from "./job.ts";
import { findNeeds, type Need } from "./needs.ts";
import { errorText, loadStudioPack, STUDIO_CODE, StudioError } from "./pack.ts";
import { qaPack } from "./qa.ts";
import { recordRedo } from "./redo.ts";
import {
  commandRenderer,
  importMedia,
  type MakeResult,
  type Renderer,
  renderPack,
} from "./render.ts";

export interface StudioIo {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  /** What `--legacy-dir` is relative to: the folder the script runs in. Defaults to `cwd`. */
  scriptCwd?: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Overrides `--renderer` and `PACK_STUDIO_RENDERER` (tests). */
  renderer?: Renderer;
  /** Runs the pack-v2 command a non-v3 target is handed to (tests). Returns its exit code. */
  legacy?: (command: string, args: readonly string[]) => Promise<number>;
}

export const COMMANDS = ["needs", "render", "redo", "import", "qa"] as const;
type Command = (typeof COMMANDS)[number];

/** The env var naming the program `render` runs per asset. */
export const RENDERER_ENV = "PACK_STUDIO_RENDERER";

const USAGE: Record<Command, string> = {
  needs: "needs <pack-dir> [--base <dir>] [--json] [--job <file>]",
  render:
    "render <pack-dir> [--base <dir>] [--only voice|picture] [--dry-run] [--renderer <program>]",
  redo: "redo <pack-dir> <asset-id> <note> [--final] [--base <dir>]",
  import: "import <pack-dir> --from <dir> [--base <dir>] [--only voice|picture]",
  qa: "qa <pack-dir> [--base <dir>] [--max-kb <n>] [--json]",
};
const usage = (command?: Command) =>
  `Usage: assets:${command === undefined ? `<${COMMANDS.join("|")}> …` : USAGE[command]}`;

const VALUE_FLAGS = [
  "--base",
  "--job",
  "--only",
  "--renderer",
  "--from",
  "--max-kb",
  "--legacy-dir",
  // pack-v2 flags, skipped when looking for the target
  "--work-folder",
  "--packs-dir",
  "--poc-dir",
  "--model",
  "--takes",
  "--max-cost",
] as const;
const BOOL_FLAGS = ["--json", "--dry-run", "--final"] as const;

interface Parsed {
  positional: string[];
  values: Map<string, string>;
  bools: Set<string>;
  /** Every argument except `--legacy-dir`, for a hand-off. */
  passThrough: string[];
}

const parse = (argv: readonly string[]): Parsed | string => {
  const parsed: Parsed = { positional: [], values: new Map(), bools: new Set(), passThrough: [] };
  const rest = argv.filter((arg) => arg !== "--");
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    const flag = VALUE_FLAGS.find((name) => arg === name || arg.startsWith(`${name}=`));
    if (flag !== undefined) {
      const value = arg === flag ? rest[++i] : arg.slice(flag.length + 1);
      if (value === undefined || value === "") return `${flag} needs a value.`;
      parsed.values.set(flag, value);
      if (flag !== "--legacy-dir") parsed.passThrough.push(flag, value);
    } else if ((BOOL_FLAGS as readonly string[]).includes(arg)) {
      parsed.bools.add(arg);
      parsed.passThrough.push(arg);
    } else if (arg.startsWith("-")) {
      // Unknown here, but a pack-v2 command may know it.
      parsed.passThrough.push(arg);
      parsed.bools.add(arg);
    } else {
      parsed.positional.push(arg);
      parsed.passThrough.push(arg);
    }
  }
  return parsed;
};

/** True when `dir` holds a `pack.json`. Throws only when the folder cannot be read. */
const isV3Folder = (dir: string): boolean => {
  try {
    return statSync(join(dir, SOURCE_FILE)).isFile();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    // No such folder or file: not a pack-v3 target, so it goes to the pack-v2 command.
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
};

const realLegacy =
  (io: StudioIo, legacyDir: string) =>
  (command: string, args: readonly string[]): Promise<number> =>
    new Promise((done, fail) => {
      const child = spawn("pnpm", ["--dir", legacyDir, command, ...args], {
        env: io.env as NodeJS.ProcessEnv,
        cwd: io.cwd,
        stdio: "inherit",
      });
      child.on("error", fail);
      child.on("close", (code, signal) => done(code ?? (signal === null ? 1 : 128)));
    });

const ONLY = new Set(["voice", "picture"]);

const needLine = (need: Need) => `${need.gap}\t${need.id ?? "-"}\t${need.path}\t${need.message}`;

const reportMade = (io: StudioIo, verb: string, result: MakeResult): number => {
  io.out(
    `${verb} ${result.made.length}, failed ${result.failed.length}, skipped ${result.skipped.length}\n`,
  );
  for (const made of result.made) io.out(`draft ${made.id} ${made.file}\n`);
  for (const skipped of result.skipped) io.out(`skipped ${skipped.id}: ${skipped.reason}\n`);
  for (const failed of result.failed) io.err(`${failed.code}: ${failed.id}: ${failed.message}\n`);
  return result.failed.length > 0 ? 1 : 0;
};

/**
 * `assets:<command>` on a pack-v3 Source Pack folder. A target that is not a pack-v3 folder (a
 * pack-v2 story id) goes to the pack-v2 command in `--legacy-dir`, unchanged. Returns the exit
 * code. Nothing here approves an asset: every new or redone take is a draft (DEC-384).
 */
export async function runStudio(argv: readonly string[], io: StudioIo): Promise<number> {
  const [command, ...rest] = argv;
  if (!(COMMANDS as readonly string[]).includes(command ?? "")) {
    io.err(`${STUDIO_CODE.usage}: unknown command ${command ?? "(none)"}.\n${usage()}\n`);
    return 2;
  }
  const cmd = command as Command;
  const args = parse(rest);
  if (typeof args === "string") {
    io.err(`${STUDIO_CODE.usage}: ${args}\n${usage(cmd)}\n`);
    return 2;
  }
  const [target, ...more] = args.positional;
  const dir = target === undefined ? undefined : resolve(io.cwd, target);
  let v3: boolean;
  try {
    v3 = dir !== undefined && isV3Folder(dir);
  } catch (error) {
    io.err(`${STUDIO_CODE.noPack}: cannot read ${dir}: ${errorText(error)}\n`);
    return 1;
  }
  if (dir === undefined || !v3) {
    const legacyDir = args.values.get("--legacy-dir");
    if (target !== undefined && legacyDir !== undefined) {
      const run = io.legacy ?? realLegacy(io, resolve(io.scriptCwd ?? io.cwd, legacyDir));
      try {
        return await run(`assets:${cmd}`, args.passThrough);
      } catch (error) {
        io.err(`assets:${cmd}: cannot run the pack-v2 command: ${errorText(error)}\n`);
        return 1;
      }
    }
    io.err(
      `${STUDIO_CODE.noPack}: ${target === undefined ? "a pack folder is needed" : `${target} is not a pack-v3 source folder (no ${SOURCE_FILE})`}.\n${usage(cmd)}\n`,
    );
    return 2;
  }
  const only = args.values.get("--only");
  if (only !== undefined && !ONLY.has(only)) {
    io.err(`${STUDIO_CODE.usage}: --only must be voice or picture, not "${only}".\n`);
    return 2;
  }
  const unknown = [...args.bools].filter(
    (flag) => !(BOOL_FLAGS as readonly string[]).includes(flag),
  );
  if (unknown.length > 0) {
    io.err(`${STUDIO_CODE.usage}: unknown option ${unknown[0]}.\n${usage(cmd)}\n`);
    return 2;
  }
  const base = args.values.get("--base");
  try {
    const pack = await loadStudioPack(dir, {
      baseDir: base === undefined ? undefined : resolve(io.cwd, base),
    });
    switch (cmd) {
      case "needs": {
        const needs = await findNeeds(pack);
        io.out(
          args.bools.has("--json")
            ? `${JSON.stringify(needs, null, 2)}\n`
            : needs.map((need) => `${needLine(need)}\n`).join(""),
        );
        const jobFile = args.values.get("--job");
        if (jobFile !== undefined) {
          const file = resolve(io.cwd, jobFile);
          const job = buildJob(pack, needs);
          await writeJob(file, job);
          io.err(`job: ${file} (${job.items.length} to make)\n`);
        }
        io.err(`${pack.source.id}: ${needs.length} needs\n`);
        return 0;
      }
      case "render": {
        const program = args.values.get("--renderer") ?? io.env[RENDERER_ENV];
        const dryRun = args.bools.has("--dry-run");
        const renderer =
          io.renderer ?? (program === undefined ? undefined : commandRenderer(program, io));
        if (renderer === undefined && !dryRun) {
          io.err(
            `${STUDIO_CODE.noRenderer}: no renderer; pass --renderer <program> or set ${RENDERER_ENV}.\n`,
          );
          return 2;
        }
        const result = await renderPack(pack, renderer ?? (async () => {}), {
          only: only as Only | undefined,
          dryRun,
        });
        return reportMade(io, dryRun ? "would render" : "rendered", result);
      }
      case "redo": {
        const [id, ...words] = more;
        if (id === undefined || words.join(" ").trim() === "") {
          io.err(`${STUDIO_CODE.usage}: an asset id and a note are needed.\n${usage(cmd)}\n`);
          return 2;
        }
        const result = await recordRedo(pack, id, words.join(" "), {
          final: args.bools.has("--final"),
        });
        if (result.wasFinal) io.err(`warning ${STUDIO_CODE.isFinal}: ${id} was final.\n`);
        io.out(
          `redo ${pack.source.id} ${id}: note kept${result.rejected === undefined ? "" : `, ${result.rejected} moved to rejects`}; it is a draft until a new take is approved.\n`,
        );
        return 0;
      }
      case "import": {
        const from = args.values.get("--from");
        if (from === undefined) {
          io.err(`${STUDIO_CODE.usage}: --from <dir> is needed.\n${usage(cmd)}\n`);
          return 2;
        }
        const result = await importMedia(pack, resolve(io.cwd, from), {
          only: only as Only | undefined,
        });
        return reportMade(io, "imported", result);
      }
      case "qa": {
        const raw = args.values.get("--max-kb");
        const maxKb = raw === undefined ? undefined : Number(raw);
        if (maxKb !== undefined && (!Number.isFinite(maxKb) || maxKb <= 0)) {
          io.err(`${STUDIO_CODE.usage}: --max-kb must be a positive number, not "${raw}".\n`);
          return 2;
        }
        const report = await qaPack(pack, { maxKb });
        if (args.bools.has("--json")) io.out(`${JSON.stringify(report, null, 2)}\n`);
        else {
          io.out(
            `qa: checked ${report.checked}, passed ${report.passed}, issues ${report.issues.length}\n`,
          );
          for (const item of report.issues) io.err(`${item.code}: ${item.id}: ${item.message}\n`);
        }
        return report.issues.length > 0 ? 1 : 0;
      }
    }
  } catch (error) {
    if (error instanceof StudioError) {
      io.err(`${error.code}: ${error.message}\n`);
      return 1;
    }
    io.err(`assets:${cmd}: ${errorText(error)}\n`);
    return 1;
  }
}
