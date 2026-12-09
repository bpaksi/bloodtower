import { stat } from "node:fs/promises";
import { join } from "node:path";
import { resolvePresentation } from "../character.ts";
import { errorText, isMediaKind, ownsAsset, type StudioPack } from "./pack.ts";

/** What a pack still lacks before it can ship. */
export type Gap =
  /** A media asset with no file yet. */
  | "media-missing"
  /** A media asset names a file that is not in the pack folder. */
  | "file-missing"
  /** A draft waiting for the person's review. */
  | "draft"
  /** A pool, or a character's portrait or mouths slot, with no variants. */
  | "pool-empty"
  /** A composite's speaker names a mood its character does not have. */
  | "mood-missing"
  /** A voiced composite uses a mood its character has no voice delivery for. */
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
 */
export async function findNeeds(pack: StudioPack): Promise<Need[]> {
  const needs: Need[] = [];
  const { merged } = pack;

  for (const [id, asset] of Object.entries(merged.assets)) {
    if (!ownsAsset(pack, id)) continue;
    const path = `assets.${id}`;
    if (asset.type === "pool") {
      if (asset.refs.length === 0) {
        needs.push({ gap: "pool-empty", id, path, message: `pool ${id} has no variants.` });
      }
      continue;
    }
    if (asset.type === "composite") {
      const speaker = asset.layers.speaker;
      if (speaker?.mood === undefined) continue;
      const character = Object.hasOwn(merged.characters, speaker.character)
        ? merged.characters[speaker.character]
        : undefined;
      // An unknown character is a broken reference: the compiler reports it.
      if (character === undefined) continue;
      const inPresentation = Object.hasOwn(character.presentation.moods, speaker.mood);
      const inVoice = Object.hasOwn(character.voice.moods, speaker.mood);
      if (!inPresentation && !inVoice) {
        needs.push({
          gap: "mood-missing",
          id,
          path,
          message: `${id} uses mood ${speaker.mood}, which character ${speaker.character} does not have.`,
        });
      }
      continue;
    }
    if (asset.type !== "atomic" || !isMediaKind(asset.kind)) continue;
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
    if (!pack.ownCharacters.has(characterId)) continue;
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
    if (asset.type !== "composite" || asset.layers.voice === undefined) continue;
    const speaker = asset.layers.speaker;
    if (speaker?.mood === undefined) continue;
    if (!ownsAsset(pack, id) && !pack.ownCharacters.has(speaker.character)) continue;
    const character = Object.hasOwn(merged.characters, speaker.character)
      ? merged.characters[speaker.character]
      : undefined;
    if (character === undefined || Object.hasOwn(character.voice.moods, speaker.mood)) continue;
    if (!Object.hasOwn(character.presentation.moods, speaker.mood)) continue; // mood-missing above
    const path = `characters.${speaker.character}.voice.moods.${speaker.mood}`;
    if (reported.has(path)) continue;
    reported.add(path);
    needs.push({
      gap: "mood-voice-missing",
      path,
      message: `character ${speaker.character} has no voice delivery for mood ${speaker.mood}, used by ${id}; it falls back to the base voice.`,
    });
  }
  return needs;
}
