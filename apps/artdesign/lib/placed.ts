// A take placed on the desk before the beat is saved (#1305). The new piece in the author's draft names
// the take in place of a file, so undo, recovery and the save all carry it. The save copies the take
// into the pack, and no such name is ever written there. Pure.
import type { SourceAsset } from "@dark-tower/pack-core";

const TAKE = /^take:([a-f0-9-]{36})\.(ogg|mp3|wav|m4a)$/;

export const takeFile = (take: { id: string; sound?: string | undefined }): string =>
  `take:${take.id}.${take.sound}`;

/** The take a draft's file stands for. */
export const takeIn = (file: unknown): { id: string; type: string } | undefined => {
  const [, id, type] = (typeof file === "string" && TAKE.exec(file)) || [];
  return id && type ? { id, type } : undefined;
};
export const takeOf = (asset: SourceAsset | undefined) =>
  asset?.type === "atomic" ? takeIn(asset.file) : undefined;

/** Where the page gets a take's file. */
export const takeUrl = (pack: string, assetId: string, take: string): string =>
  `/api/workbench?${new URLSearchParams({ pack, row: `assets:${assetId}`, id: take, size: "full" })}`;

/** A readable id for a piece from what it holds: "Mild Wind" in the beat `arrive` is `beat.arrive.mild-wind`. */
export function pieceId(binding: string, title: string, taken: (id: string) => boolean): string {
  const slug =
    title
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "sound";
  for (let n = 1; ; n++) {
    const id = `beat.${binding}.${slug}${n === 1 ? "" : `-${n}`}`;
    if (!taken(id)) return id;
  }
}
