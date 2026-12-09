import { createRng } from "@dark-tower/rng";

/** The part of a Pool the selector reads. */
export type SelectablePool = {
  readonly refs: readonly string[];
  readonly mode?: "shuffle-bag" | "random";
  readonly weights?: readonly number[];
};

export type PoolDraw = {
  /** The game seed. */
  readonly seed: string;
  /** Names the pool, so two pools never share a sequence. */
  readonly poolId: string;
  /** How many times this pool has been drawn before this one (0 for the first). */
  readonly drawCount: number;
};

const SEP = "\u001f";

/** The order of one cycle, from the game seed, pool id and cycle number alone. */
function cycleOrder(draw: PoolDraw, cycle: number, n: number): number[] {
  const rng = createRng(`${draw.seed}${SEP}${draw.poolId}${SEP}bag${SEP}${cycle}`);
  return rng.shuffle(Array.from({ length: n }, (_, i) => i));
}

function shuffleBagIndex(draw: PoolDraw, n: number): number {
  const cycle = Math.floor(draw.drawCount / n);
  const position = draw.drawCount % n;
  // With two refs the only order that never repeats across a boundary is cycle 0's, repeated.
  const order = cycleOrder(draw, n === 2 ? 0 : cycle, n);
  if (n > 2 && cycle > 0) {
    const previous = cycleOrder(draw, cycle - 1, n);
    // Swap the first two so this cycle cannot open with the ref the last one closed on.
    // The last place is never touched, so the next cycle's check reads the same value.
    if (order[0] === previous[n - 1])
      [order[0], order[1]] = [order[1] as number, order[0] as number];
  }
  return order[position] as number;
}

function randomIndex(draw: PoolDraw, pool: SelectablePool): number {
  const rng = createRng(`${draw.seed}${SEP}${draw.poolId}${SEP}random${SEP}${draw.drawCount}`);
  const n = pool.refs.length;
  const weights = pool.weights;
  if (weights === undefined || weights.length !== n) return rng.int(0, n - 1);
  const total = weights.reduce((sum, w) => sum + w, 0);
  let target = rng.next() * total;
  for (let i = 0; i < n; i++) {
    target -= weights[i] as number;
    if (target < 0) return i;
  }
  return n - 1;
}

/**
 * Picks one ref from a pool (decision 0005). The result depends only on the arguments, so a
 * replay from a checkpoint gets the same pick for any `(seed, poolId, drawCount)`.
 * An empty pool gives `undefined`; a one-ref pool gives its ref.
 */
export function selectFromPool(pool: SelectablePool, draw: PoolDraw): string | undefined {
  if (!Number.isSafeInteger(draw.drawCount) || draw.drawCount < 0) {
    throw new Error(`drawCount must be a whole number from 0, got ${String(draw.drawCount)}.`);
  }
  const n = pool.refs.length;
  if (n === 0) return undefined;
  if (n === 1) return pool.refs[0];
  const index = pool.mode === "random" ? randomIndex(draw, pool) : shuffleBagIndex(draw, n);
  return pool.refs[index];
}
