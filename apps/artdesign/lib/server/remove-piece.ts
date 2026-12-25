// Taking a piece out of the pack for good (#1340). A draft Tower cue and an empty mask both stop a
// release, whether a beat plays them or not, and neither has a file that would go with it. Nothing
// else can be removed here, and nothing that any pack still names. Server-only.
import { towerPieceSchema } from "@dark-tower/pack-core";
import { errorText, GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import type { Config } from "./config.ts";
import { rawOf, writePack } from "./edit.ts";
import { listPacks, readAuthoring, readPackFile, type Workspace } from "./packs.ts";

/** Does it name the id anywhere? A story's override and a switched-off variant name it by a key. */
const names = (value: unknown, id: string): boolean =>
  value === id ||
  (Array.isArray(value)
    ? value.some((item) => names(item, id))
    : isObject(value) &&
      (Object.hasOwn(value, id) || Object.values(value).some((item) => names(item, id))));

/** Only what nobody made a file for: a draft of what the Tower does, or a mask with no picture yet. */
export const isRemovable = (asset: unknown): boolean =>
  isObject(asset) &&
  asset.type === "atomic" &&
  asset.file === undefined &&
  asset.status !== "final" &&
  (asset.kind === "tower_cue"
    ? asset.status === "draft" && towerPieceSchema.safeParse(asset.tower).success
    : asset.kind === "image" && asset.mask_of !== undefined);

export async function removePiece(config: Config, ws: Workspace, id: string): Promise<void> {
  const next = rawOf(ws);
  const assets = isObject(next.assets) ? next.assets : {};
  if (!Object.hasOwn(assets, id)) {
    const inBase = ws.mode === "story" && ws.rows.some((row) => row.key === `assets:${id}`);
    throw new GfError(
      inBase ? "GF_BASE_READONLY" : "GF_ROW_UNKNOWN",
      inBase
        ? "This piece belongs to the base pack, which is read-only while a story is open."
        : "This piece is no longer in the pack.",
    );
  }
  if (!isRemovable(assets[id]))
    throw new GfError(
      "GF_NOT_EDITABLE",
      "Only a draft Tower cue, or a mask with no picture yet, can be removed.",
    );
  delete assets[id];
  for (const pack of await listPacks(config)) {
    const own = pack.dir === ws.active.dir;
    let used: boolean;
    try {
      if (pack.error !== undefined) throw new Error(pack.error);
      const { disabled, bindings } = await readAuthoring(pack.dir);
      used = names([own ? next : await readPackFile(pack.dir), disabled, bindings], id);
    } catch (error) {
      throw new GfError(
        "GF_PACK_READ",
        `Nothing was removed. ${pack.dir} cannot be read, and it may use this piece: ${errorText(error)}`,
        { cause: error },
      );
    }
    if (used)
      throw new GfError(
        "GF_NOT_EDITABLE",
        `Nothing was removed. ${pack.name ?? pack.id} still uses this piece.`,
      );
  }
  await writePack(ws, next);
}
