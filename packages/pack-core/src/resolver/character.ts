import type { Pool } from "../assets.ts";
import type { Presentation, PresentationSlots } from "../character.ts";

const SLOTS = ["portrait", "mouths", "anchor"] as const;
type Slot = (typeof SLOTS)[number];

export type CharacterLayers = {
  readonly story?: Presentation | undefined;
  readonly base?: Presentation | undefined;
};

export type CharacterPresentation = {
  readonly slots: PresentationSlots;
  /** Where each slot came from, e.g. `story[angry]` or `base[default]`. */
  readonly sources: Record<Slot, string>;
};

/**
 * A character's slots for a mood. Each slot is looked up in turn in `story[mood]`, `base[mood]`,
 * `story[default]`, `base[default]`, so a mood that sets only `portrait` still gets `mouths` and
 * `anchor` from further down the chain. Returns `undefined` when neither pack has the character.
 */
export function resolveCharacterPresentation(
  layers: CharacterLayers,
  mood?: string,
): CharacterPresentation | undefined {
  const chain: Array<{ source: string; slots: Partial<PresentationSlots> | undefined }> = [];
  for (const [name, presentation] of [
    ["story", layers.story],
    ["base", layers.base],
  ] as const) {
    const moodSlots =
      mood !== undefined && presentation !== undefined && Object.hasOwn(presentation.moods, mood)
        ? presentation.moods[mood]
        : undefined;
    chain.push({ source: `${name}[${mood}]`, slots: moodSlots });
  }
  for (const [name, presentation] of [
    ["story", layers.story],
    ["base", layers.base],
  ] as const) {
    chain.push({ source: `${name}[default]`, slots: presentation?.default });
  }

  const slots: Partial<Record<Slot, Pool>> = {};
  const sources: Partial<Record<Slot, string>> = {};
  for (const slot of SLOTS) {
    for (const link of chain) {
      const found = link.slots?.[slot];
      if (found !== undefined) {
        slots[slot] = found;
        sources[slot] = link.source;
        break;
      }
    }
  }
  if (slots.portrait === undefined || slots.mouths === undefined || slots.anchor === undefined) {
    return undefined;
  }
  return {
    slots: { portrait: slots.portrait, mouths: slots.mouths, anchor: slots.anchor },
    sources: sources as Record<Slot, string>,
  };
}
