// `pnpm beat show|add|effect|tower|ending|check` (#1315, #1328): one beat of a Source Pack folder, from a terminal.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type AtomicKind, atomicKindSchema } from "../../assets.ts";
import type { CompileIssue } from "../../compiler/issues.ts";
import type { Ending } from "../../timeline.ts";
import type { TowerPiece } from "../../tower-piece.ts";
import { type Place, VISUAL_KINDS, type VisualKind } from "../../visual.ts";
import { errorText, loadStudioPack, STUDIO_CODE, StudioError } from "../pack.ts";
import { type AddLayer, addPiece } from "./add.ts";
import { checkBeat } from "./check.ts";
import { draftGuard } from "./draft-guard.ts";
import { addEffect, addTowerCue, setEnding } from "./living.ts";
import { beatIds, beatText, endingWords, reportBeat } from "./report.ts";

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
  effect <pack> <beat> <light|mist|fire|sparks|water|figure|bats> --picture <clip>
        [--over n] [--mask <asset id>] [--art <asset id>] [--place x:y:width:height] [--foot n]
        [--color "#6b6254"] [--strength n] [--speed n] [--every 80s] [--pass 12s] [--row n]
        [--at 3s [--for 5s]]
        Put an effect on a picture, for as long as the picture. With --at, from then until the picture ends.
  tower <pack> <beat> <cue id> --at 3s [--for 5s] [--sound n | --sequence <name> | --lights <json file>]
        Put a Tower cue on the beat. A new id needs one of the three, and is a draft. Nothing is sent to a Tower.
  ending <pack> <beat> hold | loop | go-to <beat> [--in crossfade --in-for 1s]
        What happens at the end of the beat.
  check <pack> [beat] [--since <commit or folder>] [--json]
        The compiler's rules on the beat. --since also refuses new media and Tower cues with no status.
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

/** A plain number, such as 0.5. What it may be is the pack's own rule. */
function parseNumber(text: string, flag: string): number {
  const value = Number(text);
  if (text.trim() === "" || !Number.isFinite(value)) {
    throw usage(`${flag} is a number, not "${text}".`);
  }
  return value;
}

function parsePlace(text: string): Place {
  const parts = text.split(":").map((part) => parseNumber(part, "--place"));
  const [x, y, width, height, ...more] = parts;
  if (
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    more.length > 0
  ) {
    throw usage(
      "--place is <x>:<y>:<width>:<height> as shares of the picture, such as 0.4:0.37:0.2:0.5.",
    );
  }
  return { x, y, width, height };
}

/** What a new Tower cue does, from the one flag that says so. */
async function towerPieceFrom(args: BeatArgs, cwd: string): Promise<TowerPiece | undefined> {
  const given = ["--sound", "--sequence", "--lights"].filter((flag) => args.value(flag));
  if (given.length > 1)
    throw usage(`a cue does one thing, so not ${given.join(" and ")} together.`);
  const sound = args.value("--sound");
  if (sound !== undefined) return { kind: "sound", sound: parseNumber(sound, "--sound") };
  // The names are checked where the cue is made, by the pack's own rule.
  const sequence = args.value("--sequence");
  if (sequence !== undefined) return { kind: "lights", sequence } as TowerPiece;
  const file = args.value("--lights");
  if (file === undefined) return undefined;
  try {
    return { kind: "lights", lights: JSON.parse(await readFile(resolve(cwd, file), "utf8")) };
  } catch (error) {
    throw usage(`cannot read the lights in ${file}: ${errorText(error)}`);
  }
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

  const timeOf = (args: BeatArgs, flag: string) => {
    const text = args.value(flag);
    return text === undefined ? undefined : parseMs(text, flag);
  };
  const say = (args: BeatArgs, result: unknown, text: string) =>
    io.out(args.has("--json") ? `${JSON.stringify(result, null, 2)}\n` : `${text}\n`);
  const span = (one: { startMs?: number | undefined; durationMs?: number | undefined }) =>
    one.startMs === undefined
      ? "as long as its picture"
      : `from ${one.startMs / 1000} s for ${Number(one.durationMs) / 1000} s`;

  if (command === "effect") {
    const numbers = ["--over", "--foot", "--strength", "--speed", "--row"];
    const times = ["--every", "--pass", "--at", "--for"];
    const args = beatArgs(
      rest,
      ["--base", "--picture", "--mask", "--art", "--place", "--color", ...numbers, ...times],
      ["--json"],
    );
    count(args, 3);
    const [, beat, kind] = args.positional;
    if (beat === undefined || kind === undefined) throw usage("a beat and an effect are needed.");
    if (!(VISUAL_KINDS as readonly string[]).includes(kind)) {
      throw usage(`an effect is ${VISUAL_KINDS.join(", ")}, not "${kind}".`);
    }
    const picture = args.value("--picture");
    if (picture === undefined) throw usage("say which picture clip it is on with --picture.");
    const number = (flag: string) => {
      const text = args.value(flag);
      return text === undefined ? undefined : parseNumber(text, flag);
    };
    const place = args.value("--place");
    const result = await addEffect(await open(args), {
      beat,
      kind: kind as VisualKind,
      picture,
      over: number("--over"),
      mask: args.value("--mask"),
      art: args.value("--art"),
      place: place === undefined ? undefined : parsePlace(place),
      foot: number("--foot"),
      color: args.value("--color"),
      strength: number("--strength"),
      speed: number("--speed"),
      everyMs: timeOf(args, "--every"),
      passMs: timeOf(args, "--pass"),
      startMs: timeOf(args, "--at"),
      forMs: timeOf(args, "--for"),
      row: number("--row"),
    });
    const name = result.id === kind ? kind : `${result.id} (${kind})`;
    const row = result.row === 0 ? "" : `, row ${result.row}`;
    say(args, result, `on ${result.timeline}: ${name} on ${picture}, ${span(result)}${row}`);
    return 0;
  }

  if (command === "tower") {
    const args = beatArgs(
      rest,
      ["--base", "--at", "--for", "--sound", "--sequence", "--lights"],
      ["--json"],
    );
    count(args, 3);
    const [, beat, cue] = args.positional;
    if (beat === undefined || cue === undefined) throw usage("a beat and a cue id are needed.");
    const startMs = timeOf(args, "--at");
    if (startMs === undefined) throw usage("say when it starts with --at.");
    const result = await addTowerCue(await open(args), {
      beat,
      cue,
      piece: await towerPieceFrom(args, io.cwd),
      startMs,
      forMs: timeOf(args, "--for"),
    });
    const made = result.made ? `draft  ${cue}: ${result.what}\n` : "";
    say(
      args,
      result,
      `${made}on ${result.timeline}: ${result.id}, ${result.what}, ${span(result)}. Nothing was sent to a Tower.`,
    );
    return 0;
  }

  if (command === "ending") {
    const args = beatArgs(rest, ["--base", "--in", "--in-for"], ["--json"]);
    const [, beat, kind, to] = args.positional;
    count(args, 4);
    if (beat === undefined || kind === undefined) throw usage("a beat and an ending are needed.");
    if (kind !== "hold" && kind !== "loop" && kind !== "go-to") {
      throw usage(`an ending is hold, loop or go-to, not "${kind}".`);
    }
    const transition = args.value("--in");
    const inMs = timeOf(args, "--in-for");
    if (transition === undefined && inMs !== undefined) throw usage("--in-for also needs --in.");
    const result = await setEnding(await open(args), {
      beat,
      kind: kind satisfies Ending["kind"],
      to,
      in: transition === undefined ? undefined : { kind: transition, durationMs: inMs },
    });
    say(
      args,
      result,
      `${result.timeline} ${endingWords(result.ending)}. Before, it ${endingWords(result.before)}.`,
    );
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
