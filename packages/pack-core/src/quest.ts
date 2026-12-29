import { z } from "zod";
import { dungeonSchema } from "./dungeon.ts";
import {
  assetIdSchema,
  idSchema,
  kingdomIdSchema,
  questTypeIdSchema,
  spaceIdSchema,
  terrainSchema,
} from "./ids.ts";

/** A region a space can point at (DEC-242, DEC-243). */
export const regionIdSchema = z.string().regex(/^REG-\d{2,}$/, {
  message: "P2-1: a region id is REG- and a number (DEC-243).",
});

/** A name on the board. A label with an id is a region spaces can point at (DEC-242). */
export const regionLabelSchema = z.strictObject({
  id: regionIdSchema.optional(),
  name: z.string().min(1).max(120),
  notes: z.string().max(500).optional(),
});

export const COMPASS_SLOTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** A neighbouring space and, optionally, the compass slot it sits in (DEC-236). */
export const neighbourSchema = z.strictObject({
  to: spaceIdSchema,
  slot: z.enum(COMPASS_SLOTS).nullable().optional(),
});

export const riverCrossingSchema = z.strictObject({
  from: spaceIdSchema,
  to: spaceIdSchema,
  notes: z.string().max(500).optional(),
});

/** A board space with its terrain. */
export const boardSpaceSchema = z.strictObject({
  kingdom: kingdomIdSchema,
  terrain: terrainSchema,
  name: z.string().optional(),
  region: regionIdSchema.optional(),
  neighbours: z.array(neighbourSchema).optional(),
  notes: z.string().max(500).optional(),
});

const boardShape = z.strictObject({
  spaces: z.record(spaceIdSchema, boardSpaceSchema),
  region_labels: z.array(regionLabelSchema).default([]),
  river_crossings: z.array(riverCrossingSchema).default([]),
  draft_note: z.string().max(1000).optional(),
});

/**
 * Board checks. A closed board (a base or runtime pack) resolves every region, neighbour and
 * crossing itself; a story board only adds to its base board, so those refs are checked once the
 * compiler has merged the two.
 */
function checkBoard(board: z.infer<typeof boardShape>, ctx: z.RefinementCtx, closed: boolean) {
  // Own keys only: a space id is never matched against an Object.prototype member.
  const hasSpace = (id: string): boolean => Object.hasOwn(board.spaces, id);
  const regionIds = new Set<string>();
  for (const [index, label] of board.region_labels.entries()) {
    if (label.id === undefined) continue;
    if (regionIds.has(label.id)) {
      ctx.addIssue({
        code: "custom",
        path: ["region_labels", index, "id"],
        message: `P2-1: region ${label.id} is labelled twice.`,
      });
    }
    regionIds.add(label.id);
  }
  for (const [id, space] of Object.entries(board.spaces)) {
    if (!id.startsWith(`${space.kingdom}-`)) {
      ctx.addIssue({
        code: "custom",
        path: ["spaces", id, "kingdom"],
        message: `P2-1: space ${id} kingdom letter must match its id (DEC-225).`,
      });
    }
    if (closed && space.region !== undefined && !regionIds.has(space.region)) {
      ctx.addIssue({
        code: "custom",
        path: ["spaces", id, "region"],
        message: `P2-2: space ${id} points at unknown region ${space.region}.`,
      });
    }
    const slots = new Set<string>();
    for (const [index, neighbour] of (space.neighbours ?? []).entries()) {
      if (closed && !hasSpace(neighbour.to)) {
        ctx.addIssue({
          code: "custom",
          path: ["spaces", id, "neighbours", index, "to"],
          message: `P2-2: space ${id} lists unknown neighbour ${neighbour.to}.`,
        });
      }
      if (neighbour.slot) {
        if (slots.has(neighbour.slot)) {
          ctx.addIssue({
            code: "custom",
            path: ["spaces", id, "neighbours", index, "slot"],
            message: `P2-3: space ${id} gives slot ${neighbour.slot} to two neighbours (DEC-236).`,
          });
        }
        slots.add(neighbour.slot);
      }
    }
  }
  for (const [index, crossing] of closed ? board.river_crossings.entries() : []) {
    for (const end of ["from", "to"] as const) {
      if (!hasSpace(crossing[end])) {
        ctx.addIssue({
          code: "custom",
          path: ["river_crossings", index, end],
          message: `P2-2: river crossing ${crossing.from} to ${crossing.to} names undeclared space ${crossing[end]}.`,
        });
      }
    }
  }
}

/** A board that resolves on its own: a base pack's, or a runtime pack's merged board. */
export const boardSchema = boardShape.superRefine((board, ctx) => checkBoard(board, ctx, true));

/** A story pack's board: spaces and labels it adds to its base board. */
export const storyBoardSchema = boardShape.superRefine((board, ctx) =>
  checkBoard(board, ctx, false),
);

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
    dungeon: dungeonSchema.optional(),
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
    dungeon: dungeonSchema,
  })
  .partial();

export type Board = z.infer<typeof boardSchema>;
export type Placement = z.infer<typeof placementSchema>;
export type Quest = z.infer<typeof questSchema>;
