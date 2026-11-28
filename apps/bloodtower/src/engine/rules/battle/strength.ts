import { type Advantage, countedAdvantages } from "../corruption/cursed.ts";

export type { Advantage } from "../corruption/cursed.ts";

/**
 * A hero's strength in one battle round: the fight number plus every Advantage that counts. A Cursed
 * hero's count is capped at 4 (DEC-466, `countedAdvantages`); anyone else's is all of them. `counted`
 * and `ignored` tell the board which ones to light and which to dim (Q-C4-05).
 */
export type RoundStrength = {
  strength: number;
  counted: Advantage[];
  ignored: Advantage[];
};

export const roundStrength = (hero: {
  fight: number;
  advantages?: readonly Advantage[];
  cursed?: boolean;
}): RoundStrength => {
  const hand = hero.advantages ?? [];
  const { counted, ignored } = hero.cursed
    ? countedAdvantages(hand)
    : { counted: [...hand], ignored: [] as Advantage[] };
  return {
    strength: hero.fight + counted.reduce((sum, advantage) => sum + advantage.value, 0),
    counted,
    ignored,
  };
};
