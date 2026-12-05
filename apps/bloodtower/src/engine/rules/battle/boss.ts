/*
 * C5 / 02 (DEC-567, DEC-688): what makes the Tower's adversary a boss. Rules only: his name and
 * traits are his foe entry, his level and numbers come from the base tuning's `tower.warden`.
 */

/** DEC-557: what a card does besides hit one hero. */
export type CardEffect = "sweep" | "howl";

export type BossCard = {
  id: string;
  name: string;
  /** Hit points the card takes. Null: sized from the foe's level (DEC-557). */
  hit: number | null;
  rend?: boolean;
  effect?: CardEffect;
};

/** A phase line: this share of the starting wound count, rounded down (DEC-567). */
export type PhaseLine = { n: number; d: number };

const claw = (n: number): BossCard => ({ id: `claw-${n}`, name: "Claw", hit: null });
const rend = (n: number): BossCard => ({ id: `rend-${n}`, name: "Rend", hit: null, rend: true });

/**
 * DEC-567: built like a foe's 8 cards (DEC-557) with a second Rend in place of Falter: Claw twice,
 * Sweep, Howl, a Claw `traitExtra` bigger for each trait (DEC-688), and two Rends.
 */
export const bossDeck = (
  level: number,
  traits: readonly string[],
  traitExtra: number,
): BossCard[] => [
  claw(1),
  claw(2),
  { id: "sweep", name: "Sweep", hit: null, effect: "sweep" },
  { id: "howl", name: "Howl", hit: null, effect: "howl" },
  ...traits.map((trait) => ({
    id: `trait-${trait.toLowerCase()}`,
    name: trait,
    hit: level + traitExtra,
  })),
  rend(1),
  rend(2),
];

/** DEC-557: Sweep takes half the level, rounded up, from everyone. */
export const sweepHit = (level: number): number => Math.ceil(level / 2);

/**
 * DEC-567: how many phase changes are due with `left` wounds of `start`: one for each line the count
 * is at or below.
 */
export const bossPhasesDue = (lines: readonly PhaseLine[], start: number, left: number): number =>
  lines.filter((line) => left <= Math.floor((start * line.n) / line.d)).length;

/** DEC-688: what Crushing blow adds to a hit: its number, and more at each phase. */
export const crushingBlow = (hitPoints: number, perPhase: number, phases: number): number =>
  hitPoints + perPhase * phases;
