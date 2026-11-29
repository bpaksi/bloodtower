import { ITEM_NAMES, POTION } from "../items/index.ts";

/*
 * What a battle's end gives or takes (C4 / 03-retreat-fall-reward). Plain numbers in, plain numbers
 * out: nothing here reads the sheets, the table or the tower. The heroes are always listed in seat
 * order, which settles every tie (DEC-646, DEC-556).
 */

/** Gold by hero id. A hero missing from the map holds 0. */
export type GoldMap = Record<string, number>;

const held = (gold: GoldMap, heroId: string): number => gold[heroId] ?? 0;

/** The first hero in seat order holding the most (`most`) or the least gold. */
const pickBy = (gold: GoldMap, heroes: readonly string[], most: boolean): string => {
  let chosen = heroes[0] as string;
  for (const id of heroes) {
    const better = most ? held(gold, id) > held(gold, chosen) : held(gold, id) < held(gold, chosen);
    if (better) chosen = id;
  }
  return chosen;
};

/**
 * DEC-120, DEC-178, DEC-646: `amount` split evenly across `heroes`; the whole remainder goes to the
 * poorest hero after the shares, a tie to the first in seat order.
 */
export const splitGain = (gold: GoldMap, heroes: readonly string[], amount: number): GoldMap => {
  const next: GoldMap = { ...gold };
  if (heroes.length === 0 || amount <= 0) return next;
  const share = Math.floor(amount / heroes.length);
  for (const id of heroes) next[id] = held(next, id) + share;
  const remainder = amount - share * heroes.length;
  if (remainder > 0) {
    const poorest = pickBy(next, heroes, false);
    next[poorest] = held(next, poorest) + remainder;
  }
  return next;
};

export type LossSplit = {
  gold: GoldMap;
  /** The gold the heroes gave up. */
  paid: number;
  /** The gold they could not give: never passed to another hero (DEC-177). */
  short: number;
};

/**
 * DEC-177, DEC-179, DEC-646: `amount` split evenly across `heroes`, each losing at most what they
 * hold; the whole remainder comes from the richest hero after the shares (a tie, the first in seat
 * order), also at most what they hold. No shortfall is passed on.
 */
export const splitLoss = (gold: GoldMap, heroes: readonly string[], amount: number): LossSplit => {
  const next: GoldMap = { ...gold };
  if (heroes.length === 0 || amount <= 0) {
    return { gold: next, paid: 0, short: Math.max(0, amount) };
  }
  const share = Math.floor(amount / heroes.length);
  let paid = 0;
  for (const id of heroes) {
    const take = Math.min(share, held(next, id));
    next[id] = held(next, id) - take;
    paid += take;
  }
  const remainder = amount - share * heroes.length;
  if (remainder > 0) {
    const richest = pickBy(next, heroes, true);
    const take = Math.min(remainder, held(next, richest));
    next[richest] = held(next, richest) - take;
    paid += take;
  }
  return { gold: next, paid, short: amount - paid };
};

/** DEC-555, DEC-314: the RtDT statuses panicked, aggressive, savage, lethal. Lethal is the top. */
export const LETHAL_FOE_LEVEL = 4;

export type FoeStep = { from: number; to: number; stepped: boolean };

/** DEC-555: a hit step-up roll adds exactly one level; a lethal foe never steps. */
export const stepFoe = (level: number, rolled: boolean): FoeStep => {
  const stepped = rolled && level < LETHAL_FOE_LEVEL;
  return { from: level, to: stepped ? level + 1 : level, stepped };
};

export type RewardCard = {
  id: string;
  name: string;
  /** The 1.0 deck is a stand-in until the reward decks are ruled (DEC-120): always true for now. */
  placeholder: boolean;
};

/** DEC-120 (Bob, 2026-11-27): the 1.0 level-3 reward deck is gold only. */
const GOLD_ONLY_LEVELS: readonly number[] = [3];

/**
 * The card a won battle draws, or null. Level 3 is gold only (ruled). The other levels' decks are
 * not ruled yet, so each draws the one card 1.0 has, the healing potion, as a placeholder.
 */
export const rewardCardFor = (level: number): RewardCard | null =>
  GOLD_ONLY_LEVELS.includes(level)
    ? null
    : { id: POTION, name: ITEM_NAMES[POTION] ?? POTION, placeholder: true };
