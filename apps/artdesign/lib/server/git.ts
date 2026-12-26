// The one place ArtDesign runs git for getting and publishing packs (#1358). Server-only.
import { spawn } from "node:child_process";
import { errorText } from "../errors.ts";

/** Git's variables for one repository, as a hook or another git sets them (`git rev-parse --local-env-vars`). */
const LOCAL =
  "GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_CONFIG GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT GIT_OBJECT_DIRECTORY GIT_DIR GIT_WORK_TREE GIT_IMPLICIT_WORK_TREE GIT_GRAFT_FILE GIT_INDEX_FILE GIT_NO_REPLACE_OBJECTS GIT_REPLACE_REF_BASE GIT_PREFIX GIT_SHALLOW_FILE GIT_COMMON_DIR".split(
    " ",
  );

export class GitError extends Error {
  readonly exit: number | null;
  /** Git's own words, without a password in an address. */
  readonly output: string;
  readonly timedOut: boolean;
  constructor(command: string, exit: number | null, output: string, timedOut: boolean) {
    const said = output.replace(/(\w+:\/\/)[^/\s@]+@/g, "$1").trim();
    super(`git ${command}: ${timedOut ? "took too long. " : ""}${said || `exit ${exit}`}`);
    this.name = "GitError";
    this.exit = exit;
    this.output = said;
    this.timedOut = timedOut;
  }
}

export type GitOptions = {
  input?: string | Buffer | undefined;
  env?: Record<string, string> | undefined;
  /** Only for a command that cannot leave the folder half written. */
  timeout?: number | undefined;
  /** Told the process id as soon as there is one. */
  started?: ((pid: number) => void) | undefined;
};

/** Give up on a connection with no progress, not on a long download. */
export const NETWORK = [
  ...["-c", "http.lowSpeedLimit=1", "-c", "http.lowSpeedTime=20"],
  ...["-c", "lfs.activitytimeout=20", "-c", "lfs.dialtimeout=20"],
];

export function gitBytes(
  dir: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<Buffer> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of LOCAL) delete env[name];
  Object.assign(env, { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C" });
  Object.assign(env, options.env);
  const name = args.find((arg, at) => !arg.startsWith("-") && args[at - 1] !== "-c") ?? "";
  return new Promise((done, fail) => {
    const child = spawn("git", ["-C", dir, ...args], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
      // A group of its own, so that a time limit also ends the ssh or the git-lfs it waits for.
      detached: options.timeout !== undefined,
    });
    if (child.pid !== undefined) options.started?.(child.pid);
    const out: Buffer[] = [];
    let said = "";
    let late = false;
    const timer = options.timeout
      ? setTimeout(() => {
          late = true;
          try {
            if (child.pid !== undefined) process.kill(-child.pid);
          } catch (error) {
            // It ended in this moment, and `close` says how.
            console.error(`[GF_SYNC] stop git ${name}: ${errorText(error)}`);
          }
        }, options.timeout)
      : undefined;
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      said += chunk.toString();
    });
    // Git may leave before it has read everything. Its exit says why.
    child.stdin.on("error", (error) => {
      said += `\n${errorText(error)}`;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      fail(new GitError(name, null, errorText(error), false));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return done(Buffer.concat(out));
      const words = `${said}\n${Buffer.concat(out).toString("utf8").slice(0, 4000)}`;
      fail(new GitError(name, code, words, late));
    });
    child.stdin.end(options.input);
  });
}

export const git = async (
  dir: string,
  args: readonly string[],
  options?: GitOptions,
): Promise<string> => (await gitBytes(dir, args, options)).toString("utf8").replace(/\n$/, "");

/** The answer, or undefined when git says no. For questions where "no" is an answer. */
export const gitAsk = async (dir: string, args: readonly string[]): Promise<string | undefined> => {
  try {
    return await git(dir, args);
  } catch (error) {
    if (error instanceof GitError && error.exit !== null) return undefined;
    throw error;
  }
};

export const parts = (text: string): string[] => text.split("\0").filter((part) => part !== "");
