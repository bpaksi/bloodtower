"use client";

// Studio controls for the selected asset row: redo with a note, and the author's Approve to final
// (DEC-384: a confirmed, direct author action).
import { useState } from "react";
import type { AutoCompile } from "../lib/compile-report.ts";
import type { Row } from "../lib/rows.ts";
import { packMediaUrl } from "../lib/stage.ts";
import { AddTake } from "./AddTake.tsx";
import { call } from "./api.ts";
import { StatusBadges } from "./Review.tsx";
import type { StudioContext } from "./studio-context.ts";

const MEDIA = new Set(["image", "portrait", "mouth_set", "voice", "sfx", "ambient", "music"]);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What stands on the easel gets its takes there, in Create (#1251, #1252). */
const ON_EASEL = new Set(["image", "portrait", "voice", "sfx", "ambient", "music"]);

type Glow = { file: string; pack: string; exists: boolean; status?: "draft" | "final" };

/** The picture's glow mask: look at it, or attach your own. */
function GlowMask(props: { ctx: StudioContext; id: string; editable: boolean }) {
  const { ctx, id } = props;
  const [glow, setGlow] = useState<Glow | null>(null);
  const [final, setFinal] = useState(false);
  const [version, setVersion] = useState(0);
  const isFinal = glow?.status === "final";

  const show = (next: Glow) => {
    setGlow(next);
    setVersion((n) => n + 1);
  };
  const open = () =>
    void ctx.run("glow mask", async () => {
      const body = await call<{ glow: Glow }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "glow",
        id,
      });
      show(body.glow);
    });

  const attach = (file: File) => {
    void ctx.run("attach mask", async () => {
      const form = new FormData();
      form.set("pack", ctx.packId);
      form.set("id", id);
      form.set("file", file);
      if (final) form.set("final", "true");
      const body = await call<{ glow: Glow; compile?: AutoCompile }>(
        "/api/studio/glow",
        "POST",
        form,
      );
      show(body.glow);
      ctx.afterWrite(body);
    });
  };

  const adopt = () =>
    void ctx.run("glow mask", async () => {
      const body = await call<{ glow: Glow; compile?: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "adoptGlow",
        id,
        ...(isFinal ? { final } : {}),
      });
      show(body.glow);
      ctx.afterWrite(body);
    });

  if (glow === null) {
    return (
      <button type="button" disabled={ctx.busy} onClick={open}>
        Glow mask
      </button>
    );
  }
  return (
    <div className="glow-mask">
      <h4>Glow mask</h4>
      {glow.exists ? (
        <>
          {/* biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media. */}
          <img
            className="thumb"
            src={`${packMediaUrl(glow.pack, glow.file)}&v=${version}`}
            alt={`Glow mask of ${id}`}
            onError={() =>
              ctx.notify({ code: "GF_MEDIA_LOAD", message: `cannot load ${glow.file}` })
            }
          />
          <p className="small">{glow.status ?? "not listed in pack.json yet"}</p>
        </>
      ) : (
        <p className="muted small">No mask yet. Attach one, or put it at {glow.file}.</p>
      )}
      {props.editable && (
        <>
          {isFinal && (
            <label className="field inline">
              <input
                type="checkbox"
                checked={final}
                onChange={(event) => setFinal(event.target.checked)}
              />
              <span>Replace a final mask</span>
            </label>
          )}
          <label className="field">
            <span>Attach mask (PNG)</span>
            <input
              type="file"
              accept="image/png"
              disabled={ctx.busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) attach(file);
              }}
            />
          </label>
          <button type="button" disabled={ctx.busy} onClick={adopt}>
            Use hand-placed mask
          </button>
        </>
      )}
    </div>
  );
}

export function RowStudio(props: {
  ctx: StudioContext;
  row: Row;
  /** The row can be written in the open pack. */
  editable: boolean;
  /** Ask the author to confirm; `window.confirm` in the app. */
  confirm?: (message: string) => boolean;
}) {
  const { ctx, row } = props;
  const [decoded, setDecoded] = useState("");
  const [note, setNote] = useState("");
  const [redoFinal, setRedoFinal] = useState(false);

  if (row.section !== "assets") return null;
  const asset = isObject(row.value) ? row.value : {};
  const atomicMedia = asset.type === "atomic" && MEDIA.has(String(asset.kind));
  if (!atomicMedia) return null;

  const hasFile = typeof asset.file === "string";
  const version = ctx.revisions?.[row.key];
  const isDraft = asset.status === "draft";
  const isFinal = hasFile && !isDraft;
  const confirm = props.confirm ?? ((message: string) => window.confirm(message));

  const redo = () =>
    ctx.run("redo", async () => {
      const body = await call<{ compile: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "redo",
        id: row.id,
        note,
        ...(isFinal ? { final: redoFinal } : {}),
      });
      setNote("");
      ctx.afterWrite(body);
    });

  /** DEC-384: approving to final is the author's own, confirmed action. */
  const approve = () => {
    if (!confirm(`Approve ${row.id} to final? It ships in the next release.`)) return;
    void ctx.run("approve", async () => {
      ctx.afterWrite(
        await call<{ compile: AutoCompile }>("/api/studio/approve", "POST", {
          pack: ctx.packId,
          row: row.key,
          confirm: "final",
          revision: ctx.revisions?.[row.key],
        }),
      );
    });
  };

  return (
    <section className="row-studio" aria-label="Row studio">
      <h3>Studio</h3>
      <p className="small">
        Status: <StatusBadges row={row} />
        {typeof asset.redo === "string" && (
          <span className="muted"> · redo note: {asset.redo}</span>
        )}
      </p>
      {props.editable && !ON_EASEL.has(String(asset.kind)) && (
        <AddTake
          key={row.key}
          ctx={ctx}
          id={row.id}
          kind={String(asset.kind)}
          label="Add a take"
          isFinal={isFinal}
        />
      )}
      {(asset.kind === "image" || asset.kind === "portrait") && !row.id.startsWith("glow.") && (
        <GlowMask key={`glow:${row.key}`} ctx={ctx} id={row.id} editable={props.editable} />
      )}
      {props.editable && hasFile && isDraft && (
        <div className="row-actions">
          {version && row.media?.type === "image" && (
            // biome-ignore lint/performance/noImgElement: verify the exact approved source bytes
            <img
              key={version}
              alt={`${row.id} draft`}
              width="60"
              src={`${packMediaUrl(ctx.packId, row.media.file)}&revision=${version}`}
              ref={(image) => {
                if (image?.complete && image.naturalWidth > 0 && decoded !== version)
                  setDecoded(version);
              }}
              onLoad={() => setDecoded(version)}
              onError={() => {
                setDecoded("");
                ctx.notify({
                  code: "GF_MEDIA_LOAD",
                  message: "Cannot review this image. Check the file and reload.",
                });
              }}
            />
          )}
          <button
            type="button"
            disabled={
              ctx.busy ||
              (!!ctx.revisions &&
                (!version || (row.media?.type === "image" && decoded !== version)))
            }
            onClick={approve}
          >
            Approve to final
          </button>
          <span className="muted small">Your call only (DEC-384).</span>
        </div>
      )}
      {props.editable && (
        <div className="redo">
          <label className="field">
            <span>Redo note</span>
            <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          {isFinal && (
            <label className="field inline">
              <input
                type="checkbox"
                checked={redoFinal}
                onChange={(event) => setRedoFinal(event.target.checked)}
              />
              <span>Redo a final asset</span>
            </label>
          )}
          <button
            type="button"
            disabled={ctx.busy || note.trim() === "" || (isFinal && !redoFinal)}
            onClick={() => void redo()}
          >
            Redo
          </button>
        </div>
      )}
    </section>
  );
}
