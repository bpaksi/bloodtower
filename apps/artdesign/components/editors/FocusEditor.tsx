"use client";

// The focus editor a row opens: a header with origin and status, the read-only base note (Extend /
// Override / Switch to base) in story mode, the editor for the row's node type, and raw JSON.
import { type BeatTemplate, getBeat } from "@dark-tower/pack-core";
import { useState } from "react";
import { asAsset, editableEntry, storageOf } from "../../lib/edit-target.ts";
import { ERROR_CODES } from "../../lib/errors.ts";
import type { Row } from "../../lib/rows.ts";
import { AudioEditor } from "./AudioEditor.tsx";
import { BeatEditor } from "./BeatEditor.tsx";
import { CharacterEditor } from "./CharacterEditor.tsx";
import { ImageEditor } from "./ImageEditor.tsx";
import { PoolEditor } from "./PoolEditor.tsx";
import type { EditorContext } from "./parts.tsx";
import { SequenceEditor } from "./SequenceEditor.tsx";

const IMAGE_KINDS = new Set(["image", "portrait", "mouth_set"]);
const AUDIO_KINDS = new Set(["voice", "sfx", "ambient", "music"]);

/** Which editor a row opens. */
export function editorKind(
  row: Row,
): "character" | "image" | "audio" | "atomic" | "pool" | "sequence" | "beat" | "json" {
  if (row.section === "characters") return "character";
  if (row.section === "beats") return "beat";
  if (row.section !== "assets") return "json";
  const asset = asAsset(editableEntry(row));
  switch (asset?.type) {
    case "atomic":
      if (IMAGE_KINDS.has(asset.kind)) return "image";
      if (AUDIO_KINDS.has(asset.kind)) return "audio";
      return "atomic";
    case "pool":
      return "pool";
    case "composite":
    case "chain":
      return "sequence";
    default:
      return "json";
  }
}

function NodeEditor({
  ctx,
  onOpenRow,
}: {
  ctx: EditorContext;
  onOpenRow: ((key: string) => void) | undefined;
}) {
  const kind = editorKind(ctx.row);
  const asset = asAsset(editableEntry(ctx.row));
  switch (kind) {
    case "character":
      return <CharacterEditor ctx={ctx} />;
    case "beat": {
      const beat = getBeat(ctx.row.id) as BeatTemplate | undefined;
      return beat ? (
        <BeatEditor ctx={ctx} beat={beat} onOpenRow={onOpenRow} />
      ) : (
        <p className="alert">Unknown beat.</p>
      );
    }
    case "image":
      return asset?.type === "atomic" ? <ImageEditor ctx={ctx} asset={asset} /> : null;
    case "audio":
      return asset?.type === "atomic" ? <AudioEditor ctx={ctx} asset={asset} /> : null;
    case "pool":
      return asset?.type === "pool" ? <PoolEditor ctx={ctx} pool={asset} /> : null;
    case "sequence":
      return asset?.type === "chain" || asset?.type === "composite" ? (
        <SequenceEditor ctx={ctx} asset={asset} />
      ) : null;
    default:
      return null;
  }
}

function RawJson({ ctx }: { ctx: EditorContext }) {
  const { row } = ctx;
  const [text, setText] = useState(() => JSON.stringify(row.editValue ?? row.value, null, 2));
  const kind = editorKind(row);
  return (
    <details className="raw-json" open={kind === "json" || kind === "atomic"}>
      <summary>Raw JSON</summary>
      {!ctx.editable ? (
        <pre className="json">{JSON.stringify(row.value, null, 2)}</pre>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            let value: unknown;
            try {
              value = JSON.parse(text);
            } catch (error) {
              const message = `not JSON: ${String(error)}`;
              console.error(`[GF_BAD_REQUEST] save: ${message}`);
              ctx.notify({ code: "GF_BAD_REQUEST", message });
              return;
            }
            void ctx.saveStored(value);
          }}
        >
          <label className="field">
            <span>
              Value in <b>{ctx.packId}</b>
              {row.editPath ? <span className="mono"> · {row.editPath.join(".")}</span> : null}
            </span>
            <textarea
              className="json"
              value={text}
              spellCheck={false}
              onChange={(event) => setText(event.target.value)}
              rows={14}
            />
          </label>
          <button type="submit" disabled={ctx.busy}>
            Save JSON
          </button>
        </form>
      )}
    </details>
  );
}

export function FocusEditor(props: {
  ctx: EditorContext;
  onClose: () => void;
  onAction: (action: "extend" | "override") => void;
  /** Set when the row was opened from a beat: returns to that beat. */
  onBack?: (() => void) | undefined;
  /** A beat opens one of its bound assets (a row key) in this inspector. */
  onOpenRow?: ((key: string) => void) | undefined;
}) {
  const { ctx } = props;
  const { row, mode } = ctx;
  const storage = storageOf(row);
  const inheritedBase = mode === "story" && row.readOnly && row.section !== "beats";
  const canExtend =
    row.section !== "assets" ||
    (typeof row.value === "object" && row.value !== null && "type" in row.value
      ? row.value.type === "pool"
      : false);
  return (
    <aside className="inspector focus-editor" aria-label={`Editor: ${row.id}`}>
      {props.onBack && (
        <button type="button" className="back" onClick={props.onBack}>
          Back to beat
        </button>
      )}
      <header>
        <h2 className="mono">{row.id}</h2>
        <button type="button" onClick={props.onClose} aria-label="Close editor">
          ×
        </button>
      </header>
      <p>
        <span className={`badge origin-${row.origin}`}>{row.origin}</span>{" "}
        <span className={`badge status-${row.status}`}>{row.status}</span>{" "}
        {row.suppressed && <span className="badge">suppressed</span>} {row.section} · {row.kind}
        {row.detail ? ` · ${row.detail}` : ""}
        {storage.kind === "extend" && <span className="muted small"> · extend override</span>}
        {storage.kind === "replace" && <span className="muted small"> · replace override</span>}
      </p>
      {inheritedBase && (
        <div className="readonly-note" role="note">
          <p>
            Inherited from <b>{ctx.baseId}</b>. Base is read-only while a story is open.
          </p>
          <div className="actions">
            <button
              type="button"
              disabled={ctx.busy || !canExtend}
              title={canExtend ? undefined : ERROR_CODES.GF_EXTEND_ASSET}
              onClick={() => props.onAction("extend")}
            >
              Extend in this story
            </button>
            <button type="button" disabled={ctx.busy} onClick={() => props.onAction("override")}>
              Override in this story
            </button>
            <a
              className="button"
              href={`/?pack=${encodeURIComponent(ctx.baseId)}&row=${encodeURIComponent(row.key)}`}
            >
              Switch to <code>{ctx.baseId}</code> to edit
            </a>
          </div>
        </div>
      )}
      {storage.kind === "suppressed" ? (
        <p className="readonly-note" role="note">
          Suppressed in this story: nothing plays. Edit the override in Raw JSON to switch it back
          on.
        </p>
      ) : (
        <NodeEditor ctx={ctx} onOpenRow={props.onOpenRow} />
      )}
      {row.section !== "beats" && <RawJson ctx={ctx} />}
    </aside>
  );
}
