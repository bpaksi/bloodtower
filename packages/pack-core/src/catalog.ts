import { z } from "zod";
import { buildingTypeIdSchema, questTypeIdSchema } from "./ids.ts";

/** A building type the pack names (citadel, sanctuary, village, bazaar). */
export const buildingTypeSchema = z.strictObject({
  id: buildingTypeIdSchema,
  name: z.string().min(1).max(80),
});

/** A quest type the pack names (tomb, cave, ...). */
export const questTypeSchema = z.strictObject({
  id: questTypeIdSchema,
  name: z.string().min(1).max(80),
});

export const buildingTypesSchema = z.array(buildingTypeSchema).min(1);
export const questTypesSchema = z.array(questTypeSchema).min(1);

export type BuildingType = z.infer<typeof buildingTypeSchema>;
export type QuestType = z.infer<typeof questTypeSchema>;
