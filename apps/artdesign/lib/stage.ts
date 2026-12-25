// The `<StagePlayer />` library for the open pack, built from the list's rows plus an editor's
// unsaved draft, so the preview plays what the author sees. Pure and client-safe.
import type { BeatLookup, RuntimeAsset, SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { resolveAsset, type StageLibrary } from "@dark-tower/stage-player";
import { takeOf, takeUrl } from "./placed.ts";
import type { Row } from "./rows.ts";

/** The asset id the editors use for a synthetic preview asset (a character's speaker line). */
export const PREVIEW_ID = "artdesign-preview";

export const packMediaUrl = (pack: string, file: string): string =>
  `/api/media?pack=${encodeURIComponent(pack)}&file=${encodeURIComponent(file)}`;

export type Draft = {
  assets?: Readonly<Record<string, SourceAsset>> | undefined;
  characters?: Readonly<Record<string, SourceCharacter>> | undefined;
};

/** The other files of a piece: the images of its stack, and a recording's mouth map. */
function besideOf(value: unknown): string[] {
  const { stack, mouth_map: map } = value as { stack?: unknown; mouth_map?: unknown };
  const layers: unknown[] = Array.isArray(stack) ? stack : [];
  const files = layers.map((layer) => (layer as { file?: unknown } | null)?.file);
  return [...files, map].filter((file) => typeof file === "string");
}

/**
 * Effective assets and characters (suppressed entries left out), the draft laid over them, and a
 * `resolveUrl` that serves each media file from the pack that owns it. A file only the draft names
 * is looked for in the open pack.
 */
export function stageLibraryOf(
  rows: readonly Row[],
  activePack: string,
  draft: Draft = {},
): StageLibrary {
  const assets: Record<string, RuntimeAsset> = {};
  const characters: Record<string, SourceCharacter> = {};
  const owners = new Map<string, string>();
  const takes = new Map<string, string>();
  for (const row of rows) {
    if (row.suppressed) continue;
    if (row.section === "assets") {
      assets[row.id] = row.value as RuntimeAsset;
      if (row.media !== undefined)
        for (const file of [row.media.file, ...besideOf(row.value)])
          owners.set(file, row.media.pack);
    } else if (row.section === "characters") {
      characters[row.id] = row.value as SourceCharacter;
    }
  }
  for (const [id, asset] of Object.entries(draft.assets ?? {})) {
    assets[id] = asset as RuntimeAsset;
    const take = takeOf(asset);
    if (take && asset.type === "atomic" && asset.file)
      takes.set(asset.file, takeUrl(activePack, id, take.id));
  }
  for (const [id, character] of Object.entries(draft.characters ?? {})) {
    characters[id] = character;
  }
  return {
    assets,
    characters,
    resolveUrl: (file) => takes.get(file) ?? packMediaUrl(owners.get(file) ?? activePack, file),
  };
}

/** The pack that serves a file, as `stageLibraryOf` decides it. */
export function ownerOf(rows: readonly Row[], activePack: string, file: string): string {
  const row = rows.find((item) => item.media?.file === file);
  return row?.media?.pack ?? activePack;
}

/** What a ref plays, its lists drawn as the player draws them. A missing one is the player's to tell. */
export const lookupIn =
  (library: StageLibrary): BeatLookup =>
  (id) =>
    resolveAsset(library, id, {}, [])?.asset;
