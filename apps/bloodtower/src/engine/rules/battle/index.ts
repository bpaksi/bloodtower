import { type BattleTuning, DEFAULT_ODDS_BANDS, type OddsBands } from "./tuning.ts";

export * from "./tuning.ts";

export type RoughOdds = "Grim" | "Even" | "Good";

/** Safe read of `oddsBands` so checkpoints saved before #1399 never crash on Continue (DEC-675). */
export const oddsBandsOf = (t: BattleTuning): OddsBands => t.oddsBands ?? DEFAULT_ODDS_BANDS;

/** DEC-312: rough odds read in words, never a percent. */
export const roughOdds = (t: BattleTuning, probability: number): RoughOdds => {
  const { grimMax, evenMax } = oddsBandsOf(t);
  return probability < grimMax ? "Grim" : probability < evenMax ? "Even" : "Good";
};

/** MEC-024, DEC-678: 4 a level, +1 per hero present after the first. A lone foe's wounds too. */
export const foeWounds = (t: BattleTuning, level: number, heroesPresent: number): number =>
  t.perLevel * level + t.perExtraHero * Math.max(0, heroesPresent - 1);

/**
 * DEC-701: strength / (strength + level x heroes present / divisor), kept between the min and max
 * percent. Never read as 0 or 1: a round is always a chance.
 */
export const roundOdds = (
  t: BattleTuning,
  strength: number,
  level: number,
  heroesPresent: number,
): number => {
  const floor = t.oddsMinPercent / 100;
  const ceil = t.oddsMaxPercent / 100;
  const against = (level * heroesPresent) / t.heroesDivisor;
  const total = strength + against;
  const raw = total > 0 ? strength / total : floor;
  return Math.min(ceil, Math.max(floor, raw));
};

/** OPT-010: a won round cuts half the round's strength, rounded up, at least the minimum. */
export const wonRoundCut = (t: BattleTuning, strength: number): number =>
  Math.max(t.wonRoundMinimum, Math.ceil(strength / 2));

/** DEC-547: 2 x the foe's level; a disaster foe pays double. */
export const rewardGold = (t: BattleTuning, level: number, disaster: boolean): number =>
  t.goldPerLevelWon * level * (disaster ? 2 : 1);

/** DEC-177, DEC-179: 2 x the foe's level. The caller splits and caps it across the purse. */
export const fallGoldLoss = (t: BattleTuning, level: number): number => t.goldPerLevelLost * level;
