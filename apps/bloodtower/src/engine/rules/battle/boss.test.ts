import { describe, expect, it } from "vitest";
import { bossDeck, bossPhasesDue, crushingBlow } from "./boss.ts";

/** C5 / 02: the Warden's deck and phase lines (DEC-567, DEC-688). */

const TRAITS = ["Melee", "Humanoid"] as const;

describe("C5/02 EV-01 the deck's shape", () => {
  const deck = bossDeck(5, TRAITS, 1);

  it("is 8 cards with 2 Rends and no Falter", () => {
    expect(deck).toHaveLength(8);
    expect(new Set(deck.map((card) => card.id)).size).toBe(8);
    expect(deck.filter((card) => card.rend)).toHaveLength(2);
    expect(deck.filter((card) => /falter/i.test(`${card.id} ${card.name}`))).toEqual([]);
  });

  it("has a trait card for each of his traits, a Claw 1 bigger (DEC-688)", () => {
    expect(deck.filter((card) => card.hit === 6).map((card) => card.id)).toEqual([
      "trait-melee",
      "trait-humanoid",
    ]);
  });
});

describe("C5/02 EV-02 the phase lines are two thirds and one third of the start", () => {
  it.each([
    [20, 20, 0],
    [20, 14, 0],
    [20, 13, 1],
    [20, 7, 1],
    [20, 6, 2],
    [21, 15, 0],
    [21, 14, 1],
    [21, 8, 1],
    [21, 7, 2],
  ])("start %i, %i left: %i phases", (start, left, due) => {
    expect(bossPhasesDue(start, left)).toBe(due);
  });
});

describe("C5/02 EV-05 Crushing blow grows by 1 a phase", () => {
  it("is +1, then +2, then +3", () => {
    expect([0, 1, 2].map((phases) => crushingBlow(1, phases))).toEqual([1, 2, 3]);
  });
});
