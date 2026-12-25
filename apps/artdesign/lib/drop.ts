// Naming a dropped file: pure helpers for the drop zone.
import type { AtomicKind } from "@dark-tower/pack-core";

/** What a dropped file is taken for. The author reviews it before it becomes a draft. */
export type DropSuggestion = {
  id: string;
  kind: string;
  character?: string | undefined;
  mood?: string | undefined;
  tags: string[];
  caption?: string | undefined;
};

export const IMAGE_KINDS: readonly AtomicKind[] = ["image", "portrait", "mouth_set"];
export const AUDIO_KINDS: readonly AtomicKind[] = ["voice", "sfx", "ambient", "music"];

/** The kinds a dropped file can be, from its MIME type. */
export const kindsForMime = (type: string): readonly AtomicKind[] =>
  type.startsWith("image/") ? IMAGE_KINDS : type.startsWith("audio/") ? AUDIO_KINDS : [];

/** A string as a valid asset id (lowercase, `a-z0-9._-`, no extension), or `fallback`. */
export function slugId(value: unknown, fallback: string): string {
  const slug = (typeof value === "string" ? value : "")
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[^a-z0-9]+|[-.]+$/g, "")
    .slice(0, 64);
  return slug === "" ? fallback : slug;
}

/** `id`, or `id-2`, `id-3`… when it is taken. */
export function uniqueId(id: string, taken: ReadonlySet<string>): string {
  if (!taken.has(id)) return id;
  for (let n = 2; ; n += 1) {
    const next = `${id}-${n}`;
    if (!taken.has(next)) return next;
  }
}

/** The file name as the id, and the first kind its type allows. */
export function guessDrop(
  file: { name: string; type: string },
  taken: ReadonlySet<string>,
): DropSuggestion | undefined {
  const kind = kindsForMime(file.type)[0];
  if (kind === undefined) return undefined;
  return { id: uniqueId(slugId(file.name, "dropped"), taken), kind, tags: [] };
}
