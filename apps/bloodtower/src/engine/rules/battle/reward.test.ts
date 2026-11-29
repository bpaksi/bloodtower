import { describe, expect, it } from "vitest";
import { LETHAL_FOE_LEVEL, rewardCardFor, splitGain, splitLoss, stepFoe } from "./reward.ts";

/** C4 / 03: the battle's gold split (DEC-120, DEC-177, DEC-646), the reward card and the step-up. */

describe("DEC-120, DEC-646 a reward's gold is split evenly; the remainder goes to the poorest", () => {
  it("6 to two heroes is 3 and 3 (C4/03 EV-01)", () => {
    expect(splitGain({ a: 0, b: 0 }, ["a", "b"], 6)).toEqual({ a: 3, b: 3 });
  });

  it("5 to heroes at 3 and 0 leaves 5 and 3: shares of 2, the 1 to the poorer", () => {
    expect(splitGain({ a: 3, b: 0 }, ["a", "b"], 5)).toEqual({ a: 5, b: 3 });
  });

  it("the whole remainder goes to one hero, never one coin each", () => {
    // 8 to three heroes at 0: shares of 2, the 2 left both to the first poorest.
    expect(splitGain({ a: 0, b: 0, c: 0 }, ["a", "b", "c"], 8)).toEqual({ a: 4, b: 2, c: 2 });
  });

  it("a tie for poorest is the first in seat order", () => {
    expect(splitGain({ a: 4, b: 1, c: 1 }, ["a", "c", "b"], 4)).toEqual({ a: 5, b: 2, c: 3 });
  });

  it("only the heroes named share; anyone else keeps their gold", () => {
    expect(splitGain({ a: 0, z: 9 }, ["a"], 6)).toEqual({ a: 6, z: 9 });
  });
});

describe("DEC-177, DEC-646 a fall's loss is split evenly and capped; the remainder from the richest", () => {
  it("6 from heroes at 25 and 2 leaves 22 and 0; the 1 short is not passed on (C4/03 EV-03)", () => {
    const paid = splitLoss({ a: 25, b: 2 }, ["a", "b"], 6);
    expect(paid.gold).toEqual({ a: 22, b: 0 });
    expect(paid.paid).toBe(5);
    expect(paid.short).toBe(1);
  });

  it("5 from heroes at 7, 7 and 4 leaves 4, 6 and 3", () => {
    expect(splitLoss({ a: 7, b: 7, c: 4 }, ["a", "b", "c"], 5).gold).toEqual({ a: 4, b: 6, c: 3 });
  });

  it("the remainder is read after the shares, and a tie is the first in seat order", () => {
    expect(splitLoss({ a: 3, b: 5, c: 5 }, ["a", "c", "b"], 4).gold).toEqual({ a: 2, b: 4, c: 3 });
  });

  it("the richest pays at most what they hold of the remainder; the rest is not passed on", () => {
    const paid = splitLoss({ a: 1, b: 0 }, ["a", "b"], 5);
    expect(paid.gold).toEqual({ a: 0, b: 0 });
    expect(paid.paid).toBe(1);
    expect(paid.short).toBe(4);
  });

  it("heroes outside the group lose nothing", () => {
    expect(splitLoss({ a: 10, z: 10 }, ["a"], 4).gold).toEqual({ a: 6, z: 10 });
  });
});

describe("DEC-120 the reward card by foe level", () => {
  it("the 1.0 level-3 deck is gold only: no card (C4/03 EV-01)", () => {
    expect(rewardCardFor(3)).toBeNull();
  });

  it("another level draws the 1.0 placeholder card, a healing potion", () => {
    expect(rewardCardFor(1)).toEqual({ id: "potion", name: "Healing potion", placeholder: true });
    expect(rewardCardFor(2)?.id).toBe("potion");
  });
});

describe("DEC-555 a step is +1 level and lethal is the top", () => {
  it("a step adds exactly one level", () => {
    expect(stepFoe(2, true)).toEqual({ from: 2, to: 3, stepped: true });
  });

  it("no step leaves the level", () => {
    expect(stepFoe(2, false)).toEqual({ from: 2, to: 2, stepped: false });
  });

  it("a lethal foe never steps", () => {
    expect(stepFoe(LETHAL_FOE_LEVEL, true)).toEqual({
      from: LETHAL_FOE_LEVEL,
      to: LETHAL_FOE_LEVEL,
      stepped: false,
    });
  });
});
