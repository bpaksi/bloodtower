/** What the board and the iPads share about the battle's end beats (C4/11), kept in one place. */

/** The result beats of C4/11: the reward Reveal, Card taken, retreat, fall. Each ends with a tick. */
export const END_BEATS: readonly string[] = ["reward", "taken", "retreat", "fall"];

export const isEndBeat = (kind: string): boolean => END_BEATS.includes(kind);

/** The line under a result beat that has no button (Q-C4-17). */
export const BATTLE_TICK_COPY = "Moves on by itself.";
