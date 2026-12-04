import { resolve } from "node:path";
import { runStudio as defaultRunStudio } from "@asset-studio/studio";
import { buildJob, defaultPacksDir } from "../needs/build.ts";
import { CliError, resolveWorkFolder } from "../needs/deps.ts";
import { formatIssues, NeedsError } from "../needs/issues.ts";
import { writeJob } from "../needs/job.ts";
import { errorText } from "../needs/source.ts";

export type RunStudioFn = typeof defaultRunStudio;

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
  if (story !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(story)) {
    return `${story} is not a story id (lowercase kebab-case).`;
  }
  return {
    port,
    ...(story === undefined ? {} : { story }),
    ...(workFolder === undefined ? {} : { workFolder }),
    ...(packsDir === undefined ? {} : { packsDir }),
  };
};

/**
 * `assets:studio`: when a story is named, refreshes its `asset-job.json` in the work folder
 * and opens `@asset-studio/studio` on it; without a story, opens Studio on the work folder.
 */
export const runAssetStudio = async (argv: readonly string[], io: StudioIo): Promise<number> => {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.err(`${args}\n${USAGE}\n`);
    return 2;
  }
  try {
    let jobFile: string | undefined;
    let workFolder: string | undefined =
      args.workFolder === undefined ? undefined : resolve(io.cwd, args.workFolder);
    if (args.story !== undefined) {
      workFolder = resolveWorkFolder(io.env, io.cwd, args.workFolder);
      const packsDir =
        args.packsDir === undefined ? defaultPacksDir(io.env) : resolve(io.cwd, args.packsDir);
      const built = buildJob(args.story, { packsDir });
      jobFile = writeJob(workFolder, built.job);
    }
    await (io.runStudio ?? defaultRunStudio)({
      env: io.env,
      cwd: io.cwd,
      workFolder,
      job: jobFile,
      port: args.port,
      stdout: io.out,
      stderr: io.err,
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
