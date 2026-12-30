import { dropFileData, rejectMasksOf, setAside } from "../stack.ts";
import { rawAtomic, STUDIO_CODE, StudioError, type StudioPack, saveStudioPack } from "./pack.ts";

export interface RedoResult {
  id: string;
  /** The take moved to `rejects`, when the asset had a file. */
  rejected?: string;
}

/**
 * Record a redo note on one of this pack's media assets: the current take moves to `rejects`,
 *  and the note goes in `redo`, until a new take lands.
 */
export async function recordRedo(pack: StudioPack, id: string, note: string): Promise<RedoResult> {
  const text = note.trim();
  if (text === "") throw new StudioError(STUDIO_CODE.usage, "a redo needs a note.");
  const entry = rawAtomic(pack, id);
  const file = typeof entry.file === "string" ? entry.file : undefined;
  if (file !== undefined) {
    setAside(entry, [file]);
    delete entry.file;
  }
  dropFileData(entry);
  rejectMasksOf(pack.raw, id);
  entry.redo = text;
  delete entry.status;
  await saveStudioPack(pack);
  return { id, ...(file === undefined ? {} : { rejected: file }) };
}
