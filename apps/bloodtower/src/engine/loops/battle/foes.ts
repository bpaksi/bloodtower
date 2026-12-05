import type { PackAdversary } from "../../../protocols/pack-v2/index.ts";
import { bossDeck } from "../../rules/battle/boss.ts";
import type { FoeInput, RoundCard } from "./loop.ts";

/*
 * The foes of 1.0 until the A1 art run and the pack's foe entries land (Q-C4-15, C5). A pack has no
 * foe entries yet, so one placeholder foe stands for each level: a name, two traits from DEC-068's
 * set (DEC-579) and the eight round cards (DEC-649). Every card hits the foe's level (DEC-703).
 * The painting is the pack's `foe.level-N` still, drawn by the board from `level`; the names and traits follow what
 * those four paintings show (Bob, 2026-12-03, #671).
 */

export const FOE_TRAITS = ["Beast", "Magic", "Humanoid", "Melee", "Undead", "Stealth"] as const;

export type FoeEntry = {
  id: string;
  name: string;
  /** Two traits (DEC-068). */
  traits: [string, string];
};

const ENTRIES: Record<number, FoeEntry> = {
  1: { id: "foe-level-1", name: "Road Raiders", traits: ["Humanoid", "Melee"] },
  2: { id: "foe-level-2", name: "Moor Raiders", traits: ["Humanoid", "Stealth"] },
  3: { id: "foe-level-3", name: "Sworn Guard", traits: ["Humanoid", "Melee"] },
  4: { id: "foe-level-4", name: "Tower Oathsworn", traits: ["Humanoid", "Magic"] },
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

/** What a retreat keeps of the adversary besides his level and wounds (DEC-567). */
export type BossKept = { start?: number; phases?: number };

/** The Tower's adversary as a battle's foe: the story names them, the boss rules deal the deck. */
export const bossInput = (
  adversary: PackAdversary,
  level: number,
  traitExtra: number,
  kept: BossKept = {},
): FoeInput => ({
  id: adversary.id,
  level,
  cards: bossDeck(level, adversary.traits, traitExtra),
  boss: { crushing: adversary.ability.amount, ...kept },
});

export const foeInput = (level: number, disaster: boolean): FoeInput => {
  const entry = foeEntry(level);
  return { id: entry.id, level, cards: foeCards(), disaster };
};
