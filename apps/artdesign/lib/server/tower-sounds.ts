// The Tower's sounds, read from the design's own cards at every request (#1340), so there is no second
// list to keep right. A note and a length added here stay on this Mac: the cards are the design's.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { TOWER_SOUND_COUNT } from "@dark-tower/pack-core";
import { errorText, GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import { SOUND_MAX_MS, SOUND_NOTE_MAX, type TowerSound } from "../tower-sound.ts";
import { workRoot } from "./pair.ts";
import { serialize } from "./serialize.ts";

const CARDS = "design/game-design/cards";

/** The cards of the checkout ArtDesign runs from. */
export function cardsDir(from = process.cwd()): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const found = join(/*turbopackIgnore: true*/ dir, CARDS);
    if (existsSync(found)) return found;
    if (dirname(dir) === dir)
      throw new GfError("GF_SOUND_CARDS", `The sound cards (${CARDS}) are not on this Mac.`);
  }
}

/** The value of a front matter line. The cards write plain words, or JSON-like quotes. */
const plainValue = (text: string): string => {
  const value = text.trim();
  return value.startsWith('"') ? String(JSON.parse(value)) : value;
};

/** One card as a sound. It throws when the card does not say what every card says. */
export function readCard(text: string): TowerSound {
  const [, front, body] =
    /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n")) ?? [];
  if (front === undefined || body === undefined) throw new Error("it has no front matter");
  const field = (name: string) => {
    const found = new RegExp(`^${name}:[ \\t]*(\\S.*)$`, "m").exec(front)?.[1];
    return found === undefined ? undefined : plainValue(found);
  };
  // Only what is indented under `feel:`.
  const feel = /^feel:[ \t]*\n((?:[ \t]+.*(?:\n|$))+)/m.exec(front)?.[1] ?? "";
  const felt = (name: string) => {
    const found = new RegExp(`^[ \\t]+${name}:[ \\t]*(\\S.*)$`, "m").exec(feel)?.[1];
    return found === undefined ? undefined : plainValue(found);
  };
  const [, name, number] = /^(.*?)\s*\(sound (\d+)\)$/.exec(field("title") ?? "") ?? [];
  const [, said, group] = /^Tower sound #(\d+), category (.+?)\.(?=\s|$)/m.exec(body) ?? [];
  if (!name || !group || number !== said) throw new Error("it does not say which sound it is");
  const heard = /\*\*AI listen, not approved[^*]*\*\*\s*([\s\S]+?)(?:\n\n|\s*$)/.exec(body)?.[1];
  const [, aiTone, description] =
    /^tone (\w+), confidence \w+\.\s*([\s\S]*)$/.exec(heard ?? "") ?? [];
  const ms = felt("lengthMs");
  const lengthMs = ms === undefined ? undefined : Number(ms);
  if (lengthMs !== undefined && !(Number.isInteger(lengthMs) && lengthMs > 0))
    throw new Error("its length is not a number of milliseconds");
  return {
    number: Number(number),
    name,
    group: group.replace(/^is \*\*"(.+)"\*\*.*$/s, "$1"),
    tone: felt("tone") ?? (aiTone && `${aiTone}, by an AI`),
    soundsLike: felt("soundsLike"),
    heard: (description || heard)?.trim(),
    lengthMs,
  };
}

type Mine = Record<string, { note?: string; lengthMs?: number }>;
const mineFile = (root: string) => join(root, "tower-sounds.json");

const isLength = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 100 && Number(value) <= SOUND_MAX_MS;

/** What was added on this Mac. A file that cannot be read is an error: a save would replace it. */
async function readMine(root: string): Promise<Mine> {
  let text: string;
  try {
    text = await readFile(mineFile(root), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new GfError("GF_WORK_FILE", `Your sound notes cannot be read: ${errorText(error)}`);
  }
  try {
    const all: unknown = JSON.parse(text);
    if (!isObject(all)) throw new Error("it is not a list of notes");
    return Object.fromEntries(
      Object.entries(all).map(([number, own]) => {
        const { note, lengthMs } = isObject(own) ? own : {};
        if (
          (note !== undefined && typeof note !== "string") ||
          (lengthMs !== undefined && !isLength(lengthMs))
        )
          throw new Error(`the note of sound ${number} is damaged`);
        return [number, { ...(note ? { note } : {}), ...(lengthMs ? { lengthMs } : {}) }];
      }),
    );
  } catch (error) {
    throw new GfError(
      "GF_WORK_FILE",
      `Your sound notes in ${mineFile(root)} cannot be read: ${errorText(error)}`,
    );
  }
}

/** Every sound the Tower has. One card that cannot be read is an error, never a shorter list. */
export async function towerSounds(
  dir: string = cardsDir(),
  root: string = workRoot(),
): Promise<TowerSound[]> {
  const mine = await readMine(root);
  let files: string[];
  try {
    files = (await readdir(dir)).filter((name) => /^SND-\d+\.md$/.test(name));
  } catch (error) {
    throw new GfError("GF_SOUND_CARDS", `The sound cards cannot be read: ${errorText(error)}`);
  }
  const sounds = await Promise.all(
    files.map(async (name) => {
      try {
        const sound = readCard(await readFile(join(dir, name), "utf8"));
        const own = mine[String(sound.number)];
        return own ? { ...sound, mine: own } : sound;
      } catch (error) {
        throw new GfError("GF_SOUND_CARDS", `${name} cannot be read: ${errorText(error)}.`);
      }
    }),
  );
  sounds.sort((a, b) => a.number - b.number);
  if (sounds.length !== TOWER_SOUND_COUNT || sounds.some(({ number }, i) => number !== i + 1))
    throw new GfError(
      "GF_SOUND_CARDS",
      `The Tower has ${TOWER_SOUND_COUNT} sounds, and the cards do not name each of them once.`,
    );
  return sounds;
}

/** Keep a note and a length for a sound. Empty ones are taken away. */
export async function noteSound(
  body: { number: unknown; note: unknown; lengthMs: unknown },
  root: string = workRoot(),
): Promise<void> {
  const { number, note, lengthMs } = body;
  if (!Number.isInteger(number) || Number(number) < 1 || Number(number) > TOWER_SOUND_COUNT)
    throw new GfError("GF_BAD_REQUEST", "The Tower has no such sound.");
  if (typeof note !== "string" || note.length > SOUND_NOTE_MAX)
    throw new GfError("GF_BAD_REQUEST", `A note is at most ${SOUND_NOTE_MAX} letters long.`);
  if (lengthMs !== null && !isLength(lengthMs))
    throw new GfError(
      "GF_BAD_REQUEST",
      `A length is from 0.1 to ${SOUND_MAX_MS / 1000} seconds, or nothing.`,
    );
  await serialize(async () => {
    const all = await readMine(root);
    const own = {
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(lengthMs === null ? {} : { lengthMs }),
    };
    if (Object.keys(own).length === 0) delete all[String(number)];
    else all[String(number)] = own;
    await writeWork(root, mineFile(root), all);
  });
}

/** Write one of ArtDesign's own files whole, or not at all. */
export async function writeWork(root: string, file: string, value: unknown): Promise<void> {
  const temp = `${file}.${randomUUID()}`;
  try {
    await mkdir(root, { recursive: true, mode: 0o700 });
    await writeFile(temp, JSON.stringify(value, null, 1), { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    throw new GfError("GF_WORK_FILE", `${file} cannot be written: ${errorText(error)}`, {
      cause: error,
    });
  } finally {
    await rm(temp, { force: true });
  }
}
