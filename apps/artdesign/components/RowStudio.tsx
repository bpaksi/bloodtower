"use client";

// Studio controls for the selected asset row: a redo with a note, a take, and the glow mask.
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

/** What can be seen or heard gets its takes on the desk, in Make and Takes. */
const ON_DESK = new Set(["image", "portrait", "voice", "sfx", "ambient", "music"]);

type Glow = { file: string; pack: string; exists: boolean };

/** The picture's glow mask: look at it, or attach your own. */
function GlowMask(props: { ctx: StudioContext; id: string; editable: boolean }) {
  const { ctx, id } = props;
  const [glow, setGlow] = useState<Glow | null>(null);
  const [version, setVersion] = useState(0);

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
        </>
      ) : (
        <p className="muted small">No mask yet. Attach one, or put it at {glow.file}.</p>
      )}
      {props.editable && (
        <>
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
}) {
  const { ctx, row } = props;
  const [note, setNote] = useState("");

  if (row.section !== "assets") return null;
  const asset = isObject(row.value) ? row.value : {};
  const atomicMedia = asset.type === "atomic" && MEDIA.has(String(asset.kind));
  if (!atomicMedia) return null;

  const redo = () =>
    ctx.run("redo", async () => {
      const body = await call<{ compile: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "redo",
        id: row.id,
        note,
      });
      setNote("");
      ctx.afterWrite(body);
    });

  return (
    <section className="row-studio" aria-label="Row studio">
      <h3>Studio</h3>
      <p className="small">
        Status: <StatusBadges row={row} />
        {typeof asset.redo === "string" && (
          <span className="muted"> · redo note: {asset.redo}</span>
        )}
      </p>
      {props.editable && !ON_DESK.has(String(asset.kind)) && (
        <AddTake key={row.key} ctx={ctx} id={row.id} kind={String(asset.kind)} label="Add a take" />
      )}
      {(asset.kind === "image" || asset.kind === "portrait") && !row.id.startsWith("glow.") && (
        <GlowMask key={`glow:${row.key}`} ctx={ctx} id={row.id} editable={props.editable} />
      )}
      {props.editable && (
        <div className="redo">
          <label className="field">
            <span>Redo note</span>
            <textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          <button
            type="button"
            disabled={ctx.busy || note.trim() === ""}
            onClick={() => void redo()}
          >
            Redo
          </button>
        </div>
      )}
    </section>
  );
}
