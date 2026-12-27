import type { BoardGraph, BoardSpace } from "../chapter/board.ts";
import { neighborsOf, spaceName } from "../chapter/board.ts";
import type { PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet } from "../day/clock.ts";

/** Virtual origin for The Warden before his first nightly step onto the Board (DEC-775, DEC-1036). */
export const WARDEN_TOWER_ORIGIN = "tower" as const;

/** Loremaster copy slots for 1.0 Warden roaming (#1160, design/game-design/specs/ruined-keep-warden-roaming-copy.md). */
export const WARDEN_COPY = {
  threatEntering: (days: number, target: string) =>
    `The Warden stirs at the Tower — ${days} ${days === 1 ? "day" : "days"} to ${target}.`,
  threatRoaming: (space: string, days: number, target: string) =>
    `The Warden: ${space} (${days} ${days === 1 ? "day" : "days"} to ${target})`,
  threatSameSpace: (space: string, target: string) => `The Warden: ${space} (with ${target})`,
  threatReturned: "The Warden waits in the Tower.",
  effectMove: (space: string) => `The Warden moves to ${space}.`,
  effectArriveBuilding: (space: string) => `The Warden reaches ${space} and leaves a skull.`,
  effectArriveWild: (space: string) => `The Warden reaches ${space}.`,
  effectStrike: (space: string) => `The Warden strikes at ${space}.`,
  effectCancelledByLock: "The Lock holds him back tonight. The Warden returns to the Tower.",
  effectReturned: "The Warden returns to the Tower.",
  tokenEnterTitle: "The Warden enters the Board",
  tokenEnterLine: "Set the Warden's token beside the Tower. He hunts from dusk.",
  tokenMoveTitle: "Move the Warden",
  tokenMoveLine: (space: string) => `Move the Warden's token to ${space}.`,
  tokenMoveBuildingLine: (space: string) =>
    `Move the Warden's token to ${space} and place 1 skull there.`,
  tokenReturnTitle: "The Warden returns",
  tokenReturnLine: "Take the Warden's token off the Board. He waits in the Tower.",
  tokenDone: "Done",
  fallenPrompt: (space: string) => `The Warden added a skull to ${space}. Did ${space} fall?`,
  fallenYes: "Yes, it fell",
  fallenNo: "No, it stands",
  strikeTitle: "The Warden strikes",
  strikeLine: (space: string, hp: number) =>
    `The Warden strikes at ${space}. Take a corruption, or lose ${hp} hit points.`,
  strikePickCorruption: "Take a corruption",
  strikePickHp: (hp: number) => `Lose ${hp} hit points`,
  strikeTookCorruption: (hero: string) => `${hero} takes a corruption.`,
  strikeTookHp: (hero: string, hp: number) => `${hero} loses ${hp} hit points.`,
  strikePickFor: (hero: string) => `Pick for ${hero}`,
  boardAbsent: "The Warden is not on the Board.",
  boardEntering: (target: string, targetSpace: string) =>
    `The Warden waits at the Tower edge, hunting ${target} at ${targetSpace}.`,
  boardRoaming: (space: string, target: string, targetSpace: string) =>
    `The Warden stands at ${space}, hunting ${target} at ${targetSpace}.`,
  boardReturned: "The Warden waits in the Tower.",
  pieceCheck: (space: string) => `Set the Warden's token on ${space}.`,
  pieceCheckTowerEdge: "Set the Warden's token beside the Tower.",
} as const;

/**
 * Neighbours reachable in 1 step by The Warden.
 * From `WARDEN_TOWER_ORIGIN`, he can step onto any `tower_adjacent` space.
 * Results are sorted by `space.id` for deterministic tie-breaking across runs and replays.
 */
export const wardenNeighbors = (board: BoardGraph, spaceId: string): BoardSpace[] => {
  const list =
    spaceId === WARDEN_TOWER_ORIGIN
      ? board.spaces.filter((space) => space.tower_adjacent === true)
      : neighborsOf(board, spaceId);
  return [...list].sort((a, b) => a.id.localeCompare(b.id));
};

/** BFS shortest-path distances (in steps) from `fromSpaceId` to every reachable space. */
export const wardenDistances = (board: BoardGraph, fromSpaceId: string): Map<string, number> => {
  const dist = new Map<string, number>([[fromSpaceId, 0]]);
  const queue: string[] = [fromSpaceId];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    if (!current) continue;
    const d = dist.get(current) ?? 0;
    for (const next of wardenNeighbors(board, current)) {
      if (dist.has(next.id)) continue;
      dist.set(next.id, d + 1);
      queue.push(next.id);
    }
  }
  return dist;
};

/**
 * Next 1-step space along a shortest path from `fromSpaceId` to `targetSpaceId`.
 * Returns `null` when already at distance 0 or when unreachable.
 * Ties among equal shortest first steps break deterministically by lexicographically smallest `space.id`.
 */
export const wardenNextStep = (
  board: BoardGraph,
  fromSpaceId: string,
  targetSpaceId: string,
): string | null => {
  if (fromSpaceId === targetSpaceId) return null;
  const firstSteps = wardenNeighbors(board, fromSpaceId);
  if (firstSteps.length === 0) return null;
  let bestId: string | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const step of firstSteps) {
    if (step.id === targetSpaceId) return step.id;
    const distFromStep = wardenDistances(board, step.id).get(targetSpaceId);
    if (distFromStep === undefined) continue;
    if (distFromStep < bestDist) {
      bestDist = distFromStep;
      bestId = step.id;
    }
  }
  return bestId;
};

export type WardenTarget = {
  groupId: string;
  spaceId: string;
  distance: number;
};

/**
 * DEC-1013, DEC-1016, DEC-1036: picks the nearest group on the Board.
 * Groups currently inside the Tower (`groupsInTower`) are not on the Board and are skipped.
 * Tie-breaker order:
 *   1. Fewer graph steps from `fromSpaceId`
 *   2. Larger group (more heroes — DEC-1016)
 *   3. Most total corruptions across heroes (Bob, 2026-12-26)
 *   4. Lowest total hit points across heroes (most wounded)
 *   5. Earliest group in turn/seat order (`group.order`, then `group.id`)
 */
export const pickWardenTarget = (
  play: PlayState,
  fromSpaceId: string,
  groupsInTower: ReadonlySet<string> = new Set(),
): WardenTarget | null => {
  const distances = wardenDistances(play.content.board, fromSpaceId);
  const clock = ensureClock(play);

  type Candidate = WardenTarget & {
    heroCount: number;
    corruptions: number;
    totalHp: number;
    order: number;
  };

  const candidates: Candidate[] = [];
  for (const group of play.groups) {
    if (groupsInTower.has(group.id)) continue;
    const distance = distances.get(group.spaceId);
    if (distance === undefined) continue;
    let corruptions = 0;
    let totalHp = 0;
    for (const heroId of group.heroIds) {
      const sheet = heroSheet(clock, heroId);
      corruptions += sheet.corruptions;
      totalHp += sheet.hp?.hp ?? 0;
    }
    candidates.push({
      groupId: group.id,
      spaceId: group.spaceId,
      distance,
      heroCount: group.heroIds.length,
      corruptions,
      totalHp,
      order: group.order,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.distance !== b.distance) return a.distance - b.distance;
    if (a.heroCount !== b.heroCount) return b.heroCount - a.heroCount;
    if (a.corruptions !== b.corruptions) return b.corruptions - a.corruptions;
    if (a.totalHp !== b.totalHp) return a.totalHp - b.totalHp;
    if (a.order !== b.order) return a.order - b.order;
    return a.groupId.localeCompare(b.groupId);
  });

  const chosen = candidates[0];
  return chosen
    ? { groupId: chosen.groupId, spaceId: chosen.spaceId, distance: chosen.distance }
    : null;
};

/** DEC-775 / DEC-828: Board strike hit-point loss is `3 + chapter`. */
export const wardenStrikeHpLoss = (chapter: number): number => 3 + Math.max(1, chapter);

/** Printed name of the Warden's space, or null when at the virtual Tower origin or off-Board. */
export const wardenSpaceLabel = (board: BoardGraph, spaceId: string | null): string | null => {
  if (!spaceId || spaceId === WARDEN_TOWER_ORIGIN) return null;
  return spaceName(board, spaceId);
};
