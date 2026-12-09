import { z } from "zod";
import { poolSchema } from "./assets.ts";
import { idSchema } from "./ids.ts";

/** Authoring-only description of a character. Stripped from runtime packs. */
export const characterProfileSchema = z.strictObject({
  race: z.string().optional(),
  age: z.union([z.string(), z.number().nonnegative()]).optional(),
  height: z.string().optional(),
  weight: z.string().optional(),
  coloring: z.string().optional(),
  attire: z.string().optional(),
  accent: z.string().optional(),
  cadence: z.string().optional(),
  motivation: z.string().optional(),
  notes: z.string().optional(),
});

export const moodDeliverySchema = z.strictObject({
  style: z.string().optional(),
  pace: z.number().positive().optional(),
  pitch: z.number().optional(),
});

/** Base voice plus per-mood delivery modifiers. */
export const characterVoiceSchema = z.strictObject({
  engine: z.string().optional(),
  voice: z.string().min(1),
  style: z.string().optional(),
  moods: z.record(idSchema, moodDeliverySchema).default({}),
});

/** Every slot is a Pool (0, 1 or N refs). */
export const presentationSlotsSchema = z.strictObject({
  portrait: poolSchema,
  mouths: poolSchema,
  anchor: poolSchema,
});
export const partialPresentationSlotsSchema = presentationSlotsSchema.partial();

export const presentationSchema = z.strictObject({
  default: presentationSlotsSchema,
  /** A mood names only the slots it changes; the rest come from `default`. */
  moods: z.record(idSchema, partialPresentationSlotsSchema).default({}),
});

export const sourceCharacterSchema = z.strictObject({
  name: z.string().min(1),
  profile: characterProfileSchema.default({}),
  voice: characterVoiceSchema,
  presentation: presentationSchema,
});

/**
 * An `extend` override names only the fields it changes. It is built from default-free shapes,
 * because a default would add `profile: {}` or empty `moods` to a parsed override and, merged
 * over the base entry, wipe what the base has.
 */
export const partialSourceCharacterSchema = z
  .strictObject({
    name: z.string().min(1),
    profile: characterProfileSchema,
    voice: characterVoiceSchema.omit({ moods: true }).extend({
      moods: z.record(idSchema, moodDeliverySchema),
    }),
    presentation: z.strictObject({
      default: presentationSlotsSchema,
      moods: z.record(idSchema, partialPresentationSlotsSchema),
    }),
  })
  .partial();

/** Runtime characters drop the authoring profile. */
export const runtimeCharacterSchema = z.strictObject({
  name: z.string().min(1),
  voice: characterVoiceSchema,
  presentation: presentationSchema,
});

export type PresentationSlots = z.infer<typeof presentationSlotsSchema>;
export type Presentation = z.infer<typeof presentationSchema>;
export type SourceCharacter = z.infer<typeof sourceCharacterSchema>;
export type RuntimeCharacter = z.infer<typeof runtimeCharacterSchema>;

/** The slots to show for a mood: the mood's own slots over the defaults. */
export function resolvePresentation(presentation: Presentation, mood?: string): PresentationSlots {
  const overrides = mood === undefined ? undefined : presentation.moods[mood];
  return { ...presentation.default, ...overrides };
}
