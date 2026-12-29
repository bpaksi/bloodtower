import { z } from "zod";
import { assetMapSchema, CAPTION_MAX, sourceAssetSchema } from "./assets.ts";
import { beatBindingsSchema, styleSchema } from "./beats/binding.ts";
import { campaignFields, checkLadder } from "./campaign.ts";
import { buildingTypesSchema, questTypesSchema } from "./catalog.ts";
import { partialSourceCharacterSchema, sourceCharacterSchema } from "./character.ts";
import { heroesSchema, sealBoonsSchema } from "./heroes.ts";
import { assetIdSchema, idSchema, semverSchema } from "./ids.ts";
import { overrideSchema } from "./inherit.ts";
import { coverSchema, settingsSchema } from "./metadata.ts";
import { boardSchema, partialQuestSchema, questSchema, storyBoardSchema } from "./quest.ts";
import { checkClosedRefs } from "./refs.ts";
import { checkRoute, packRouteSchema } from "./route.ts";
import { endingsSchema, plainSceneSchema, sceneItemSchema } from "./scenes.ts";
import { towerSchema } from "./tower.ts";
import { tuningSchema } from "./tuning.ts";

export const PACK_V3_FORMAT = "pack-v3" as const;

const collections = {
  characters: z.record(idSchema, sourceCharacterSchema).default({}),
  assets: assetMapSchema(sourceAssetSchema).default({}),
  quests: z.record(idSchema, questSchema).default({}),
};

/** Base-pack gameplay data (DEC-100, DEC-303, DEC-703): the cast, the tables and the seal boons. */
export const baseGameplayFields = {
  cover: coverSchema.optional(),
  building_types: buildingTypesSchema.optional(),
  quest_types: questTypesSchema.optional(),
  heroes: heroesSchema.optional(),
  tuning: tuningSchema.optional(),
  seal_boons: sealBoonsSchema.optional(),
};

/** Optional detour rumour lines (#1147, DEC-974): keyed by open detour quest id, plus fallback. */
export const rumoursSchema = z.strictObject({
  detours: z.record(idSchema, z.string().min(1).max(CAPTION_MAX)).optional(),
  fallback: z.string().min(1).max(CAPTION_MAX).optional(),
});
export type PackRumours = z.infer<typeof rumoursSchema>;

/**
 * Story-pack gameplay data: plain scenes, the items they give and the endings (C3-18), plus the
 * campaign and session structure (chapters, seals, setup, players, start).
 */
export const storyGameplayFields = {
  ...campaignFields,
  cover: coverSchema.optional(),
  settings: settingsSchema.optional(),
  tower: towerSchema.optional(),
  scenes: z.array(plainSceneSchema).optional(),
  items: z.array(sceneItemSchema).optional(),
  endings: endingsSchema.optional(),
  rumours: rumoursSchema.optional(),
  /** Required quests, side jobs and the Tower's trigger (DEC-1043). `checkRoute` holds its rules. */
  route: packRouteSchema.optional(),
};

const common = {
  format: z.literal(PACK_V3_FORMAT),
  id: idSchema,
  version: semverSchema,
  name: z.string().min(1),
  /** The style its beats use when they have none of their own. The compiler strips it. */
  style: styleSchema.optional(),
};

/** A base pack stands alone, so every reference in it has to resolve. */
export const sourceBasePackSchema = z
  .strictObject({
    ...common,
    kind: z.literal("base"),
    board: boardSchema.optional(),
    ...collections,
    ...baseGameplayFields,
    /** Beat Registry bindings: the base layer. */
    beats: beatBindingsSchema.default([]),
  })
  .superRefine(checkClosedRefs);

// Assets are replaced whole or suppressed; a pool extends its base pool by `replace: false` (append).
const assetOverrideSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("replace"), value: sourceAssetSchema }),
  z.strictObject({ op: z.literal("suppress") }),
]);

/** A story pack extends one base pack. Its own entries add; `overrides` change the base's. */
export const sourceStoryPackSchema = z
  .strictObject({
    ...common,
    kind: z.literal("story"),
    extends: idSchema,
    board: storyBoardSchema.optional(),
    ...collections,
    ...storyGameplayFields,
    /** Beat Registry bindings: the story layer, tried before the base layer. */
    beats: beatBindingsSchema.default([]),
    overrides: z
      .strictObject({
        characters: z
          .record(idSchema, overrideSchema(sourceCharacterSchema, partialSourceCharacterSchema))
          .default({}),
        assets: z.record(assetIdSchema, assetOverrideSchema).default({}),
        quests: z.record(idSchema, overrideSchema(questSchema, partialQuestSchema)).default({}),
      })
      .default({ characters: {}, assets: {}, quests: {} }),
  })
  .superRefine(checkRoute)
  .superRefine(checkLadder);

export const sourcePackSchema = z.discriminatedUnion("kind", [
  sourceBasePackSchema,
  sourceStoryPackSchema,
]);

export type SourcePack = z.infer<typeof sourcePackSchema>;
export type SourceBasePack = z.infer<typeof sourceBasePackSchema>;
export type SourceStoryPack = z.infer<typeof sourceStoryPackSchema>;
