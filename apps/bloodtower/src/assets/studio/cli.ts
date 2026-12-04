import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { runStudio as defaultRunStudio } from "@asset-studio/studio";
import { buildJob, defaultPacksDir } from "../needs/build.ts";
import { CliError, resolveWorkFolder } from "../needs/deps.ts";
import { formatIssues, NeedsError } from "../needs/issues.ts";
import { jobPath, writeJob } from "../needs/job.ts";
import { errorText } from "../needs/source.ts";
import { runPack } from "../pack/cli.ts";

export interface StudioPackSummary {
  id: string;
  label?: string;
  jobPath?: string;
  packDir?: string;
  description?: string;
}

export interface StudioActionResult {
  ok: boolean;
  summary: string;
  lines?: string[];
  data?: unknown;
}

export interface StudioHost {
  listPacks?: () => Promise<StudioPackSummary[]> | StudioPackSummary[];
  preparePack?: (
    storyId: string,
  ) => Promise<{ jobPath: string; summary?: string; lines?: string[] }>;
  packStory?: (storyId: string, options: { drafts?: boolean }) => Promise<StudioActionResult>;
}

export type RunStudioOptions = Parameters<typeof defaultRunStudio>[0] & {
  host?: StudioHost;
};

export type RunStudioFn = (options: RunStudioOptions) => Promise<void>;

export interface StudioIo {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Defaults to `@asset-studio/studio`'s `runStudio`. */
  runStudio?: RunStudioFn;
}

const USAGE =
  "Usage: assets:studio [<story>] [--port <n>] [--work-folder <dir>] [--packs-dir <dir>]";

const STORY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface Args {
  story?: string;
  port: number;
  workFolder?: string;
  packsDir?: string;
}

const parseArgs = (argv: readonly string[]): Args | string => {
  let story: string | undefined;
  let port = 0;
  let workFolder: string | undefined;
  let packsDir: string | undefined;
  const rest = argv.filter((arg) => arg !== "--");
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    const value = (name: string): string | undefined => {
      if (arg === name) return rest[++i];
      return arg.slice(name.length + 1);
    };
    const named = (name: string) => arg === name || arg.startsWith(`${name}=`);
    if (named("--port")) {
      const raw = value("--port");
      if (raw === undefined) return "--port needs a number from 0 to 65535.";
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        return `--port needs a number from 0 to 65535, not "${raw}".`;
      }
      port = n;
    } else if (named("--work-folder")) {
      workFolder = value("--work-folder");
      if (workFolder === undefined) return "--work-folder needs a path.";
    } else if (named("--packs-dir")) {
      packsDir = value("--packs-dir");
      if (packsDir === undefined) return "--packs-dir needs a path.";
    } else if (arg.startsWith("-")) return `Unknown option ${arg}.`;
    else if (story === undefined) story = arg;
    else return `Unexpected argument ${arg}.`;
  }
  if (story !== undefined && !STORY_ID.test(story)) {
    return `${story} is not a story id (lowercase kebab-case).`;
  }
  return {
    port,
    ...(story === undefined ? {} : { story }),
    ...(workFolder === undefined ? {} : { workFolder }),
    ...(packsDir === undefined ? {} : { packsDir }),
  };
};

const buildBloodtowerHost = (packsDir: string, args: Args, io: StudioIo): StudioHost => ({
  listPacks: () => {
    if (!existsSync(packsDir)) return [];
    let resolvedWork: string | undefined;
    try {
      resolvedWork = resolveWorkFolder(io.env, io.cwd, args.workFolder);
    } catch {
      resolvedWork = undefined;
    }
    const packs: StudioPackSummary[] = [];
    for (const entry of readdirSync(packsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !STORY_ID.test(entry.name)) continue;
      const packDir = join(packsDir, entry.name);
      if (!existsSync(join(packDir, "pack.yaml"))) continue;
      const candidateJob =
        resolvedWork === undefined ? undefined : jobPath(resolvedWork, entry.name);
      packs.push({
        id: entry.name,
        label: entry.name,
        packDir,
        ...(candidateJob !== undefined && existsSync(candidateJob)
          ? { jobPath: candidateJob }
          : {}),
      });
    }
    return packs.sort((a, b) => a.id.localeCompare(b.id));
  },
  preparePack: async (storyId) => {
    const workFolder = resolveWorkFolder(io.env, io.cwd, args.workFolder);
    const built = buildJob(storyId, { packsDir });
    const file = writeJob(workFolder, built.job);
    return {
      jobPath: file,
      summary: `Refreshed asset-job.json for ${storyId}`,
      lines: [`job: ${file}`],
    };
  },
  packStory: async (storyId, options) => {
    const argv: string[] = [storyId];
    if (options.drafts === true) argv.push("--drafts");
    if (args.workFolder !== undefined) argv.push("--work-folder", args.workFolder);
    if (args.packsDir !== undefined) argv.push("--packs-dir", args.packsDir);
    const lines: string[] = [];
    const collect = (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim() !== "") lines.push(line);
      }
    };
    const code = await runPack(argv, {
      env: io.env,
      cwd: io.cwd,
      out: collect,
      err: collect,
    });
    return {
      ok: code === 0,
      summary:
        code === 0
          ? `Packed ${storyId}${options.drafts ? " (including drafts)" : ""}.`
          : `Pack failed for ${storyId} (exit ${code}).`,
      lines,
    };
  },
});

/**
 * `assets:studio`: when a story is named, refreshes its `asset-job.json` in the work folder
 * and opens `@asset-studio/studio` on it; without a story, opens Studio on the work folder.
 * Passes Bloodtower pack discovery, job refresh, and `assets:pack` hooks to the studio host.
 */
export const runAssetStudio = async (argv: readonly string[], io: StudioIo): Promise<number> => {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.err(`${args}\n${USAGE}\n`);
    return 2;
  }
  try {
    const packsDir =
      args.packsDir === undefined ? defaultPacksDir(io.env) : resolve(io.cwd, args.packsDir);
    let jobFile: string | undefined;
    let workFolder: string | undefined =
      args.workFolder === undefined ? undefined : resolve(io.cwd, args.workFolder);
    if (args.story !== undefined) {
      workFolder = resolveWorkFolder(io.env, io.cwd, args.workFolder);
      const built = buildJob(args.story, { packsDir });
      jobFile = writeJob(workFolder, built.job);
    }
    const launch: RunStudioFn =
      io.runStudio ?? ((opts) => defaultRunStudio(opts as Parameters<typeof defaultRunStudio>[0]));
    await launch({
      env: io.env,
      cwd: io.cwd,
      workFolder,
      job: jobFile,
      port: args.port,
      stdout: io.out,
      stderr: io.err,
      host: buildBloodtowerHost(packsDir, args, io),
    });
    return 0;
  } catch (error) {
    if (error instanceof NeedsError) {
      io.err(`${formatIssues(error.issues).join("\n")}\n`);
      return 1;
    }
    if (error instanceof CliError) {
      io.err(`${[`error ${error.code}: ${error.message}`, ...error.extraLines].join("\n")}\n`);
      return error.exitCode;
    }
    io.err(`assets:studio: ${errorText(error)}\n`);
    return 1;
  }
};
