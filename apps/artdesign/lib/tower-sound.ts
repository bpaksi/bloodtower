// The Tower's own sounds as the desk lists them (#1340). Bob's words come first, then the card's, and what
// an AI heard is always marked as that (DEC-845). Pure.

export type TowerSound = {
  number: number;
  name: string;
  /** The Tower's own group, such as Foe. */
  group: string;
  tone?: string | undefined;
  /** What the card says it sounds like, in Bob's or the design's words. */
  soundsLike?: string | undefined;
  /** What an AI heard. Nobody has approved it. */
  heard?: string | undefined;
  /** Timed on the card. */
  lengthMs?: number | undefined;
  /** What was added here, on this Mac. */
  mine?: { note?: string | undefined; lengthMs?: number | undefined } | undefined;
};

export const SOUND_NOTE_MAX = 500;
export const SOUND_MAX_MS = 60_000;

/** How long it lasts, or undefined when nobody has timed it. It is never taken for zero. */
export const soundLength = (sound: TowerSound | undefined): number | undefined =>
  sound?.mine?.lengthMs ?? sound?.lengthMs;

export const lengthWords = (ms: number | undefined): string =>
  ms === undefined ? "Not timed" : `${(ms / 1000).toFixed(1)} s`;

/** Every sound that has all the words, in its name, group, tone or any description. */
export function findSounds(sounds: readonly TowerSound[], words: string): TowerSound[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return sounds.filter((sound) => {
    const text = [
      sound.number,
      sound.name,
      sound.group,
      sound.tone,
      sound.mine?.note,
      sound.soundsLike,
      sound.heard,
    ]
      .filter((part) => part !== undefined)
      .join(" ")
      .toLowerCase();
    return wanted.every((word) => text.includes(word));
  });
}
