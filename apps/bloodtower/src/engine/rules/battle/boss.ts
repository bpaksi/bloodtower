/*
 * C5 / 02 (DEC-567, DEC-688): what makes the Tower's adversary a boss. Rules only: his name, traits
 * and ability number come from the story pack's `adversary`, his level from the base tuning.
 */

export type BossCard = {
  id: string;
  name: string;
  /** Hit points the card takes. Null: the foe's level, and twice it for a Rend (DEC-557). */
  hit: number | null;
  rend?: boolean;
};

const claw = (n: number): BossCard => ({ id: `claw-${n}`, name: "Claw", hit: null });
const rend = (n: number): BossCard => ({ id: `rend-${n}`, name: "Rend", hit: null, rend: true });

/**
 * DEC-567: built like a foe's 8 cards (DEC-557) with two Rends and no Falter. A trait card is a Claw
 * `traitExtra` bigger (DEC-688). Sweep and Howl are not in the engine for any foe yet, so their two
 * places hold plain Claws.
 */
export const bossDeck = (
  level: number,
  traits: readonly string[],
  traitExtra: number,
): BossCard[] => [
  ...[1, 2, 3, 4].map(claw),
  ...traits.map((trait) => ({
    id: `trait-${trait.toLowerCase()}`,
    name: trait,
    hit: level + traitExtra,
  })),
  rend(1),
  rend(2),
];

/**
 * DEC-567: how many phase changes are due with `left` wounds of `start`: one at two thirds or less,
 * a second at one third or less. Whole numbers only, so no rounding decides a line.
 */
export const bossPhasesDue = (start: number, left: number): number =>
  [2, 1].filter((thirds) => left * 3 <= start * thirds).length;

/** DEC-688: Crushing blow makes a lost round's hit `amount` bigger, and 1 more at each phase. */
export const crushingBlow = (amount: number, phases: number): number => amount + phases;
