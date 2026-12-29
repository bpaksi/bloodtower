import { z } from "zod";
import { assetMapSchema, runtimeAssetSchema } from "./assets.ts";
import { runtimeBeatLayersSchema } from "./beats/binding.ts";
import { checkLadder } from "./campaign.ts";
import { runtimeCharacterSchema } from "./character.ts";
import { idSchema, semverSchema } from "./ids.ts";
import { boardSchema, questSchema } from "./quest.ts";
import { checkClosedRefs } from "./refs.ts";
import { checkRoute } from "./route.ts";
import { baseGameplayFields, storyGameplayFields } from "./source.ts";

export const PACK_V3_RUNTIME_FORMAT = "pack-v3-runtime" as const;

/**
 * A Compiled Runtime Pack: base and story already merged, so it is flat and every reference
 * resolves inside it. Authoring-only text (character profiles, asset prompts, lore) is gone,
 * and media files are paths relative to the pack folder.
 */
export const runtimePackSchema = z
  .strictObject({
    format: z.literal(PACK_V3_RUNTIME_FORMAT),
    id: idSchema,
    version: semverSchema,
    name: z.string().min(1),
    /** The source packs this was compiled from, base first. */
    compiledFrom: z.array(idSchema).min(1).max(2),
    board: boardSchema.optional(),
    characters: z.record(idSchema, runtimeCharacterSchema),
    assets: assetMapSchema(runtimeAssetSchema),
    quests: z.record(idSchema, questSchema),
    ...baseGameplayFields,
    ...storyGameplayFields,
    /** Beat bindings by layer: pass `beats` straight to `resolveBeat` (story before base). */
    beats: runtimeBeatLayersSchema,
    /**
     * Base-only beats whose source had draft, missing-file, or empty-mask pieces in a dev compile
     * (omitted when empty and in release compiles).
     */
    incompleteBeats: z.array(z.string().min(1)).optional(),
  })
  .superRefine(checkClosedRefs)
  .superRefine(checkRoute)
  .superRefine(checkLadder);

export type RuntimePack = z.infer<typeof runtimePackSchema>;
