"use client";

// One new take of one asset from the author's own file. It becomes the draft at once, and the file
// it replaces is kept in the pack.
import { useState } from "react";
import type { AutoCompile } from "../lib/compile-report.ts";
import { IMAGE_KINDS } from "../lib/drop.ts";
import { call } from "./api.ts";
import type { StudioContext } from "./studio-context.ts";

/** What the file picker offers for a kind. */
export const acceptFor = (kind: string): string =>
  (IMAGE_KINDS as readonly string[]).includes(kind)
    ? "image/png,image/jpeg,image/webp"
    : ".ogg,.mp3,.wav,.m4a,.opus";

/** Send one file as the asset's new take. */
export function sendTake(
  packId: string,
  take: { id: string; file: File; timing?: File | undefined; final?: boolean | undefined },
): Promise<{ compile?: AutoCompile }> {
  const form = new FormData();
  form.set("pack", packId);
  form.set("id", take.id);
  form.set("file", take.file);
  if (take.timing) form.set("timing", take.timing);
  if (take.final) form.set("final", "true");
  return call<{ compile?: AutoCompile }>("/api/studio/take", "POST", form);
}

export function AddTake(props: {
  ctx: Pick<StudioContext, "packId" | "busy" | "run" | "afterWrite">;
  id: string;
  kind: string;
  /** What the picker is called. */
  label: string;
  isFinal: boolean;
  onDone?: () => void;
}) {
  const { ctx, id, kind } = props;
  const [final, setFinal] = useState(false);
  const [timing, setTiming] = useState<File | undefined>(undefined);
  const [added, setAdded] = useState(0);

  const add = (file: File) =>
    void ctx.run("add a take", async () => {
      const body = await sendTake(ctx.packId, {
        id,
        file,
        timing,
        final: props.isFinal && final,
      });
      // The next line needs its own timing: empty the picker too.
      setTiming(undefined);
      setAdded((count) => count + 1);
      ctx.afterWrite(body);
      props.onDone?.();
    });

  return (
    <div className="add-take">
      {props.isFinal && (
        <label className="field inline">
          <input
            type="checkbox"
            checked={final}
            onChange={(event) => setFinal(event.target.checked)}
          />
          <span>Replace a final asset</span>
        </label>
      )}
      {kind === "voice" && (
        <label className="field">
          <span>Lip-sync timing, if you have it (choose it first)</span>
          <input
            key={added}
            type="file"
            accept=".json"
            disabled={ctx.busy}
            onChange={(event) => setTiming(event.target.files?.[0])}
          />
        </label>
      )}
      <label className="field">
        <span>{props.label}</span>
        <input
          type="file"
          accept={acceptFor(kind)}
          disabled={ctx.busy || (props.isFinal && !final)}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) add(file);
          }}
        />
      </label>
    </div>
  );
}
