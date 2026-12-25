"use client";

// What the author can do with a take: use it as the draft, take a stack off, or approve the draft in
// use as final.
import type { AutoCompile } from "../../lib/compile-report.ts";
import { isObject } from "../../lib/objects.ts";
import type { Row } from "../../lib/rows.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { call } from "../api.ts";
import type { StudioContext } from "../studio-context.ts";
import type { Take } from "./takes.ts";

export type SaveEntry = (row: Row, next: unknown, touched: readonly string[]) => Promise<boolean>;
type Asset = {
  status?: string;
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
  const isFinal = !row.standIn && row.status === "final" && row.media !== undefined;
  const revision = ctx.revisions?.[row.key];
  /** The pack may call a flat stand-in final. The author has just said to replace it. */
  const final = asset.file !== undefined && asset.status !== "draft";
  const put = (where: string, body: Record<string, unknown>) =>
    ctx.run(where, async () => {
      ctx.afterWrite(
        await call<Written>("/api/workbench", "POST", {
          pack: ctx.packId,
          row: row.key,
          expected: row.value,
          final,
          ...body,
        }),
        row.key,
      );
    });
  const flatten = async (): Promise<boolean> => {
    if (
      !window.confirm(
        `Show ${title} as one flat image again?${isFinal ? " It is final, and becomes a draft." : ""} The stack's images are kept.`,
      )
    )
      return false;
    return put("back to one image", { action: "flatten" });
  };
  return {
    asset,
    editable,
    isFinal,
    revision,
    stacked: asset.stack !== undefined,
    /** Exactly the bytes an approval is for. */
    exact:
      asset.file && row.media && revision
        ? `${packMediaUrl(ctx.packId, asset.file)}&revision=${revision}`
        : null,
    usable: (item: Take) => editable && !item.now && !item.missing,
    flatten,
    adopt: async (item: Take): Promise<boolean> => {
      // The painting under a stack is in the pack already: only the stack comes off.
      if (item.file !== undefined && item.file === asset.file) return flatten();
      const question = isFinal
        ? `${title} is final. Use ${item.name} as its new draft? The final file is kept.`
        : `Use ${item.name} as the draft for ${title}? ${row.media && !row.standIn ? "The earlier file is kept." : ""}`;
      const mouths = asset.mouth_map
        ? "The mouth's timing belongs to the recording in use, and is made again for this one."
        : Object.keys(asset.talks ?? {}).length > 0
          ? "Look at where each mouth goes afterwards: it was placed on the picture in use."
          : "";
      if (!window.confirm([question.trim(), mouths].filter(Boolean).join(" "))) return false;
      if (item.candidate) return put("use as draft", { action: "adopt", id: item.candidate.id });
      const rejects = (asset.rejects ?? []).filter((file) => file !== item.file);
      return props.saveEntry(
        row,
        {
          ...asset,
          file: item.file,
          status: "draft",
          rejects: asset.file && !row.standIn ? [...rejects, asset.file] : rejects,
        },
        ["file", "status", "rejects"],
      );
    },
    approve: async (): Promise<boolean> => {
      if (!window.confirm(`Approve ${title} as final? It ships in the next release.`)) return false;
      return ctx.run("approve", async () => {
        ctx.afterWrite(
          await call<Written>("/api/studio/approve", "POST", {
            pack: ctx.packId,
            row: row.key,
            confirm: "final",
            revision,
          }),
          row.key,
        );
      });
    },
  };
}
