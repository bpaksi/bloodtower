import { z } from "zod";
import {
  assetIdSchema,
  idSchema,
  kingdomIdSchema,
  questTypeIdSchema,
  spaceIdSchema,
  terrainSchema,
} from "./ids.ts";

/** A board space with its terrain. */
export const boardSpaceSchema = z.strictObject({
  kingdom: kingdomIdSchema,
  terrain: terrainSchema,
  name: z.string().optional(),
});

export const boardSchema = z
  .strictObject({
    spaces: z.record(spaceIdSchema, boardSpaceSchema),
  })
  .superRefine((board, ctx) => {
    for (const [id, space] of Object.entries(board.spaces)) {
      if (!id.startsWith(`${space.kingdom}-`)) {
        ctx.addIssue({
          code: "custom",
          path: ["spaces", id, "kingdom"],
          message: `P2-1: space ${id} kingdom letter must match its id (DEC-225).`,
        });
      }
    }
  });

/** `space: "random"` lets the engine pick a space in the kingdom, optionally by terrain. */
export const placementSchema = z.strictObject({
  kingdom: kingdomIdSchema,
  space: z.union([z.literal("random"), spaceIdSchema]),
  terrain: terrainSchema.optional(),
});

export const questSchema = z
  .strictObject({
    name: z.string().min(1),
    type: questTypeIdSchema,
    place: placementSchema,
    /** A named character boss. */
    boss: idSchema.optional(),
    scene: assetIdSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const { space, kingdom } = value.place;
    if (space !== "random" && !space.startsWith(`${kingdom}-`)) {
      ctx.addIssue({
        code: "custom",
        path: ["place", "space"],
        message: "the space must be in the placement's kingdom.",
      });
    }
  });
export const partialQuestSchema = z
  .strictObject({
    name: z.string().min(1),
    type: questTypeIdSchema,
    place: placementSchema,
    boss: idSchema,
    scene: assetIdSchema,
  })
  .partial();

export type Placement = z.infer<typeof placementSchema>;
export type Quest = z.infer<typeof questSchema>;
