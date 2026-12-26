// Flags from play (#1345): what a player marked in the game, as the list of beats and the desk show it.
// The game writes them (#1344), so everything in one is read with care. Pure.
import { isObject } from "./objects.ts";

/** One line of the game's `flags.jsonl`. */
export type Flag = {
  id: string;
  /** UTC. */
  at: string;
  story: { id: string; version: string } | null;
  beat: { name: string; ref: string | null; ms: number | null } | null;
  screen: string;
  text: string | null;
};
/** Where in the open pack a flag belongs: a beat, and which one of what it can play. */
export type FlagPlace = { beat: string; variant: number };
export type PlacedFlag = Flag & {
  places: FlagPlace[];
  done: boolean;
  /** Why it stands on no beat here. */
  why?: string | undefined;
};
export type Flags = {
  /** The folder the game's flags were looked for in. */
  folder: string;
  /** `none` has no flags file yet, and `nowhere` not even the folder. */
  found: "flags" | "none" | "nowhere";
  /** Lines that are no flag, such as half a line from a crash. */
  broken: number;
  flags: PlacedFlag[];
};

const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const time = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

/** One line as a flag, or undefined when it is none. */
export function flagIn(value: unknown): Flag | undefined {
  if (!isObject(value) || value.v !== 1 || !text(value.id) || !text(value.at)) return undefined;
  if (Number.isNaN(Date.parse(value.at))) return undefined;
  const { story, beat } = value;
  if (beat !== null && !isObject(beat)) return undefined;
  return {
    id: value.id,
    at: value.at,
    story:
      isObject(story) && text(story.id) ? { id: story.id, version: String(story.version) } : null,
    beat: beat && {
      name: text(beat.name) ? beat.name : "a beat",
      ref: text(beat.ref) ? beat.ref : null,
      ms: time(beat.ms),
    },
    screen: text(value.screen) ? value.screen : "unknown screen",
    text: text(value.text) ? value.text : null,
  };
}

export const openIn = (flags: readonly PlacedFlag[], beat: string, variant?: number) =>
  flagsOf(flags, beat, variant).filter(({ done }) => !done);
export const flagsOf = (flags: readonly PlacedFlag[], beat: string, variant?: number) =>
  flags.filter(({ places }) =>
    places.some((at) => at.beat === beat && (variant === undefined || at.variant === variant)),
  );
/** The words of a flag. One made with a single press has none. */
export const flagWords = (flag: Pick<Flag, "text">): string => flag.text ?? "No words";
/** When, on which screen and in which version, in one line. */
export const flagFacts = (flag: Flag): string =>
  [
    new Date(flag.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }),
    flag.screen,
    flag.story && `${flag.story.id} ${flag.story.version}`,
  ]
    .filter(Boolean)
    .join(", ");
