import { createRng } from "@dark-tower/rng";
import type { BoardGraph, KingdomId } from "../chapter/board.ts";

/**
 * A pack-v3 quest placed at random (`place: { kingdom, space: random, terrain }`): the engine
 * draws its space when play begins.
 */
export type RandomPlacement = {
  quest: string;
  kingdom: KingdomId;
  /** Only spaces of this terrain are drawn from; absent, any terrain in the kingdom. */
  terrain?: string;
};

const SEP = "\u001f";

/** The spaces a placement can land on, in board order, so a draw is stable for a board. */
export const placementCandidates = (board: BoardGraph, placement: RandomPlacement): string[] =>
  board.spaces
    .filter(
      (space) =>
        space.kingdom === placement.kingdom &&
        (placement.terrain === undefined || space.terrain === placement.terrain),
    )
    .map((space) => space.id);

/**
 * Draws each random placement's space (ADR 0005): a fresh generator from the game seed and the
 * quest id alone, so a replay or a Continue gets the same space and no other draw moves. Quests
 * are placed in the order given and never share a space; a placement with no free candidate is
 * left out and named in `unplaced`, never put somewhere it does not fit.
 */
export const placeQuests = (
  board: BoardGraph,
  placements: readonly RandomPlacement[],
  seed: string,
  taken: ReadonlySet<string> = new Set(),
): { placed: Record<string, string>; unplaced: string[] } => {
  const used = new Set(taken);
  const placed: Record<string, string> = {};
  const unplaced: string[] = [];
  for (const placement of placements) {
    const free = placementCandidates(board, placement).filter((id) => !used.has(id));
    if (free.length === 0) {
      unplaced.push(placement.quest);
      continue;
    }
    const space = createRng(`${seed}${SEP}place${SEP}${placement.quest}`).pick(free);
    used.add(space);
    placed[placement.quest] = space;
  }
  return { placed, unplaced };
};
