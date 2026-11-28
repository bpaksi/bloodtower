/*
 * Cursed (DEC-466, C4 / 05-cursed): in each battle round at most 4 of the holder's Advantages count
 * toward their strength, the 4 that help most. The −1 move every corruption gives (DEC-365) is the
 * corruption rule's own and is not here. No imports: the battle's strength rule and the board's
 * "4 of N count" line both read this one choice.
 */

/** One Advantage a hero can bring to a round: an id the board can dim or name, and what it adds. */
export type Advantage = { id: string; value: number };

export const CURSED_ADVANTAGE_LIMIT = 4;

export type CountedAdvantages = {
  /** The Advantages that count, strongest first; a tie keeps the order the hero's hand lists them. */
  counted: Advantage[];
  /** The rest, in the order the hand lists them. Empty when nothing is held back. */
  ignored: Advantage[];
};

/** The `limit` Advantages that help most. Below the limit, every one counts. */
export const countedAdvantages = (
  advantages: readonly Advantage[],
  limit: number = CURSED_ADVANTAGE_LIMIT,
): CountedAdvantages => {
  // Array.prototype.sort is stable, so equal values keep the order the hand lists them.
  const ranked = advantages.map((advantage, order) => ({ advantage, order }));
  ranked.sort((a, b) => b.advantage.value - a.advantage.value);
  const kept = new Set(ranked.slice(0, limit).map((row) => row.order));
  return {
    counted: ranked.slice(0, limit).map((row) => row.advantage),
    ignored: advantages.filter((_, order) => !kept.has(order)),
  };
};
