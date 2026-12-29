import type { Rng } from "@dark-tower/rng";

/*
 * A cave's passages (MEC-027): a ring of chambers, so the creature can come round, with a few dead
 * ends off it. No chamber has more than two ways onward (DEC-605) and the entrance has at most two
 * ways in all. The lair is at least two passages from the entrance.
 */

export type CaveLength = "short" | "standard" | "long";

/** DEC-603: chambers by length. */
export const CAVE_CHAMBERS: Record<CaveLength, readonly [number, number]> = {
  short: [4, 5],
  standard: [6, 7],
  long: [8, 10],
};

export type CaveChamber = { x: number; y: number; links: number[] };

/** The entrance is chamber 0. */
export type CaveMap = { chambers: CaveChamber[]; lair: number };

/** The drawing is 100 wide and 64 high. */
const CENTER = { x: 50, y: 32 };
const RADIUS = { x: 39, y: 26 };
/** A dead end sits this far out from the centre, inside the ring. */
const INWARD = 0.55;

const upTo = (rng: Rng, low: number, high: number): number =>
  rng.shuffle(Array.from({ length: high - low + 1 }, (_, i) => low + i))[0]!;

export const distancesFrom = (map: Pick<CaveMap, "chambers">, from: number): number[] => {
  const found = map.chambers.map(() => Number.POSITIVE_INFINITY);
  found[from] = 0;
  // A queue that grows while it is walked.
  const queue = [from];
  for (const at of queue) {
    for (const next of map.chambers[at]!.links) {
      if (found[next]! <= found[at]! + 1) continue;
      found[next] = found[at]! + 1;
      queue.push(next);
    }
  }
  return found;
};

/** The first chamber on a shortest way from `from` to `to`; `from` when already there. */
export const stepToward = (map: CaveMap, from: number, to: number): number => {
  if (from === to) return from;
  const far = distancesFrom(map, to);
  return [...map.chambers[from]!.links].sort((a, b) => far[a]! - far[b]! || a - b)[0]!;
};

export const buildCave = (rng: Rng, length: CaveLength): CaveMap => {
  const total = upTo(rng, ...CAVE_CHAMBERS[length]);
  const branches = upTo(rng, 0, Math.min(3, total - 4));
  const ring = total - branches;
  const links: number[][] = Array.from({ length: total }, () => []);
  const join = (a: number, b: number): void => {
    links[a]!.push(b);
    links[b]!.push(a);
  };
  for (let at = 0; at < ring; at += 1) join(at, (at + 1) % ring);
  // Dead ends hang off ring chambers other than the entrance, one each.
  const hosts = rng.shuffle(Array.from({ length: ring - 1 }, (_, i) => i + 1)).slice(0, branches);
  for (const [i, host] of hosts.entries()) join(host, ring + i);

  // Every chamber has its own bearing, a dead end just after its host, so no two are drawn together.
  const around = Array.from({ length: ring }, (_, at) => {
    const branch = hosts.indexOf(at);
    return branch < 0 ? [at] : [at, ring + branch];
  }).flat();
  const spot = (at: number): { x: number; y: number } => {
    const out = at < ring ? 1 : INWARD;
    const angle = Math.PI + (2 * Math.PI * around.indexOf(at)) / total;
    return {
      x: Math.round(CENTER.x + Math.cos(angle) * RADIUS.x * out),
      y: Math.round(CENTER.y + Math.sin(angle) * RADIUS.y * out),
    };
  };
  // Chambers are renumbered so that no number says where the lair is.
  const names = [0, ...rng.shuffle(Array.from({ length: total - 1 }, (_, i) => i + 1))];
  const chambers: CaveChamber[] = new Array(total);
  for (let at = 0; at < total; at += 1) {
    chambers[names[at]!] = {
      ...spot(at),
      links: links[at]!.map((other) => names[other]!).sort((a, b) => a - b),
    };
  }
  const map = { chambers };
  const far = distancesFrom(map, 0);
  const lair = rng.shuffle(chambers.map((_, at) => at).filter((at) => far[at]! >= 2))[0]!;
  return { chambers, lair };
};
