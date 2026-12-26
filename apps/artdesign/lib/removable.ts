// What may be taken out of a pack for good (#1340). By itself, because the T3 scripts load it in plain
// Node, which cannot read the player's components. Pure.
import { towerPieceSchema } from "@dark-tower/pack-core";
import { isObject } from "./objects.ts";

/** Only what has no file: a draft of what the Tower does, or a mask with no picture yet. */
export const isRemovable = (asset: unknown): boolean =>
  isObject(asset) &&
  asset.type === "atomic" &&
  asset.file === undefined &&
  asset.status !== "final" &&
  (asset.kind === "tower_cue"
    ? asset.status === "draft" && towerPieceSchema.safeParse(asset.tower).success
    : asset.kind === "image" && asset.mask_of !== undefined);
