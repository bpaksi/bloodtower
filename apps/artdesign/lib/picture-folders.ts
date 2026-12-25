// The names in a pictures folder (#1301): what ArtDesign calls a folder and a prompt, and how it reads
// the names somebody else gave. Pure.
import { TOWER_MOODS, type TowerMood } from "@dark-tower/pack-core";

/** Folders by mood, in the order they are made: "1 watching", "2 hungry", "3 furious". */
export const MOOD_NAMES: readonly { mood: TowerMood; name: string }[] = TOWER_MOODS.map(
  (mood, at) => ({ mood, name: `${at + 1} ${mood}` }),
);
/** Two names a file system may hold to be one: without case, and in one form of Unicode. */
export const fold = (name: string): string => name.normalize("NFC").toLowerCase();
export const moodOf = (folder: string): TowerMood | undefined =>
  MOOD_NAMES.find(({ name }) => name === fold(folder))?.mood;

const LONGEST = 60;
/** A plain name as a folder or file any computer can hold. */
export function safeName(name: string): string {
  const plain = [
    ...name
      .normalize("NFC")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what has to go.
      .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[. ]+/, ""),
  ]
    .slice(0, LONGEST)
    .join("")
    .replace(/[. ]+$/, "");
  if (plain === "") return "Piece";
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(plain) ? `${plain} piece` : plain;
}

/** The first of `name`, `name 2`, `name 3`… that is free. */
export function freeName(name: string, taken: (name: string) => boolean): string {
  if (!taken(name)) return name;
  for (let n = 2; ; n += 1) if (!taken(`${name} ${n}`)) return `${name} ${n}`;
}

const numbered = (name: string, n: number) => (n === 1 ? name : `${name} ${n}`);
export const attachName = (n: number): string => numbered("attach", n);
export const promptName = (n: number, mood?: string): string =>
  `${numbered(mood ?? "prompt", n)}.txt`;

/** What a prompt file is: its number, and its mood when it has one. */
export function promptOf(file: string): { n: number; mood: TowerMood | undefined } | undefined {
  const [, name = "", n] = /^(prompt|\d \w+)(?: ([1-9]\d{0,3}))?\.txt$/.exec(fold(file)) ?? [];
  const mood = moodOf(name);
  return name === "prompt" || mood ? { n: n ? Number(n) : 1, mood } : undefined;
}
/** The highest number any prompt or attach folder has, or 0. */
export const lastNumber = (names: readonly string[]): number =>
  Math.max(
    0,
    ...names.map((name) => {
      const attach = /^attach(?: ([1-9]\d{0,3}))?$/.exec(fold(name));
      return attach ? Number(attach[1] ?? 1) : (promptOf(name)?.n ?? 0);
    }),
  );

/** Files a computer puts beside others, and ones that are still being written. */
export const passedOver = (name: string): boolean =>
  /^[.~]|^(desktop\.ini|thumbs\.db|icon\r)$|\.(tmp|temp|part|partial|download|crdownload)$/i.test(
    name,
  );

const LIGHT: Record<Exclude<TowerMood, "watching">, string> = {
  hungry:
    "The mood is uneasy: something has noticed this place. The cloud is lower and heavier. A long, hard-edged shadow from something tall outside the picture has reached halfway into the scene. The light is about half as strong. The colours are colder and greyer. The main subject is still easy to see.",
  furious:
    "The mood is dread: something is here. The cloud is black and low. The hard-edged shadow from something tall outside the picture now covers most of the scene. Only a thin strip of light is left. The colours are cold and almost gone. The shape of the main subject can still be made out.",
};
/** The same painting in another light. It is pasted into the chat that made the first. */
export const moodPrompt = (mood: Exclude<TowerMood, "watching">): string =>
  [
    "Make another version of this same painting. It must line up exactly with the first, because the game fades from one to the other.",
    "",
    "KEEP EXACTLY THE SAME",
    "The framing, the camera, every building, tree, rock, figure and object, and the way it is painted. Do not move, add or remove anything.",
    "",
    "CHANGE ONLY THE LIGHT, THE SHADOW AND THE WEATHER",
    LIGHT[mood],
    "",
    "Same size and shape as the first. No text, border or new objects.",
  ].join("\n");
