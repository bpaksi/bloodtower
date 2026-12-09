import { z } from "zod";
import { assetMapSchema, sourceAssetSchema } from "./assets.ts";
import { partialSourceCharacterSchema, sourceCharacterSchema } from "./character.ts";
import { assetIdSchema, idSchema, semverSchema } from "./ids.ts";
import { overrideSchema } from "./inherit.ts";
import { boardSchema, partialQuestSchema, questSchema } from "./quest.ts";
import { checkClosedRefs } from "./refs.ts";

export const PACK_V3_FORMAT = "pack-v3" as const;

const collections = {
  characters: z.record(idSchema, sourceCharacterSchema).default({}),
  assets: assetMapSchema(sourceAssetSchema).default({}),
  quests: z.record(idSchema, questSchema).default({}),
};

const common = {
  format: z.literal(PACK_V3_FORMAT),
  id: idSchema,
  version: semverSchema,
  name: z.string().min(1),
};

/** A base pack stands alone, so every reference in it has to resolve. */
export const sourceBasePackSchema = z
  .strictObject({
    ...common,
    kind: z.literal("base"),
    board: boardSchema.optional(),
    ...collections,
  })
  .superRefine(checkClosedRefs);

// Assets are replaced whole or suppressed; a pool extends its base pool by `replace: false` (append).
const assetOverrideSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("replace"), value: sourceAssetSchema }),
  z.strictObject({ op: z.literal("suppress") }),
]);

/** A story pack extends one base pack. Its own entries add; `overrides` change the base's. */
export const sourceStoryPackSchema = z.strictObject({
  ...common,
  kind: z.literal("story"),
  extends: idSchema,
  board: boardSchema.optional(),
  ...collections,
  overrides: z
    .strictObject({
      characters: z
        .record(idSchema, overrideSchema(sourceCharacterSchema, partialSourceCharacterSchema))
        .default({}),
      assets: z.record(assetIdSchema, assetOverrideSchema).default({}),
      quests: z.record(idSchema, overrideSchema(questSchema, partialQuestSchema)).default({}),
    })
    .default({ characters: {}, assets: {}, quests: {} }),
});

export const sourcePackSchema = z.discriminatedUnion("kind", [
  sourceBasePackSchema,
  sourceStoryPackSchema,
]);

export type SourcePack = z.infer<typeof sourcePackSchema>;
export type SourceBasePack = z.infer<typeof sourceBasePackSchema>;
export type SourceStoryPack = z.infer<typeof sourceStoryPackSchema>;
