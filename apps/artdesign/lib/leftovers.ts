// What the beat desk leaves in a pack when a beat changes (#1340): a Tower cue no beat plays any more, and
// a mask that never got its picture. Both are drafts of nothing, and each stops a release. Pure.
import { towerPieceSchema } from "@dark-tower/pack-core";
import { opening } from "./names.ts";
import { isObject } from "./objects.ts";
import type { Row } from "./rows.ts";
import { cueName } from "./tower-pieces.ts";

/** Only what has no file: a draft of what the Tower does, or a mask with no picture yet. */
export const isRemovable = (asset: unknown): boolean =>
  isObject(asset) &&
  asset.type === "atomic" &&
  asset.file === undefined &&
  asset.status !== "final" &&
  (asset.kind === "tower_cue"
    ? asset.status === "draft" && towerPieceSchema.safeParse(asset.tower).success
    : asset.kind === "image" && asset.mask_of !== undefined);

export type Leftover = { id: string; name: string; what: string };

/** The ones of the open pack that none of its beats play. */
export function leftoversOf(
  rows: readonly Row[],
  used: ReadonlySet<string>,
  nameOf: (assetId: string) => string,
): Leftover[] {
  return rows.flatMap((row): Leftover[] => {
    if (row.section !== "assets" || row.readOnly || row.suppressed || used.has(row.id)) return [];
    const { value } = row;
    if (!isRemovable(value) || !isObject(value)) return [];
    const { data } = towerPieceSchema.safeParse(value.tower);
    if (data) {
      const said = typeof value.lore === "string" ? opening(value.lore) : undefined;
      return [
        {
          id: row.id,
          name: said ?? opening(cueName(data)) ?? cueName(data),
          what: data.kind === "sound" ? "Tower sound, draft" : "Tower lights, draft",
        },
      ];
    }
    return [
      { id: row.id, name: `Mask for ${nameOf(String(value.mask_of))}`, what: "No picture yet" },
    ];
  });
}
