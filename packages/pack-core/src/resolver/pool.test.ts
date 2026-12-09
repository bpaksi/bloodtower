import { describe, expect, it } from "vitest";
import { selectFromPool } from "./pool.ts";

const refs = ["a", "b", "c", "d", "e"];
const draw = (seed: string, poolId: string, n: number, pool = refs) =>
  Array.from({ length: n }, (_, i) =>
    selectFromPool({ refs: pool }, { seed, poolId, drawCount: i }),
  );

describe("selectFromPool", () => {
  it("is a graceful no-op for an empty pool", () => {
    expect(selectFromPool({ refs: [] }, { seed: "s", poolId: "p", drawCount: 7 })).toBeUndefined();
  });

  it("returns the only ref of a one-ref pool every time", () => {
    for (let i = 0; i < 5; i++) {
      expect(selectFromPool({ refs: ["x"] }, { seed: "s", poolId: "p", drawCount: i })).toBe("x");
    }
  });

  it("plays every ref once per cycle of N draws", () => {
    const picks = draw("seed", "pool", 15);
    for (const cycle of [0, 1, 2]) {
      expect(new Set(picks.slice(cycle * 5, cycle * 5 + 5))).toEqual(new Set(refs));
    }
  });

  it("never repeats a ref across a cycle boundary", () => {
    for (let s = 0; s < 40; s++) {
      for (const pool of [["a", "b"], ["a", "b", "c"], refs]) {
        const picks = draw(`seed-${s}`, "p", pool.length * 12, pool);
        for (let i = 1; i < picks.length; i++) expect(picks[i]).not.toBe(picks[i - 1]);
      }
    }
  });

  it("is stateless: any (seed, poolId, drawCount) gives the same ref with no prior calls", () => {
    const straight = draw("seed", "pool", 23);
    for (const i of [22, 11, 0, 17, 5, 22]) {
      expect(selectFromPool({ refs }, { seed: "seed", poolId: "pool", drawCount: i })).toBe(
        straight[i],
      );
    }
  });

  it("changes with the seed and the pool id", () => {
    const base = draw("seed", "pool", 20).join();
    expect(draw("other", "pool", 20).join()).not.toBe(base);
    expect(draw("seed", "other", 20).join()).not.toBe(base);
  });

  it("supports random mode, with weights, deterministically", () => {
    const pool = { refs: ["a", "b"], mode: "random" as const, weights: [1, 1000000] };
    const picks = Array.from({ length: 30 }, (_, i) =>
      selectFromPool(pool, { seed: "s", poolId: "p", drawCount: i }),
    );
    expect(picks.filter((p) => p === "b").length).toBeGreaterThan(25);
    expect(picks).toEqual(
      Array.from({ length: 30 }, (_, i) =>
        selectFromPool(pool, { seed: "s", poolId: "p", drawCount: i }),
      ),
    );
  });

  it("rejects a draw count that is not a whole number from 0", () => {
    for (const drawCount of [-1, 1.5, Number.NaN]) {
      expect(() => selectFromPool({ refs }, { seed: "s", poolId: "p", drawCount })).toThrow();
    }
  });
});
