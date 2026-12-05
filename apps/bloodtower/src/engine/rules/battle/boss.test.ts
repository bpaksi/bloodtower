import { describe, expect, it } from "vitest";
import { bossDeck, bossPhasesDue, crushingBlow, sweepHit } from "./boss.ts";

/** C5 / 02: the Warden's deck and phase lines (DEC-567, DEC-688, DEC-557). */

const TRAITS = ["Melee", "Humanoid"] as const;
const LINES = [
  { n: 2, d: 3 },
  { n: 1, d: 3 },
];

describe("C5/02 EV-01 the deck's shape", () => {
  const deck = bossDeck(5, TRAITS, 1);

  it("is Claw twice, Sweep, Howl, two trait Claws and 2 Rends, with no Falter", () => {
    expect(deck.map((card) => card.id)).toEqual([
      "claw-1",
      "claw-2",
      "sweep",
      "howl",
      "trait-melee",
      "trait-humanoid",
      "rend-1",
      "rend-2",
    ]);
    expect(deck.filter((card) => card.rend)).toHaveLength(2);
    expect(deck.map((card) => card.effect).filter(Boolean)).toEqual(["sweep", "howl"]);
    expect(deck.filter((card) => /falter/i.test(`${card.id} ${card.name}`))).toEqual([]);
  });

  it("has a trait card for each of his traits, a Claw 1 bigger (DEC-688)", () => {
    expect(deck.filter((card) => card.hit === 6).map((card) => card.id)).toEqual([
      "trait-melee",
      "trait-humanoid",
    ]);
  });
});

describe("DEC-557 a Sweep takes half the level, rounded up", () => {
  it.each([
    [4, 2],
    [5, 3],
    [6, 3],
  ])("level %i: %i", (level, hit) => {
    expect(sweepHit(level)).toBe(hit);
  });
});

describe("C5/02 EV-02 the lines are two thirds and one third of the start, rounded down", () => {
  it.each([
    [20, 20, 0],
    [20, 14, 0],
    [20, 13, 1],
    [20, 7, 1],
    [20, 6, 2],
    [20, 0, 2],
    [21, 15, 0],
    [21, 14, 1],
    [21, 8, 1],
    [21, 7, 2],
  ])("start %i, %i left: %i changes", (start, left, due) => {
    expect(bossPhasesDue(LINES, start, left)).toBe(due);
  });
});

describe("C5/02 EV-05 Crushing blow grows by 1 a phase", () => {
  it("is +1, then +2, then +3", () => {
    expect([0, 1, 2].map((phases) => crushingBlow(1, 1, phases))).toEqual([1, 2, 3]);
  });
});
