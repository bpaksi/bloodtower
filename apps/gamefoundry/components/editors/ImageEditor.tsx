"use client";

// Atomic image / portrait / mouth-set editor: mouth-anchor drag overlay, takes, prompt and seed
// history, review status, and the live stage preview.
import type { SourceAsset } from "@dark-tower/pack-core";
import { type PointerEvent, useMemo, useRef, useState } from "react";
import { type Anchor, own } from "../../lib/authoring.ts";
import { ownerOf, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import { type EditorContext, PromptHistory, StatusField, TakeStrip } from "./parts.tsx";
import { StagePreview } from "./StagePreview.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 1000) / 1000;

/** The anchor point dragged over the portrait. Saved on release, or with Save after arrow keys. */
function AnchorOverlay(props: {
  src: string;
  anchor: Anchor | undefined;
  editable: boolean;
  onSave: (anchor: Anchor) => void;
  onLoadError: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [point, setPoint] = useState<Anchor | undefined>(props.anchor);
  const [dragging, setDragging] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | undefined>(undefined);

  const at = (event: PointerEvent<HTMLDivElement>): Anchor | undefined => {
    const rect = box.current?.getBoundingClientRect();
    if (rect === undefined || rect.width === 0 || rect.height === 0) return undefined;
    return {
      x: round(clamp((event.clientX - rect.left) / rect.width)),
      y: round(clamp((event.clientY - rect.top) / rect.height)),
    };
  };

  return (
    <div className="anchor-editor">
      <div
        ref={box}
        className={`anchor-box ${props.editable ? "editable" : ""}`}
        role="slider"
        aria-label="Mouth anchor"
        aria-valuetext={point ? `x ${point.x}, y ${point.y}` : "not set"}
        aria-valuenow={point?.x ?? 0}
        tabIndex={props.editable ? 0 : -1}
        onPointerDown={(event) => {
          if (!props.editable) return;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setDragging(true);
          const next = at(event);
          if (next) setPoint(next);
        }}
        onPointerMove={(event) => {
          if (!dragging) return;
          const next = at(event);
          if (next) setPoint(next);
        }}
        onPointerUp={(event) => {
          if (!dragging) return;
          setDragging(false);
          const next = at(event) ?? point;
          if (next) {
            setPoint(next);
            setDirty(false);
            props.onSave(next);
          }
        }}
        onKeyDown={(event) => {
          if (!props.editable) return;
          const step = event.shiftKey ? 0.05 : 0.01;
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
          };
          const move = moves[event.key];
          if (move === undefined) return;
          event.preventDefault();
          const from = point ?? { x: 0.5, y: 0.5 };
          setPoint({ x: round(clamp(from.x + move[0])), y: round(clamp(from.y + move[1])) });
          setDirty(true);
        }}
      >
        {/* biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media. */}
        <img
          src={props.src}
          alt="Portrait"
          draggable={false}
          onLoad={(event) =>
            setSize({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })
          }
          onError={props.onLoadError}
        />
        {point && (
          <span
            className="anchor-dot"
            data-testid="anchor-dot"
            style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }}
          />
        )}
      </div>
      <p className="mono small" aria-live="polite">
        {point === undefined
          ? "Mouth anchor: not set. Drag on the portrait to place it."
          : `Mouth anchor: x ${point.x.toFixed(3)}, y ${point.y.toFixed(3)} · ${
              size
                ? `${Math.round(point.x * size.w)} × ${Math.round(point.y * size.h)} px`
                : "pixels unavailable"
            }`}{" "}
        {dirty && point && (
          <button
            type="button"
            onClick={() => {
              setDirty(false);
              props.onSave(point);
            }}
          >
            Save anchor
          </button>
        )}
      </p>
    </div>
  );
}

export function ImageEditor({ ctx, asset }: { ctx: EditorContext; asset: Atomic }) {
  const [draft, setDraft] = useState<Atomic>(asset);
  const [lore, setLore] = useState(asset.lore ?? "");
  const owner = draft.file === undefined ? ctx.packId : ownerOf(ctx.rows, ctx.packId, draft.file);
  const library = useMemo(
    () => stageLibraryOf(ctx.rows, ctx.packId, { assets: { [ctx.row.id]: draft } }),
    [ctx.rows, ctx.packId, ctx.row.id, draft],
  );
  const loadError = (file: string) => () => {
    const message = `cannot load image ${owner}/${file}; the server log has the GF_MEDIA_READ or GF_MEDIA_PATH reason.`;
    console.error(`[GF_MEDIA_LOAD] ${message}`);
    ctx.notify({ code: "GF_MEDIA_LOAD", message });
  };
  const saveDraft = (next: Atomic) => {
    setDraft(next);
    void ctx.save(next);
  };
  const thumb = (file: string) => (
    // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
    <img
      className="thumb"
      src={packMediaUrl(ownerOf(ctx.rows, ctx.packId, file), file)}
      alt=""
      onError={loadError(file)}
    />
  );
  return (
    <div className="editor image-editor">
      {draft.kind === "portrait" || draft.kind === "image" ? (
        draft.file === undefined ? (
          <p className="muted">No file yet (missing). Add a take to place a mouth anchor.</p>
        ) : (
          <AnchorOverlay
            key={draft.file}
            src={packMediaUrl(owner, draft.file)}
            anchor={own(ctx.authoring.anchors, ctx.row.id)}
            editable={ctx.editable}
            onSave={(anchor) => void ctx.authoringOp({ op: "anchor", row: ctx.row.key, ...anchor })}
            onLoadError={loadError(draft.file)}
          />
        )
      ) : null}
      <StatusField
        status={draft.status}
        disabled={!ctx.editable || ctx.busy}
        onApprove={() => saveDraft({ ...draft, status: "final" })}
      />
      <TakeStrip
        file={draft.file}
        rejects={draft.rejects ?? []}
        disabled={!ctx.editable || ctx.busy}
        render={thumb}
        onChange={({ file, rejects, draft: isDraft }) => {
          const next: Atomic = { ...draft, status: isDraft ? "draft" : draft.status };
          if (file === undefined) delete next.file;
          else next.file = file;
          if (rejects.length > 0) next.rejects = rejects;
          else delete next.rejects;
          saveDraft(next);
        }}
      />
      <PromptHistory ctx={ctx} label="Prompt & seed" prompt={asset.prompt} />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const next = { ...draft };
          if (lore === "") delete next.lore;
          else next.lore = lore;
          saveDraft(next);
        }}
      >
        <label className="field">
          <span>Lore</span>
          <textarea
            rows={2}
            value={lore}
            disabled={!ctx.editable}
            onChange={(e) => setLore(e.target.value)}
          />
        </label>
        <button type="submit" disabled={!ctx.editable || ctx.busy}>
          Save lore
        </button>
      </form>
      <StagePreview library={library} refFor={() => ctx.row.id} moods={[]} onError={ctx.notify} />
    </div>
  );
}
