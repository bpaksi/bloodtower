import type { FoeInput, RoundCard } from "./loop.ts";

/*
 * The foes of 1.0 until the A1 art run and the pack's foe entries land (Q-C4-15, C5). A pack has no
 * foe entries yet, so one placeholder foe stands for each level: a name, two traits from DEC-068's
 * set (DEC-579) and the eight round cards (DEC-649). Every card hits the foe's level (DEC-703).
 * The painting is one placeholder per level, drawn by the board from `level`.
 */

export const FOE_TRAITS = ["Beast", "Magic", "Humanoid", "Melee", "Undead", "Stealth"] as const;

export type FoeEntry = {
  id: string;
  name: string;
  /** Two traits (DEC-068). */
  traits: [string, string];
};

const ENTRIES: Record<number, FoeEntry> = {
  1: { id: "foe-level-1", name: "Cave Wolves", traits: ["Beast", "Melee"] },
  2: { id: "foe-level-2", name: "Barrow Wights", traits: ["Undead", "Melee"] },
  3: { id: "foe-level-3", name: "Hex Witches", traits: ["Humanoid", "Magic"] },
  4: { id: "foe-level-4", name: "Night Stalkers", traits: ["Humanoid", "Stealth"] },
};

/** A level past the table reuses the last entry's traits and takes the level in its name. */
export const foeEntry = (level: number): FoeEntry => {
  const known = ENTRIES[level];
  if (known) return known;
  const last = ENTRIES[4] as FoeEntry;
  return { ...last, id: `foe-level-${level}`, name: `${last.name} (level ${level})` };
};

export const foeCards = (): RoundCard[] =>
  Array.from({ length: 8 }, (_, i) => ({
    id: `round-${i + 1}`,
    name: `Strike ${i + 1}`,
    hit: null,
  }));

export const foeInput = (level: number, disaster: boolean): FoeInput => {
  const entry = foeEntry(level);
  return { id: entry.id, level, cards: foeCards(), disaster };
};
