import type { DungeonConfig } from "@dark-tower/pack-core";
import { createRng } from "@dark-tower/rng";
import type { TrapKind } from "../../rules/trap/index.ts";
import type { PlayState } from "../chapter/playState.ts";
import { type DungeonDef, ensureQuests } from "../quest/store.ts";

export type RuinsConfig = Omit<Extract<DungeonConfig, { type: "ruins" }>, "effects">;
export type RuinsPuzzle = RuinsConfig["puzzle"];

export type RuinsContent = { kind: "clue"; clue: number } | { kind: "hazard"; trap: TrapKind };

/** One thing the board knows beyond the clues found at points: a bought hint or Stealth's clue. */
export type RuinsFact = {
  source: "hint" | "extra";
  text: string;
  /** 3-Dial: the dial, and the symbols the fact leaves it. */
  dial?: number;
  allows?: string[];
  /** Clue Deduction: the candidates the fact rules out. */
  rulesOut?: string[];
};

/** One ruins as the game keeps it between visits (MEC-030, DEC-151). Saved with the quests. */
export type RuinsRecord = {
  /** What each point of interest holds, placed from the seed on first entry. */
  contents: Record<string, RuinsContent>;
  searched: string[];
  facts: RuinsFact[];
  /** Stealth's one extra clue was given (even when there was nothing left to add). */
  extraGiven: boolean;
  tries: number;
  visits: number;
};

export const RUINS_TRIES = 3;
/** MEC-030: what a wrong answer and a hint each cost every present hero. */
export const RUINS_COST_HP = 2;

const TRAPS: readonly TrapKind[] = ["pit", "falling-rocks"];

export const ruinsDefOf = (play: PlayState, questId: string): DungeonDef => {
  const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === questId);
  if (!def) throw new Error(`Quest ${questId} has no ruins definition.`);
  return def;
};

export const ruinsConfigOf = (play: PlayState, questId: string): RuinsConfig => {
  const config = ruinsDefOf(play, questId).config;
  if (config?.type !== "ruins") {
    throw new Error(`Quest ${questId} is played as ruins and has no ruins block.`);
  }
  return config;
};

export const ruinsRecordOf = (play: PlayState, questId: string): RuinsRecord | null => {
  const record = ensureQuests(play).dungeons?.[questId];
  return record?.type === "ruins" ? record.state : null;
};

/** Its own seed, so nothing else in the game shifts with where the clues lie. */
const place = (seed: string, config: RuinsConfig): Record<string, RuinsContent> => {
  const rng = createRng(seed);
  const points = rng.shuffle([...config.points]);
  const clues = rng.shuffle(config.puzzle.clues.map((_, at) => at));
  return Object.fromEntries(
    points.map((point, at): [string, RuinsContent] => {
      const clue = clues[at];
      if (clue !== undefined) return [point.id, { kind: "clue", clue }];
      return [point.id, { kind: "hazard", trap: rng.shuffle([...TRAPS])[0]! }];
    }),
  );
};

/** The ruins as kept, placed on the first entry. */
export const openRuins = (play: PlayState, seed: string, questId: string): RuinsRecord => {
  const kept = ruinsRecordOf(play, questId);
  if (kept) return kept;
  const state: RuinsRecord = {
    contents: place(`${seed}:ruins:${questId}`, ruinsConfigOf(play, questId)),
    searched: [],
    facts: [],
    extraGiven: false,
    tries: RUINS_TRIES,
    visits: 0,
  };
  const store = ensureQuests(play);
  store.dungeons = { ...store.dungeons, [questId]: { type: "ruins", state } };
  return state;
};

/** A symbol or candidate id as words. */
export const wordsOf = (id: string): string => {
  const text = id.replaceAll("-", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** A pack or engine fact from a clue of the story. */
export const factFromClue = (
  puzzle: RuinsPuzzle,
  at: number | "extra",
  source: RuinsFact["source"],
): RuinsFact | null => {
  if (puzzle.kind === "dials") {
    const clue = at === "extra" ? puzzle.extra_clue : puzzle.clues[at];
    return clue ? { source, text: clue.text, dial: clue.dial, allows: [...clue.allows] } : null;
  }
  const clue = at === "extra" ? puzzle.extra_clue : puzzle.clues[at];
  return clue ? { source, text: clue.text, rulesOut: [...clue.rules_out] } : null;
};

type Known = Pick<RuinsRecord, "contents" | "searched" | "facts">;

/** The facts in the clues found at the points. */
const pointFacts = (puzzle: RuinsPuzzle, record: Known): RuinsFact[] =>
  record.searched.flatMap((id) => {
    const held = record.contents[id];
    const fact = held?.kind === "clue" ? factFromClue(puzzle, held.clue, "hint") : null;
    return fact ? [fact] : [];
  });

/** Whether the story's clues already say all that this bought hint does. */
const saidAlready = (puzzle: RuinsPuzzle, story: RuinsFact[], hint: RuinsFact): boolean => {
  if (puzzle.kind === "dials") {
    const left = puzzle.dials[hint.dial!]!.symbols.filter((symbol) =>
      story.every((fact) => fact.dial !== hint.dial || fact.allows?.includes(symbol)),
    );
    return left.every((symbol) => hint.allows?.includes(symbol));
  }
  return (hint.rulesOut ?? []).every((id) => story.some((fact) => fact.rulesOut?.includes(id)));
};

/**
 * Everything on the evidence board, in the order it was found: point clues, then the facts. A hint
 * that found clues have since repeated is left off: it keeps the board within the TV (#1421).
 */
export const evidenceOf = (puzzle: RuinsPuzzle, record: Known) => {
  const found = pointFacts(puzzle, record);
  // What the story's own clues say: those found, and Stealth's.
  const story = [...found, ...record.facts.filter((fact) => fact.source === "extra")];
  return [
    ...found.map((fact) => ({ source: "clue" as const, text: fact.text })),
    ...record.facts
      .filter((fact) => fact.source !== "hint" || !saidAlready(puzzle, story, fact))
      .map((fact) => ({ source: fact.source, text: fact.text })),
  ];
};

/** Every fact the party holds, clues and bought alike. */
const knownFacts = (puzzle: RuinsPuzzle, record: Known): RuinsFact[] => [
  ...pointFacts(puzzle, record),
  ...record.facts,
];

/** The next true fact that narrows what is known, or null once the answer is fully known. */
export const nextFact = (
  puzzle: RuinsPuzzle,
  record: Known,
  source: RuinsFact["source"],
): RuinsFact | null => {
  const facts = knownFacts(puzzle, record);
  if (puzzle.kind === "dials") {
    for (const [dial, row] of puzzle.dials.entries()) {
      const left = row.symbols.filter((symbol) =>
        facts.every((fact) => fact.dial !== dial || fact.allows?.includes(symbol)),
      );
      if (left.length < 2) continue;
      return {
        source,
        text: `The ${["first", "second", "third"][dial]} dial rests on ${wordsOf(row.answer)}.`,
        dial,
        allows: [row.answer],
      };
    }
    return null;
  }
  const wrong = puzzle.candidates.find(
    (candidate) =>
      candidate.id !== puzzle.answer &&
      !facts.some((fact) => fact.rulesOut?.includes(candidate.id)),
  );
  return wrong ? { source, text: `It is not ${wrong.name}.`, rulesOut: [wrong.id] } : null;
};
