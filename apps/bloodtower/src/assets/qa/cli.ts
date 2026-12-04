import { resolve } from "node:path";
import { qaJob as defaultQaJob } from "@asset-studio/cli";
import { buildJob, defaultPacksDir } from "../needs/build.ts";
import { CliError, resolveWorkFolder } from "../needs/deps.ts";
import { formatIssues, NeedsError } from "../needs/issues.ts";
import { workPathsFor, writeJob } from "../needs/job.ts";
import { errorText } from "../needs/source.ts";

export type QaJobFn = typeof defaultQaJob;

export interface QaIo {
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** Defaults to `@asset-studio/cli`'s `qaJob`. */
  qaJob?: QaJobFn;
}

const USAGE =
  "Usage: assets:qa <story> [--drafts] [--max-kb <n>] [--json] [--work-folder <dir>] [--packs-dir <dir>]";

interface Args {
  story: string;
  drafts: boolean;
  maxKb?: number;
  json: boolean;
  workFolder?: string;
  packsDir?: string;
}

const parseArgs = (argv: readonly string[]): Args | string => {
  let story: string | undefined;
  let drafts = false;
  let maxKb: number | undefined;
  let json = false;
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
    if (arg === "--drafts") drafts = true;
    else if (arg === "--json") json = true;
    else if (named("--max-kb")) {
      const raw = value("--max-kb");
      if (raw === undefined) return "--max-kb needs a positive number.";
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) {
        return `--max-kb must be a positive number, not "${raw}".`;
      }
      maxKb = n;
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
  if (story === undefined) return "A story is needed.";
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(story)) {
    return `${story} is not a story id (lowercase kebab-case).`;
  }
  return {
    story,
    drafts,
    json,
    ...(maxKb === undefined ? {} : { maxKb }),
    ...(workFolder === undefined ? {} : { workFolder }),
    ...(packsDir === undefined ? {} : { packsDir }),
  };
};

/**
 * `assets:qa`: refreshes the story's `asset-job.json` and runs `@asset-studio/cli`'s `qaJob` on it.
 */
export const runQa = async (argv: readonly string[], io: QaIo): Promise<number> => {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.err(`${args}\n${USAGE}\n`);
    return 2;
  }
  try {
    const workFolder = resolveWorkFolder(io.env, io.cwd, args.workFolder);
    const packsDir =
      args.packsDir === undefined ? defaultPacksDir(io.env) : resolve(io.cwd, args.packsDir);
    const built = buildJob(args.story, { packsDir });
    writeJob(workFolder, built.job);
    const paths = workPathsFor(workFolder, args.story);

    const report = await (io.qaJob ?? defaultQaJob)(built.job, paths, {
      drafts: args.drafts,
      ...(args.maxKb === undefined ? {} : { maxImageKb: args.maxKb }),
    });

    if (args.json) {
      io.out(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      io.out(
        `qa: checked ${report.checked}, passed ${report.passed}, issues ${report.issues.length}\n`,
      );
      for (const issue of report.issues) {
        io.err(`${issue.code}: ${issue.id}: ${issue.message}\n`);
      }
    }
    return report.issues.length > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof NeedsError) {
      io.err(`${formatIssues(error.issues).join("\n")}\n`);
      return 1;
    }
    if (error instanceof CliError) {
      io.err(`${[`error ${error.code}: ${error.message}`, ...error.extraLines].join("\n")}\n`);
      return error.exitCode;
    }
    io.err(`assets:qa: ${errorText(error)}\n`);
    return 1;
  }
};
