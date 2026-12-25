// What the Studio panel and the row studio controls share. Client-safe: plain types and fetch.
import type { AssetTags } from "../lib/authoring.ts";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { Mode, Row } from "../lib/rows.ts";
import { call, type Notice } from "./api.ts";

export type StudioContext = {
  revisions?: Record<string, string> | undefined;
  packId: string;
  mode: Mode;
  busy: boolean;
  rows: readonly Row[];
  /** Run a server call with the busy flag and error notice; resolves true when it worked. */
  run: (where: string, job: () => Promise<void>) => Promise<boolean>;
  /** After a write: show the compile-on-save result and reload the pack. */
  /** `row` is the piece that was written, when it is not the one that is open. */
  /** `flags`: what went wrong with the flags from play before the write, in words. */
  afterWrite: (
    result: { compile?: AutoCompile | undefined; flags?: string | undefined },
    row?: string,
  ) => void;
  notify: (notice: Notice) => void;
};

export type DraftRequest = {
  id: string;
  kind: string;
  file?: File | undefined;
  text?: string | undefined;
  prompt?: string | undefined;
  pool?: string | undefined;
  tags?: AssetTags | undefined;
};

/** Add a draft asset (a dropped file). Always a draft (DEC-384). */
export async function addDraft(ctx: StudioContext, draft: DraftRequest): Promise<void> {
  const form = new FormData();
  form.set("pack", ctx.packId);
  form.set("id", draft.id);
  form.set("kind", draft.kind);
  if (draft.file) form.set("file", draft.file);
  if (draft.text) form.set("text", draft.text);
  if (draft.prompt) form.set("prompt", draft.prompt);
  if (draft.pool) form.set("pool", draft.pool);
  if (draft.tags) form.set("tags", JSON.stringify(draft.tags));
  ctx.afterWrite(await call<{ compile?: AutoCompile }>("/api/studio/draft", "POST", form));
}
