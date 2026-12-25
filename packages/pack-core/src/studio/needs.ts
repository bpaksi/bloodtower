import { stat } from "node:fs/promises";
import { join } from "node:path";
import { speakersOf, spokenLines } from "../assets.ts";
import { resolvePresentation } from "../character.ts";
import { errorText, isMediaKind, ownsAsset, type StudioPack } from "./pack.ts";

/** What a pack still lacks before it can ship. */
export type Gap =
  /** A media asset with no file yet. */
  | "media-missing"
  /** A media asset names a file that is not in the pack folder. */
  | "file-missing"
  /** An image of a picture's stack is not in the pack folder, or cannot be read. */
  | "stack-missing"
  /** A draft waiting for the person's review. */
  | "draft"
  /** A pool, or a character's portrait or mouths slot, with no variants. */
  | "pool-empty"
  /** A composite or timeline has a character speak in a mood they do not have. */
  | "mood-missing"
  /** A voiced line uses a mood its character has no voice delivery for. */
  | "mood-voice-missing"
  /** A media file that cannot be read. */
  | "file-unreadable";

export interface Need {
  gap: Gap;
  /** The asset the need is about, when there is one. */
  id?: string;
  /** Where in the pack: `assets.<id>` or `characters.<id>.…`. */
  path: string;
  message: string;
}

const isMissing = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";

/** Slots a character must fill; `anchor` may stay empty. */
const REQUIRED_SLOTS = ["portrait", "mouths"] as const;

async function fileNeed(pack: StudioPack, id: string, file: string): Promise<Need | undefined> {
  const owner = pack.merged.assetOwner[id] ?? pack.merged.id;
  const dir = pack.dirs[owner] ?? pack.dir;
  try {
    if ((await stat(join(dir, file))).isFile()) return undefined;
    return { gap: "file-missing", id, path: `assets.${id}`, message: `${file} is not a file.` };
  } catch (error) {
    if (isMissing(error)) {
      return {
        gap: "file-missing",
        id,
        path: `assets.${id}`,
        message: `${file} is not in pack ${owner}.`,
      };
    }
    return {
      gap: "file-unreadable",
      id,
      path: `assets.${id}`,
      message: `cannot read ${file}: ${errorText(error)}`,
    };
  }
}

/**
 * Everything this pack still needs: media with no file, files not on disk, drafts, empty pools
 * and slots, and moods its composites use that a character lacks. A story pack reports only its
 * own assets and the characters it defines or overrides; its base pack is checked on its own.
 * `withBase` reports the base's too, for a beat that plays both.
 */
export async function findNeeds(
  pack: StudioPack,
  options: { withBase?: boolean } = {},
): Promise<Need[]> {
  const { withBase = false } = options;
  const needs: Need[] = [];
  const { merged } = pack;

  for (const [id, asset] of Object.entries(merged.assets)) {
    if (!withBase && !ownsAsset(pack, id)) continue;
    const path = `assets.${id}`;
    if (asset.type === "pool") {
      if (asset.refs.length === 0) {
        needs.push({ gap: "pool-empty", id, path, message: `pool ${id} has no variants.` });
      }
      continue;
    }
    for (const { character: characterId, mood } of speakersOf(asset)) {
      if (mood === undefined) continue;
      const character = Object.hasOwn(merged.characters, characterId)
        ? merged.characters[characterId]
        : undefined;
      // An unknown character is a broken reference: the compiler reports it.
      if (character === undefined) continue;
      const inPresentation = Object.hasOwn(character.presentation.moods, mood);
      const inVoice = Object.hasOwn(character.voice.moods, mood);
      if (inPresentation || inVoice) continue;
      needs.push({
        gap: "mood-missing",
        id,
        path,
        message: `${id} uses mood ${mood}, which character ${characterId} does not have.`,
      });
    }
    if (asset.type !== "atomic" || !isMediaKind(asset.kind)) continue;
    for (const [index, layer] of (asset.stack ?? []).entries()) {
      const missing = await fileNeed(pack, id, layer.file);
      if (missing === undefined) continue;
      // Not a gap a render can fill: a new take of the picture would drop its whole stack.
      needs.push({ ...missing, gap: "stack-missing", path: `${path}.stack.${index}` });
    }
    if (asset.file === undefined) {
      needs.push({
        gap: "media-missing",
        id,
        path,
        message: `${asset.kind} ${id} has no file yet.`,
      });
      continue;
    }
    const missing = await fileNeed(pack, id, asset.file);
    if (missing) {
      needs.push(missing);
      continue;
    }
    if (asset.status === "draft") {
      needs.push({ gap: "draft", id, path, message: `${id} is a draft waiting for review.` });
    }
  }

  for (const [characterId, character] of Object.entries(merged.characters)) {
    if (!withBase && !pack.ownCharacters.has(characterId)) continue;
    const base = `characters.${characterId}.presentation`;
    for (const slot of REQUIRED_SLOTS) {
      if (character.presentation.default[slot].refs.length === 0) {
        needs.push({
          gap: "pool-empty",
          path: `${base}.default.${slot}`,
          message: `character ${characterId} has no ${slot} variants.`,
        });
      }
    }
    if (character.presentation.default.anchor.refs.length === 0) {
      needs.push({
        gap: "pool-empty",
        path: `${base}.default.anchor`,
        message: `character ${characterId} has no anchor variants.`,
      });
    }
    for (const mood of Object.keys(character.presentation.moods)) {
      const slots = resolvePresentation(character.presentation, mood);
      for (const slot of REQUIRED_SLOTS) {
        if (slots[slot].refs.length === 0) {
          needs.push({
            gap: "pool-empty",
            path: `${base}.moods.${mood}.${slot}`,
            message: `character ${characterId} has no ${slot} variants for mood ${mood}.`,
          });
        }
      }
    }
  }

  // A voiced line in a mood the voice has no delivery for falls back to the base voice.
  const reported = new Set<string>();
  for (const [id, asset] of Object.entries(merged.assets)) {
    for (const { character: characterId, mood } of spokenLines(asset)) {
      if (mood === undefined) continue;
      if (!withBase && !ownsAsset(pack, id) && !pack.ownCharacters.has(characterId)) continue;
      const character = Object.hasOwn(merged.characters, characterId)
        ? merged.characters[characterId]
        : undefined;
      if (character === undefined || Object.hasOwn(character.voice.moods, mood)) continue;
      if (!Object.hasOwn(character.presentation.moods, mood)) continue; // mood-missing above
      const path = `characters.${characterId}.voice.moods.${mood}`;
      if (reported.has(path)) continue;
      reported.add(path);
      needs.push({
        gap: "mood-voice-missing",
        path,
        message: `character ${characterId} has no voice delivery for mood ${mood}, used by ${id}; it falls back to the base voice.`,
      });
    }
  }
  return needs;
}
