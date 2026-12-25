// The prompt ArtDesign copies (#1301): what to make, with the beat it is for. Bob takes it to T3, where a
// skill answers with a block, or to a web page, where only the words go. Pure.
import type { Track } from "./beat-timeline.ts";

/** Where a prompt goes. `hand` is a web page or any other tool, in the author's own account. */
export type Where = "t3" | "hand";
export const isWhere = (value: unknown): value is Where => value === "t3" || value === "hand";

export type Line = { who: string; words: string };
export type BeatFacts = {
  pack: { id: string; name: string };
  beat: { id: string; title: string; when: string };
  context: string;
  style: string;
  lines: readonly Line[];
};
export type Wanted = {
  clip: string;
  track: Track;
  /** The kind of piece in words, such as "picture". */
  kind: string;
  name: string;
  /** What to make, in the author's words. */
  want: string;
  /** More about this kind of piece: what a stack holds. */
  more?: readonly string[] | undefined;
  /** A line's parts, each with who says it and in which voice. */
  parts?: readonly SpokenPart[] | undefined;
};
export type SpokenPart = {
  id: string;
  who: string;
  voice: string;
  /** How this voice always sounds. */
  style: string;
  /** The exact words to speak. */
  spoken: string;
};
export type Results = { run: string; folder: string };

const listed = (title: string, lines: readonly string[], none: string): string =>
  lines.length === 0 ? `${title}: ${none}` : `${title}:\n${lines.map((l) => `- ${l}`).join("\n")}`;

/** The story around the piece, the same in every prompt. */
export const factsText = (facts: BeatFacts): string =>
  [
    `When: ${facts.beat.when}`,
    `What happens: ${facts.context || "not written down"}`,
    `Style: ${facts.style || "not written down"}`,
    listed(
      "Dialogue",
      facts.lines.map(({ who, words }) => `${who}: ${words}`),
      "none",
    ),
  ].join("\n");

const wantText = (item: Wanted): string =>
  [item.want.trim(), ...(item.more ?? [])].filter(Boolean).join("\n");

const styled = (part: SpokenPart): string =>
  `${part.voice}${part.style.trim() ? `, ${part.style.trim()}` : ""}`;

/** A line for the skill: each part is a recording of its own. */
const partsText = (parts: readonly SpokenPart[]): string =>
  listed(
    "Speak exactly these words, one recording for each part",
    parts.map((part) => `${part.id}. ${part.who}, voice ${styled(part)}: ${part.spoken}`),
    "none",
  );

/** A line for a speech page. The story around it is left out, or it would be read aloud. */
const scriptText = (item: Wanted): string => {
  const parts = item.parts ?? [];
  const people = [...new Map(parts.map((part) => [part.who, part])).values()];
  const [only] = people;
  return [
    ...(people.length === 1 && only
      ? [`Voice: ${styled(only)}`]
      : people.map((part) => `${part.who}: voice ${styled(part)}`)),
    ...(item.want.trim() ? [`How it is said: ${item.want.trim()}`] : []),
    "",
    ...parts.map((part) => (people.length === 1 ? part.spoken : `${part.who}: ${part.spoken}`)),
  ].join("\n");
};

/** For a web page: only words a picture or sound tool can use. */
const byHand = (facts: BeatFacts, wanted: readonly Wanted[]): string =>
  [
    ...wanted.map((item) => (item.parts ? scriptText(item) : wantText(item))),
    ...(wanted.every((item) => item.parts) ? [] : [factsText(facts)]),
  ].join("\n\n");

export function makePrompt(input: {
  where: Where;
  facts: BeatFacts;
  wanted: readonly Wanted[];
  /** The files that go with it, by where they are in the results folder. */
  files: readonly { path: string; name: string }[];
  /** Absent while the prompt is only read: a copy gets its own folder. */
  results?: Results | undefined;
}): string {
  const { where, facts, wanted, files, results } = input;
  if (where === "hand") return byHand(facts, wanted);
  return [
    "/beat-make",
    `Run: ${results?.run ?? "(named when you copy)"}`,
    `Pack: ${facts.pack.id} (${facts.pack.name})`,
    `Beat: ${facts.beat.id} (${facts.beat.title})`,
    `Results folder: ${results?.folder ?? "(named when you copy)"}`,
    "",
    factsText(facts),
    "",
    ...wanted.flatMap((item) => [
      `Clip: ${item.clip} (${item.kind}, ${item.name})`,
      ...(item.parts
        ? [`How it is said: ${wantText(item) || "as fits the beat"}`, partsText(item.parts)]
        : [`Make: ${wantText(item)}`]),
      "",
    ]),
    listed(
      "Goes with it, in the results folder",
      files.map(({ path, name }) => `${path} (${name})`),
      "nothing",
    ),
  ].join("\n");
}

/** The prompt for choosing references (#1305). It is for T3 only, where a skill answers with a block. */
export const researchPrompt = (input: {
  facts: BeatFacts;
  clip: string;
  kind: string;
  name: string;
  /** Titles pinned already, never one from the reference library. */
  pinned: readonly string[];
  /** Where GameFoundry is. */
  at: string;
}): string =>
  [
    "/beat-research",
    `Pack: ${input.facts.pack.id} (${input.facts.pack.name})`,
    `Beat: ${input.facts.beat.id} (${input.facts.beat.title})`,
    `Clip: ${input.clip} (${input.kind}, ${input.name})`,
    `Kind: ${input.kind}`,
    "",
    factsText(input.facts),
    "",
    listed("Pinned already", input.pinned, "nothing"),
    `GameFoundry: ${input.at}`,
  ].join("\n");
