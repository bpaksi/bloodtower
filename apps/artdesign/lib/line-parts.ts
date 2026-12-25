// A line in the parts it is spoken in (#1303). A quote is its speaker's and the rest is the
// Loremaster's, each in a voice of its own. The story's words are never changed: what is spoken
// differently is kept beside them. Pure.
import { captionShownText, NARRATOR_ID, VOICE_PARTS_MAX } from "@dark-tower/pack-core";
import { isObject } from "./objects.ts";

/** The Loremaster, whether or not a pack says anything about them. */
export const NARRATOR = NARRATOR_ID;
export const PARTS_MAX = VOICE_PARTS_MAX;
const SPOKEN_MAX = 1000;

export type LinePart = {
  /** The letter a recording is named by when it comes back. */
  id: string;
  who: string;
  /** The story's words. */
  words: string;
  /** The words as they should sound, when that differs. */
  spoken?: string | undefined;
  /** A voice to try on this line only. The character keeps their own. */
  voice?: string | undefined;
};

export const letterOf = (at: number): string => String.fromCharCode(65 + at);
const lettered = (parts: readonly Omit<LinePart, "id">[]): LinePart[] =>
  parts.map((part, at) => ({ ...part, id: letterOf(at) }));
const bare = (text: string): string => text.replace(/\s+/g, "");
const saysSomething = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

/** The words the TV shows, or undefined when their pause marks are wrong. */
export const shownWords = (caption: string): string | undefined => {
  const shown = captionShownText(caption);
  return shown.ok ? shown.text : undefined;
};

/** The parts a line starts with: what is in quotes is the speaker's. */
export function partsOf(caption: string, speaker: string | undefined): LinePart[] {
  const text = shownWords(caption) ?? caption.trim();
  const whole = [{ who: speaker ?? NARRATOR, words: text }];
  if (speaker === undefined || speaker === NARRATOR || !/“[^”]*”/.test(text))
    return lettered(whole);
  const parts: { who: string; words: string }[] = [];
  for (const piece of text.split(/(“[^”]*”)/)) {
    const words = piece.trim();
    if (!words) continue;
    const last = parts.at(-1);
    const who = words.startsWith("“") ? speaker : NARRATOR;
    // A comma left between two quotes is nobody's to say.
    if (last && (last.who === who || !saysSomething(words))) last.words += ` ${words}`;
    else parts.push({ who, words });
  }
  return parts.length > PARTS_MAX ? lettered(whole) : lettered(parts);
}

/** The parts a line starts with in Make: as its recording was made, while the words are the same. */
export function startingParts(
  caption: string,
  speaker: string | undefined,
  recorded: unknown,
): LinePart[] {
  const kept = readParts(recorded);
  return kept && partsFit(kept, caption) ? kept : partsOf(caption, speaker);
}

/** Whether the parts, one after another, are still the words the TV shows. */
export const partsFit = (parts: readonly LinePart[], caption: string): boolean => {
  const text = shownWords(caption);
  return text !== undefined && bare(parts.map(({ words }) => words).join("")) === bare(text);
};

/** Begin a new part at a word of part `at`. Words spoken differently go back to the story's. */
export function splitPart(parts: readonly LinePart[], at: number, word: number): LinePart[] {
  const part = parts[at];
  const words = part?.words.split(/\s+/) ?? [];
  if (!part || word <= 0 || word >= words.length || parts.length >= PARTS_MAX) return [...parts];
  const { spoken: _, ...rest } = part;
  return lettered([
    ...parts.slice(0, at),
    { ...rest, words: words.slice(0, word).join(" ") },
    { ...rest, words: words.slice(word).join(" ") },
    ...parts.slice(at + 1),
  ]);
}

/** Join a part to the one before it, in that one's voice. */
export function joinPart(parts: readonly LinePart[], at: number): LinePart[] {
  const part = parts[at];
  const before = parts[at - 1];
  if (!part || !before) return [...parts];
  const spoken =
    part.spoken === undefined && before.spoken === undefined
      ? undefined
      : `${before.spoken ?? before.words} ${part.spoken ?? part.words}`;
  return lettered([
    ...parts.slice(0, at - 1),
    { ...before, words: `${before.words} ${part.words}`, spoken },
    ...parts.slice(at + 1),
  ]);
}

export const spokenOf = (part: LinePart): string => part.spoken?.trim() || part.words;

/** Whether two sets of parts have the same words by the same people. */
export const sameParts = (
  a: readonly { who: string; words: string }[],
  b: readonly { who: string; words: string }[],
): boolean =>
  a.length === b.length &&
  a.every((part, at) => part.who === b[at]?.who && bare(part.words) === bare(b[at]?.words ?? ""));

/** Parts as the page sent them, or undefined when they are not parts. */
export function readParts(value: unknown): LinePart[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > PARTS_MAX) return undefined;
  const text = (item: unknown, most: number): item is string =>
    typeof item === "string" && item.trim() !== "" && item.length <= most;
  const parts: Omit<LinePart, "id">[] = [];
  for (const item of value) {
    if (!isObject(item) || !text(item.who, 100) || !text(item.words, 2000)) return undefined;
    const { who, words, spoken, voice } = item;
    if (spoken !== undefined && !(typeof spoken === "string" && spoken.length <= SPOKEN_MAX))
      return undefined;
    if (voice !== undefined && !text(voice, 60)) return undefined;
    parts.push({
      who,
      words,
      ...(spoken?.trim() && spoken.trim() !== words ? { spoken: spoken.trim() } : {}),
      ...(voice === undefined ? {} : { voice }),
    });
  }
  return lettered(parts);
}
