import { dropFileData, rejectMasksOf, setAside } from "../stack.ts";
import {
  markDraft,
  rawAtomic,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
  saveStudioPack,
} from "./pack.ts";

export interface RedoResult {
  id: string;
  /** The take moved to `rejects`, when the asset had a file. */
  rejected?: string;
  /** The asset was final before the redo. */
  wasFinal: boolean;
}

/**
 * Record a redo note on one of this pack's media assets: the current take moves to `rejects`,
 * the note goes in `redo` and the asset becomes a draft, so the next render makes a new take.
 * A final asset is the person's decision, so redoing it needs `final: true`. Never approves
 * anything (DEC-384).
 */
export async function recordRedo(
  pack: StudioPack,
  id: string,
  note: string,
  options: { final?: boolean } = {},
): Promise<RedoResult> {
  const text = note.trim();
  if (text === "") throw new StudioError(STUDIO_CODE.usage, "a redo needs a note.");
  const entry = rawAtomic(pack, id);
  const file = typeof entry.file === "string" ? entry.file : undefined;
  // A missing status is final (R-AST-ORG-7); with no file there is nothing final to lose.
  const wasFinal = file !== undefined && entry.status !== "draft";
  if (wasFinal && options.final !== true) {
    throw new StudioError(
      STUDIO_CODE.isFinal,
      `${id} is final. Redoing it drops it from the next release and the next render makes it again. To redo it anyway, pass --final.`,
    );
  }
  if (file !== undefined) {
    setAside(entry, [file]);
    delete entry.file;
  }
  dropFileData(entry);
  rejectMasksOf(pack.raw, id);
  entry.redo = text;
  markDraft(entry);
  await saveStudioPack(pack);
  return { id, wasFinal, ...(file === undefined ? {} : { rejected: file }) };
}
