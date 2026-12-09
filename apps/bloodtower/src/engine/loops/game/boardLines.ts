import type { PackNarration } from "../chapter/playState.ts";

/**
 * #463 (C5-05): the Ruined Keep's voiced board lines outside the outcome beats, by where each
 * plays. Every one is a Loremaster read of a caption the board already shows (Q-C5-07); the
 * caption stays as it is. A pack that declares no such line, or has no file for it, shows the
 * caption with no voice.
 */

/** C5/08: The Warden's opening, his phase beat and his fall (Copy `boss.opening`, `board.*`). */
export const BOSS_LINES = {
  opening: "boss.opening~vo-01",
  phase: "board.phase~vo-01",
  falls: "board.falls~vo-01",
} as const;

/** C3/14 and C4/14: a quest's opening narration, by quest id. It plays while the choice is open. */
export const QUEST_OPENING_LINES: Readonly<Record<string, string>> = {
  lock: "lock.opening~vo-01",
  "last-stand": "last-stand.opening~vo-01",
};

/**
 * C3/14: the result line after an option, by quest id and option id. Its rewards step waits for
 * the line's end (C3/14 EV-13, EV-14). The Ambush's short toll has a line of its own, not voiced.
 */
export const QUEST_RESULT_LINES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  ambush: { fight: "ambush.fight-won~vo-01" },
  lock: { "walk-away": "lock.walked-away~vo-01" },
  "last-stand": { "hold-the-gate": "last-stand.fight-won~vo-01" },
};

/** C5/09: the last choice's line on its first vote, and the tie's on the second. */
export const LAST_CHOICE_LINES = {
  ask: "last-choice.line~vo-01",
  tie: "tie.line~vo-01",
} as const;

/** Every line above: what a story's play data carries of them (`narration.lines`). */
export const BOARD_LINE_IDS: readonly string[] = [
  ...Object.values(BOSS_LINES),
  ...Object.values(QUEST_OPENING_LINES),
  ...Object.values(QUEST_RESULT_LINES).flatMap((byOption) => Object.values(byOption)),
  ...Object.values(LAST_CHOICE_LINES),
];

/**
 * The line when the board has its file (`narration.clips`), else null. A save from before the
 * line was packed carries no such clip, so its game shows the caption only, as before.
 */
export const packedLine = (
  narration: PackNarration | undefined,
  lineId: string | undefined,
): string | null => (lineId && narration?.clips.includes(lineId) ? lineId : null);

/** The rewards step's line after `optionId`, when packed. A short toll is never voiced. */
export const questResultLine = (
  narration: PackNarration | undefined,
  questId: string,
  optionId: string | null,
  tollShort: boolean,
): string | null =>
  tollShort || !optionId ? null : packedLine(narration, QUEST_RESULT_LINES[questId]?.[optionId]);

/** The Warden's line for a battle beat, when packed: his phase change and his fall. */
export const bossBeatLine = (narration: PackNarration | undefined, kind: string): string | null =>
  kind === "boss-phase"
    ? packedLine(narration, BOSS_LINES.phase)
    : kind === "victory"
      ? packedLine(narration, BOSS_LINES.falls)
      : null;

/** The last choice's line for vote round `round`, when packed. */
export const lastChoiceLine = (
  narration: PackNarration | undefined,
  round: number,
): string | null =>
  packedLine(narration, round === 1 ? LAST_CHOICE_LINES.ask : LAST_CHOICE_LINES.tie);
