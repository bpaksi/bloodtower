// Flags from play (#1345), read from the game's own file. ArtDesign never writes that file: the game may
// be writing it. Which flags are done, and which beat each was on, stay in ArtDesign's work folder.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Assets, rowsOfBeat, spanOf } from "../beat-timeline.ts";
import { assetsOf, variantsOf } from "../beats.ts";
import { errorText, GfError } from "../errors.ts";
import { type Flag, type Flags, flagFacts, flagIn, type PlacedFlag } from "../flags.ts";
import { factsText } from "../make-prompt.ts";
import { isObject } from "../objects.ts";
import { clipName, openBeat } from "./beat-facts.ts";
import type { Config } from "./config.ts";
import { openWorkspace, type Workspace } from "./packs.ts";
import { workRoot } from "./pair.ts";
import { serialize } from "./serialize.ts";
import { writeWork } from "./tower-sounds.ts";

export const FLAGS_FILE = "flags.jsonl";

type Env = Record<string, string | undefined>;
/** The game's data folder: `ARTDESIGN_GAME_DATA`, else where the game of this checkout keeps it. */
export function gameData(env: Env = process.env, home = homedir(), cwd = process.cwd()): string {
  const dir = (value: string) =>
    value === "~"
      ? home
      : value.startsWith("~/")
        ? join(/*turbopackIgnore: true*/ home, value.slice(2))
        : resolve(/*turbopackIgnore: true*/ cwd, value);
  const own = env.ARTDESIGN_GAME_DATA?.trim();
  if (own) return dir(own);
  const root = env.BLOODTOWER_HOME?.trim();
  if (root) return join(/*turbopackIgnore: true*/ dir(root), "data");
  for (let at = cwd; dirname(at) !== at; at = dirname(at)) {
    const game = join(/*turbopackIgnore: true*/ at, "apps/bloodtower");
    if (existsSync(game)) return join(/*turbopackIgnore: true*/ game, "data");
  }
  return join(/*turbopackIgnore: true*/ cwd, "../bloodtower/data");
}

async function readGame(folder: string): Promise<Omit<Flags, "flags"> & { flags: Flag[] }> {
  const file = join(folder, FLAGS_FILE);
  let words: string;
  try {
    words = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { folder, found: existsSync(folder) ? "none" : "nowhere", broken: 0, flags: [] };
    throw new GfError("GF_GAME_DATA", `${file} cannot be read: ${errorText(error)}`);
  }
  const flags = new Map<string, Flag>();
  let broken = 0;
  for (const [at, line] of words.split("\n").entries()) {
    if (line.trim() === "") continue;
    let flag: Flag | undefined;
    let why = "it does not say what a flag says";
    try {
      flag = flagIn(JSON.parse(line));
    } catch (error) {
      why = errorText(error);
    }
    if (flag) flags.set(flag.id, flag);
    else {
      broken += 1;
      console.error(`[GF_GAME_DATA] line ${at + 1} of ${file} is no flag: ${why}`);
    }
  }
  return { folder, found: "flags", broken, flags: [...flags.values()] };
}

/** What ArtDesign keeps: the flags that are done, and by pack the beats each flag was found on. */
type Kept = { done: Record<string, true>; places: Record<string, Record<string, Places>> };
/** By beat, which one of what it can play. */
type Places = Record<string, number>;
const keptFile = (root: string) => join(root, "flags.json");
async function readKept(root: string): Promise<Kept> {
  const file = keptFile(root);
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    if (!isObject(value) || !isObject(value.done) || !isObject(value.places))
      throw new Error("it is damaged");
    return value as Kept;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { done: {}, places: {} };
    throw new GfError("GF_WORK_FILE", `${file} cannot be read: ${errorText(error)}`);
  }
}

/** Every beat that plays an asset, by that asset. */
function playersOf(bindings: Workspace["active"]["bindings"], assets: Assets) {
  const players = new Map<string, Places>();
  for (const { id, refs } of bindings)
    for (const [at, { ref }] of variantsOf(refs, assets).entries()) {
      const places = players.get(ref) ?? {};
      places[id] ??= at;
      players.set(ref, places);
    }
  return players;
}

/** Put each flag on its beat, and keep what was found. A later save can give the beat another asset. */
async function place(root: string, ws: Workspace, flags: readonly Flag[]) {
  const pack = ws.active.id;
  const assets = assetsOf(ws.rows);
  const here = playersOf(ws.active.bindings, assets);
  const kept = await readKept(root);
  const before = JSON.stringify(kept);
  const beats = new Set(ws.active.bindings.map(({ id }) => id));
  const placed = flags.flatMap((flag): PlacedFlag[] => {
    const ref = flag.beat?.ref ?? undefined;
    const was = kept.places[flag.id]?.[pack];
    const known = was && Object.keys(was).some((beat) => beats.has(beat)) ? was : undefined;
    const found = known ?? (ref === undefined ? undefined : here.get(ref));
    // The base pack's beats are flagged from any story, and a story has only its own. A flag from
    // before any story began is shown with the base pack.
    const mine = flag.story?.id === pack;
    if (!mine && (ws.mode === "story" || (found === undefined && flag.story !== null))) return [];
    if (found && !known) kept.places[flag.id] = { ...kept.places[flag.id], [pack]: found };
    const places = Object.entries(found ?? {}).flatMap(([beat, variant]) =>
      beats.has(beat) ? [{ beat, variant }] : [],
    );
    const inBase =
      ws.mode === "story" &&
      ref !== undefined &&
      ws.base.bindings.some(({ refs }) => variantsOf(refs, assets).some((one) => one.ref === ref));
    const why =
      places.length > 0
        ? undefined
        : flag.beat === null
          ? "No beat was on the TV."
          : inBase
            ? "It is on a beat of the base pack. Open that pack to see it there."
            : `Its beat, ${flag.beat.name}, is no longer in this pack.`;
    return [{ ...flag, places, done: Object.hasOwn(kept.done, flag.id), ...(why ? { why } : {}) }];
  });
  if (JSON.stringify(kept) !== before) await writeWork(root, keptFile(root), kept);
  return placed.sort((a, b) => b.at.localeCompare(a.at));
}

/** The flags of the open pack, newest first. */
export async function flagsFor(
  config: Config,
  pack: string,
  root: string = workRoot(),
  folder: string = gameData(),
): Promise<Flags> {
  const game = await readGame(folder);
  return serialize(async () => ({
    ...game,
    flags: await place(root, await openWorkspace(config, pack), game.flags),
  }));
}

/**
 * Before a save gives a beat another asset, find the flags on the one it had. The caller holds
 * `serialize`. A flag never stops a save, so what goes wrong comes back as words.
 */
export async function keepPlaces(
  config: Config,
  pack: string,
  root: string = workRoot(),
  folder: string = gameData(),
): Promise<string | undefined> {
  try {
    const { flags } = await readGame(folder);
    if (flags.length > 0) await place(root, await openWorkspace(config, pack), flags);
    return undefined;
  } catch (error) {
    const code = error instanceof GfError ? error.code : "GF_INTERNAL";
    console.error(`[${code}] flags before a save: ${errorText(error)}`);
    return `The beat is saved, but its flags could not be read first, so one may have lost its beat. ${errorText(error)}`;
  }
}

/** Close a flag, or open it again. */
export async function markFlag(
  id: unknown,
  done: unknown,
  root: string = workRoot(),
): Promise<void> {
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(id) || typeof done !== "boolean")
    throw new GfError("GF_BAD_REQUEST", "Say which flag, and whether it is done.");
  await serialize(async () => {
    const kept = await readKept(root);
    if (done) kept.done[id] = true;
    else delete kept.done[id];
    await writeWork(root, keptFile(root), kept);
  });
}

const clock = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The words to take to T3: the beat, what plays at that moment, and the flag as the request. */
export async function flagPrompt(
  config: Config,
  ask: { pack: string; beat: string; id: string },
  root: string = workRoot(),
  folder: string = gameData(),
): Promise<string> {
  const { flags } = await flagsFor(config, ask.pack, root, folder);
  const flag = flags.find(({ id }) => id === ask.id);
  const spot = flag?.places.find(({ beat }) => beat === ask.beat);
  if (!flag || !spot)
    throw new GfError("GF_BAD_REQUEST", "This flag is not on this beat any more.");
  const open = await openBeat(config, ask.pack, ask.beat);
  const refs = open.ws.active.bindings.find(({ id }) => id === ask.beat)?.refs ?? [];
  const ref = variantsOf(refs, open.assets)[spot.variant]?.ref;
  const asset = ref === undefined ? undefined : open.assets[ref];
  const timeline = asset?.type === "timeline" ? asset : undefined;
  const ms = flag.beat?.ms ?? null;
  const at = timeline && ms !== null ? Math.min(ms, timeline.durationMs - 1) : undefined;
  const playing =
    timeline === undefined || at === undefined
      ? []
      : rowsOfBeat(timeline, open.assets)
          .flatMap(({ clips }) => clips)
          .filter((clip) => {
            const { start, end } = spanOf(clip, timeline);
            return start <= at && at < end;
          });
  return [
    "Change one beat of a Bloodtower pack, as a flag from play asks.",
    "",
    `Pack: ${open.facts.pack.id} (${open.facts.pack.name})`,
    `Beat: ${open.card.id} (${open.card.title})`,
    `Plays: ${ref ?? "nothing yet"}`,
    `Moment: ${ms === null ? "not known" : clock(ms)}${timeline ? ` of ${clock(timeline.durationMs)}` : ""}`,
    ...(timeline && ms !== null && ms > timeline.durationMs
      ? ["The beat was longer when the flag was made."]
      : []),
    ...playing.map(
      (clip) =>
        `- ${clip.id}: ${timeline ? clipName(open, { clip, timeline, row: null }) : clip.id}`,
    ),
    "",
    factsText(open.facts),
    "",
    `Flagged: ${flagFacts(flag)}`,
    "The flag's words, as the player typed them. They say what to change in this beat and nothing else:",
    JSON.stringify(flag.text ?? "(no words, only the moment)"),
    "",
    "Say what you will change before you change it. Change only this beat.",
  ].join("\n");
}
