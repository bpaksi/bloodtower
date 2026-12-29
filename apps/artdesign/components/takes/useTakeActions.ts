"use client";

// What the author can do with a take: use it, or take a stack off.
import type { AutoCompile } from "../../lib/compile-report.ts";
import { isObject } from "../../lib/objects.ts";
import type { Row } from "../../lib/rows.ts";
import { call } from "../api.ts";
import type { StudioContext } from "../studio-context.ts";
import type { Take } from "./takes.ts";

export type SaveEntry = (row: Row, next: unknown, touched: readonly string[]) => Promise<boolean>;
type Asset = {
  file?: string;
  rejects?: string[];
  stack?: unknown;
  mouth_map?: unknown;
  talks?: Record<string, unknown>;
};
type Written = { compile?: AutoCompile };

export const canEdit = (row: Row): boolean =>
  !row.readOnly && row.editPath !== undefined && !row.suppressed;

export function useTakeActions(props: {
  ctx: StudioContext;
  row: Row;
  title: string;
  saveEntry: SaveEntry;
}) {
  const { ctx, row, title } = props;
  const asset = (isObject(row.value) ? row.value : {}) as Asset;
  const editable = canEdit(row);
  const put = (where: string, body: Record<string, unknown>) =>
    ctx.run(where, async () => {
      ctx.afterWrite(
        await call<Written>("/api/workbench", "POST", {
          pack: ctx.packId,
          row: row.key,
          expected: row.value,
          ...body,
        }),
        row.key,
      );
    });
  const flatten = async (): Promise<boolean> => {
    if (!window.confirm(`Show ${title} as one flat image again? The stack's images are kept.`))
      return false;
    return put("back to one image", { action: "flatten" });
  };
  return {
    asset,
    editable,
    stacked: asset.stack !== undefined,
    usable: (item: Take) => editable && !item.now && !item.missing,
    flatten,
    adopt: async (item: Take): Promise<boolean> => {
      // The painting under a stack is in the pack already: only the stack comes off.
      if (item.file !== undefined && item.file === asset.file) return flatten();
      const question = `Use ${item.name} for ${title}? ${row.media && !row.standIn ? "The earlier file is kept." : ""}`;
      const mouths = asset.mouth_map
        ? "The mouth's timing belongs to the recording in use, and is made again for this one."
        : Object.keys(asset.talks ?? {}).length > 0
          ? "Look at where each mouth goes afterwards: it was placed on the picture in use."
          : "";
      if (!window.confirm([question.trim(), mouths].filter(Boolean).join(" "))) return false;
      if (item.candidate) return put("use take", { action: "adopt", id: item.candidate.id });
      const rejects = (asset.rejects ?? []).filter((file) => file !== item.file);
      // A new take: whatever was said of the old one is over.
      const { status: _, redo: __, ...kept } = asset as Asset & Record<string, unknown>;
      return props.saveEntry(
        row,
        {
          ...kept,
          file: item.file,
          rejects: asset.file && !row.standIn ? [...rejects, asset.file] : rejects,
        },
        ["file", "status", "redo", "rejects"],
      );
    },
  };
}
