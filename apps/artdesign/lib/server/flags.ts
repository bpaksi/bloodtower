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
/** By beat: the asset the flag was last on, and all the beat could play when that was last looked at. */
type Places = Record<string, { ref: string; refs: string[] }>;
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

/** What each beat can play, by beat. */
const playedBy = (bindings: Workspace["active"]["bindings"], assets: Assets) =>
  new Map(bindings.map(({ id, refs }) => [id, variantsOf(refs, assets).map(({ ref }) => ref)]));

/**
 * Where a flag stands now, to keep. The asset decides, first the one it was last on. Its place in the
 * beat counts only when nothing but that asset changed there, which is what a save under a new name
 * does. A version that was turned off is kept too: no other one takes its flags, and it may come back.
 */
function findPlaces(beats: ReadonlyMap<string, string[]>, was: Places, ref: string | undefined) {
  const found: Places = {};
  for (const [beat, old] of Object.entries(was)) {
    const refs = beats.get(beat);
    // What cannot be used is found again, and written over.
    if (refs === undefined || !Array.isArray(old?.refs)) continue;
    const at = old.refs.indexOf(old.ref);
    const renamed =
      at >= 0 &&
      refs.length === old.refs.length &&
      refs.every((one, i) => i === at || one === old.refs[i]);
    const now = [old.ref, ref, renamed ? refs[at] : undefined].find(
      (one) => one !== undefined && refs.includes(one),
    );
    found[beat] = { ref: now ?? old.ref, refs };
  }
  if (ref !== undefined && !Object.values(found).some((one) => one.refs.includes(one.ref)))
    for (const [beat, refs] of beats) if (refs.includes(ref)) found[beat] = { ref, refs };
  return found;
}

/** Put each flag on its beat, and keep what was found. A later save can give the beat another asset. */
async function place(root: string, ws: Workspace, flags: readonly Flag[]) {
  const pack = ws.active.id;
  const assets = assetsOf(ws.rows);
  const beats = playedBy(ws.active.bindings, assets);
  const kept = await readKept(root);
  const before = JSON.stringify(kept);
  const placed = flags.flatMap((flag): PlacedFlag[] => {
    const ref = flag.beat?.ref ?? undefined;
    const was = kept.places[flag.id]?.[pack] ?? {};
    const found = findPlaces(beats, was, ref);
    const places = Object.entries(found).flatMap(([beat, { ref: one, refs }]) =>
      refs.includes(one) ? [{ beat, variant: refs.indexOf(one) }] : [],
    );
    const known = Object.keys(found).length > 0;
    // The base pack's beats are flagged from any story, and a story has only its own. A flag from
    // before any story began is shown with the base pack.
    const mine = flag.story?.id === pack;
    if (!mine && (ws.mode === "story" || (!known && flag.story !== null))) return [];
    if (known) kept.places[flag.id] = { ...kept.places[flag.id], [pack]: { ...was, ...found } };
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
            : known
              ? `Its beat, ${flag.beat.name}, no longer plays the version it was on.`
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
 * Before a save gives a beat another asset, or turns one off, find the flags on the one it had. The
 * caller holds `serialize`. A flag never stops a save, so what goes wrong comes back as words.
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
    return `Saved, but the flags from play could not be read first, so one may have lost its beat. ${errorText(error)}`;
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
