// `pnpm beat show|add|check` (#1315): one beat of a Source Pack folder, from a terminal.
import { resolve } from "node:path";
import { type AtomicKind, atomicKindSchema } from "../../assets.ts";
import type { CompileIssue } from "../../compiler/issues.ts";
import { errorText, loadStudioPack, STUDIO_CODE, StudioError } from "../pack.ts";
import { type AddLayer, addPiece } from "./add.ts";
import { checkBeat } from "./check.ts";
import { draftGuard } from "./draft-guard.ts";
import { beatIds, beatText, reportBeat } from "./report.ts";

export interface BeatIo {
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
}

export const BEAT_USAGE = `Usage: pnpm beat <command> <pack folder> …  (a story also needs --base <folder>)
  show  <pack> [beat] [--json]
        What a beat says, plays and still needs. Without a beat: every beat.
  add   <pack> <asset id> --file <file> [--kind <kind>] [--final]
        [--layer "<file>;name=Road;ground=0.5:0.04:0.26"]  (3 or 4, back to front; or travel=, foot=, drift=)
        [--mask-of <painting>] [--beat <beat> [--at 3s] [--for 2s] [--row 1] [--caption <asset id>]]
        Copy a file in as a draft take, and place it at its measured length.
  check <pack> [beat] [--since <commit or folder>] [--json]
        The compiler's rules on the beat. --since also refuses new media with no status.
  shots <pack> <beat> [--at 0s,3.5s] [--out <folder>] [--size 1280x720]
        Pictures of the beat at chosen moments, and one sheet of them in order.
`;

const usage = (message: string) => new StudioError(STUDIO_CODE.usage, `${message}\n${BEAT_USAGE}`);

export interface BeatArgs {
  positional: string[];
  /** The last value of each flag, and every value of one that may come again. */
  value: (flag: string) => string | undefined;
  values: (flag: string) => string[];
  has: (flag: string) => boolean;
}

/** Read arguments, refusing any flag that is not named here. */
export function beatArgs(
  argv: readonly string[],
  valued: readonly string[],
  switches: readonly string[],
): BeatArgs {
  const positional: string[] = [];
  const values = new Map<string, string[]>();
  const on = new Set<string>();
  const rest = argv.filter((arg) => arg !== "--");
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] as string;
    const flag = valued.find((name) => arg === name || arg.startsWith(`${name}=`));
    if (flag !== undefined) {
      const value = arg === flag ? rest[++i] : arg.slice(flag.length + 1);
      if (value === undefined || value === "") throw usage(`${flag} needs a value.`);
      values.set(flag, [...(values.get(flag) ?? []), value]);
    } else if (switches.includes(arg)) on.add(arg);
    else if (arg.startsWith("-")) throw usage(`unknown option ${arg}.`);
    else positional.push(arg);
  }
  return {
    positional,
    value: (flag) => values.get(flag)?.at(-1),
    values: (flag) => values.get(flag) ?? [],
    has: (flag) => on.has(flag),
  };
}

/** `3s`, `1.5s` or `400ms`. A bare number could be either, so it is refused. */
export function parseMs(text: string, flag: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(text.trim());
  if (match === null) throw usage(`${flag} is a time such as 3s, 1.5s or 400ms, not "${text}".`);
  return Math.round(Number(match[1]) * (match[2] === "s" ? 1000 : 1));
}

function parseLayer(text: string, cwd: string): AddLayer {
  const [file = "", ...fields] = text.split(";");
  const layer: AddLayer = { file: resolve(cwd, file), name: "" };
  const number = (name: string, value: string): number => {
    const parsed = Number(value);
    if (value === "" || !Number.isFinite(parsed)) throw usage(`${name}=${value} is not a number.`);
    return parsed;
  };
  for (const field of fields) {
    const at = field.indexOf("=");
    const [name, value] = [field.slice(0, at).trim(), field.slice(at + 1).trim()];
    if (name === "name") layer.name = value;
    else if (name === "travel" || name === "drift" || name === "foot") {
      layer[name] = number(name, value);
    } else if (name === "ground") {
      const [top, far, near, ...more] = value.split(":").map((part) => number("ground", part));
      if (top === undefined || far === undefined || near === undefined || more.length > 0) {
        throw usage("ground is <top>:<far>:<near>, such as 0.5:0.04:0.26.");
      }
      layer.ground = { top, far, near };
    } else throw usage(`a layer has no "${field}".`);
  }
  if (file === "" || layer.name === "") throw usage(`--layer "${text}" needs a file and a name.`);
  return layer;
}

const issueLine = (item: CompileIssue) => `${item.severity}  ${item.path}  ${item.message}\n`;

async function run(argv: readonly string[], io: BeatIo): Promise<number> {
  const [command, ...rest] = argv;
  const open = (args: BeatArgs) => {
    const [dir] = args.positional;
    if (dir === undefined) throw usage("a pack folder is needed.");
    const base = args.value("--base");
    return loadStudioPack(resolve(io.cwd, dir), {
      baseDir: base === undefined ? undefined : resolve(io.cwd, base),
    });
  };
  const count = (args: BeatArgs, most: number) => {
    if (args.positional.length > most) throw usage(`"${args.positional[most]}" is one too many.`);
  };

  if (command === "show") {
    const args = beatArgs(rest, ["--base"], ["--json"]);
    count(args, 2);
    const pack = await open(args);
    const [, beat] = args.positional;
    const ids = beat === undefined ? beatIds(pack) : [beat];
    const reports = await Promise.all(ids.map((id) => reportBeat(pack, id)));
    if (args.has("--json")) {
      io.out(`${JSON.stringify(beat === undefined ? reports : reports[0], null, 2)}\n`);
    } else {
      io.out(reports.map(beatText).join("\n") || `${pack.source.id} has no beats.\n`);
    }
    return 0;
  }

  if (command === "add") {
    const args = beatArgs(
      rest,
      [
        "--base",
        "--file",
        "--kind",
        "--layer",
        "--mask-of",
        "--beat",
        "--at",
        "--for",
        "--row",
        "--caption",
      ],
      ["--final", "--json"],
    );
    count(args, 2);
    const [, id] = args.positional;
    if (id === undefined) throw usage("an asset id is needed.");
    const kindText = args.value("--kind");
    const kind = kindText === undefined ? undefined : atomicKindSchema.safeParse(kindText);
    if (kind?.success === false) {
      throw usage(`--kind is ${atomicKindSchema.options.join(", ")}, not "${kindText}".`);
    }
    const beat = args.value("--beat");
    const placing = ["--at", "--for", "--row", "--caption"].find(
      (flag) => args.value(flag) !== undefined,
    );
    if (beat === undefined && placing !== undefined) throw usage(`${placing} also needs --beat.`);
    const time = (flag: string) => {
      const text = args.value(flag);
      return text === undefined ? undefined : parseMs(text, flag);
    };
    const rowText = args.value("--row");
    if (rowText !== undefined && !/^\d+$/.test(rowText)) throw usage("--row is a whole number.");
    const file = args.value("--file");
    const layers = args.values("--layer").map((text) => parseLayer(text, io.cwd));
    const result = await addPiece(await open(args), {
      id,
      file: file === undefined ? undefined : resolve(io.cwd, file),
      layers: layers.length === 0 ? undefined : layers,
      kind: kind?.data as AtomicKind | undefined,
      maskOf: args.value("--mask-of"),
      final: args.has("--final"),
      place:
        beat === undefined
          ? undefined
          : {
              beat,
              atMs: time("--at"),
              forMs: time("--for"),
              row: rowText === undefined ? undefined : Number(rowText),
              caption: args.value("--caption"),
            },
    });
    if (args.has("--json")) {
      io.out(`${JSON.stringify(result, null, 2)}\n`);
      return 0;
    }
    const { size, durationMs, clip } = result;
    const measured =
      size !== undefined
        ? `, ${size.width} × ${size.height}`
        : durationMs !== undefined
          ? `, ${durationMs / 1000} s`
          : "";
    io.out(`draft  ${result.id} (${result.kind}${measured}): ${result.files.join(", ")}\n`);
    if (result.rejected.length > 0) io.out(`kept in rejects: ${result.rejected.join(", ")}\n`);
    if (result.masks.length > 0) {
      io.out(`its masks were cut from the old one and need remaking: ${result.masks.join(", ")}\n`);
    }
    if (clip !== undefined) {
      io.out(
        `on ${clip.timeline}: ${clip.track} clip ${clip.id}, from ${clip.startMs / 1000} s for ${clip.durationMs / 1000} s\n`,
      );
    }
    return 0;
  }

  if (command === "check") {
    const args = beatArgs(rest, ["--base", "--since"], ["--json"]);
    count(args, 2);
    const pack = await open(args);
    const found = await checkBeat(pack, args.positional[1]);
    const since = args.value("--since");
    const guard = since === undefined ? undefined : await draftGuard(pack.dir, since, io.cwd);
    const failed = found.errors.length > 0 || (guard?.refused.length ?? 0) > 0;
    if (args.has("--json")) {
      io.out(`${JSON.stringify({ ok: !failed, ...found, ...guard }, null, 2)}\n`);
      return failed ? 1 : 0;
    }
    for (const item of [...found.errors, ...found.warnings]) io.out(issueLine(item));
    for (const item of guard?.refused ?? []) io.out(`error  assets.${item.id}  ${item.message}\n`);
    for (const item of guard?.finals ?? []) io.out(`final  assets.${item.id}  ${item.message}\n`);
    const errors = found.errors.length + (guard?.refused.length ?? 0);
    io.out(`${errors} errors, ${found.warnings.length} warnings\n`);
    return failed ? 1 : 0;
  }
  throw usage(command === undefined ? "a command is needed." : `unknown command ${command}.`);
}

/** Run one command. Returns the exit code: 1 for a problem, 2 for a usage error. */
export async function runBeat(argv: readonly string[], io: BeatIo): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    if (!(error instanceof StudioError)) {
      io.err(`beat: ${errorText(error)}\n`);
      return 1;
    }
    io.err(`${error.code}: ${error.message}\n`);
    return error.code === STUDIO_CODE.usage ? 2 : 1;
  }
}
