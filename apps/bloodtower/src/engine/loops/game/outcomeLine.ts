import type { OutcomeClosing, OutcomeStage } from "../../views/outcome.ts";
import type { PackNarration } from "../chapter/playState.ts";
import type { GameEnd, LossWay } from "./end.ts";

/** The pack line each win closing speaks, by closing id. */
const CLOSING_LINES: Record<string, string> = {
  "win-break": "finale-win.shattered~vo-01",
  "win-oath": "finale-win.oath~vo-01",
  "win-chapter-1": "chapter-win.01~vo-01",
  "win-chapter-3": "chapter-win.03~vo-01",
};

const LOSS_LINES: Record<LossWay, string> = {
  skulls: "finale-loss.skulls~vo-01",
  corruption: "finale-loss.corruption~vo-01",
  buildings: "finale-loss.fallen-buildings~vo-01",
  // No pack declares it yet: the scene shows its caption with no voice. Its words (voice and caption
  // the same) are the Loremaster's, draft until Bob accepts them (#898): "The Tower keeps you. No one
  // comes down the stairs, and the roads are his for good." See research/stories/ruined-keep/script.md.
  tower: "finale-loss.tower~vo-01",
};

/** Every line an outcome beat can speak: all a story's play data carries of its voiced lines. */
export const OUTCOME_LINE_IDS: readonly string[] = [
  ...Object.values(LOSS_LINES),
  ...Object.values(CLOSING_LINES),
];

/**
 * The story pack's narration line for one outcome beat (#684): the loss line for its way with the
 * loss scene, the closing line with a win's closing beat. Null on a beat with no narration, and
 * when the pack declares no such line.
 */
export const outcomeLineId = (
  narration: PackNarration | undefined,
  end: GameEnd,
  closing: OutcomeClosing | null,
  stage: OutcomeStage,
): string | null => {
  let id: string | undefined;
  if (end.outcome === "lost" && stage === "scene") {
    id = LOSS_LINES[end.reason ?? "skulls"];
  } else if (end.outcome === "won" && stage === "closing" && closing) {
    id = CLOSING_LINES[closing.id];
  }
  return id && narration?.lines.includes(id) ? id : null;
};
