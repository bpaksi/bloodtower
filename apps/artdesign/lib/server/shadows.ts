// The painting a shadow is drawn over, and the shadows saved for it (#1137). Server-only.
import { own } from "../authoring.ts";
import { editableEntry } from "../edit-target.ts";
import { GfError } from "../errors.ts";
import { isObject } from "../objects.ts";
import type { Row } from "../rows.ts";
import { MOODS, type Mood, type Shadow, shadowKey } from "../shadow.ts";
import type { Config } from "./config.ts";
import { readMedia } from "./media-file.ts";
import { openWorkspace } from "./packs.ts";
import { revision } from "./review.ts";

export type Painting = {
  pack: string;
  file: string;
  /** Of the file's name and bytes: what the media route checks before it serves them. */
  painting: string;
};

export type OpenShadows = Painting & { shadows: Partial<Record<Mood, Shadow>> };

/** A missing, never downloaded or damaged painting is refused with the media codes. */
export async function paintingOf(config: Config, row: Row): Promise<Painting> {
  const entry = editableEntry(row);
  if (row.section !== "assets" || !isObject(entry) || entry.kind !== "image") {
    throw new GfError("GF_NOT_EDITABLE", `${row.key} is not a painting.`);
  }
  if (typeof entry.file !== "string" || !row.media) {
    throw new GfError("GF_MEDIA_MISSING", `${row.id} has no painting yet. Add one first.`);
  }
  const { pack, file } = row.media;
  const data = await readMedia(config, pack, file);
  return { pack, file, painting: revision(file, data) };
}

export async function openShadows(
  config: Config,
  packId: string,
  rowKey: string,
): Promise<OpenShadows> {
  const ws = await openWorkspace(config, packId);
  const row = ws.rows.find((item) => item.key === rowKey);
  if (!row || row.suppressed) {
    throw new GfError("GF_ROW_UNKNOWN", "This piece is no longer in the pack.");
  }
  const painting = await paintingOf(config, row);
  const shadows: OpenShadows["shadows"] = {};
  for (const mood of MOODS) {
    const stored = own(ws.active.authoring.shadows, shadowKey(row.id, mood));
    if (stored) shadows[mood] = stored;
  }
  return { ...painting, shadows };
}
