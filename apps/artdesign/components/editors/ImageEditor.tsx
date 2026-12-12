"use client";

// Atomic image / portrait / mouth-set editor: mouth-anchor drag overlay, takes, prompt and seed
// history, review status, and the live stage preview.
import {
  CAMERA_KEYFRAMES_MAX,
  type CameraMove,
  cameraMoveSchema,
  type SourceAsset,
} from "@dark-tower/pack-core";
import { type PointerEvent, useMemo, useRef, useState } from "react";
import { type Anchor, own } from "../../lib/authoring.ts";
import { ownerOf, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import { GameArtSearch, poolsWith } from "./BeatEditor.tsx";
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

const NEW_MOVE: CameraMove = {
  durationMs: 8000,
  keyframes: [
    { at: 0, x: 0.5, y: 0.5, zoom: 1 },
    { at: 1, x: 0.5, y: 0.5, zoom: 1.2 },
  ],
};

const FIELDS = [
  { name: "at", min: 0, max: 1, step: 0.05 },
  { name: "x", min: 0, max: 1, step: 0.05 },
  { name: "y", min: 0, max: 1, step: 0.05 },
  { name: "zoom", min: 1, max: 4, step: 0.1 },
] as const;

/** A painting's pan and zoom: keyframes over the move's time, shown live in the stage preview. */
function CameraEditor(props: {
  move: CameraMove | undefined;
  problem: string | undefined;
  disabled: boolean;
  onChange: (move: CameraMove | undefined) => void;
  onSave: () => void;
}) {
  const { move, disabled, onChange } = props;
  const frames = move?.keyframes ?? [];
  const addKeyframe = () => {
    const [from, to] = frames.slice(-2);
    if (move === undefined || from === undefined || to === undefined) return;
    const middle = { ...from, at: round((from.at + to.at) / 2) };
    onChange({ ...move, keyframes: [...frames.slice(0, -1), middle, to] });
  };
  return (
    <fieldset className="camera-move">
      <legend>Camera move</legend>
      {move === undefined ? (
        <button type="button" disabled={disabled} onClick={() => onChange(NEW_MOVE)}>
          Add camera move
        </button>
      ) : (
        <>
          <label className="field inline">
            <span>Move seconds</span>
            <input
              type="number"
              min={1}
              step={0.5}
              value={move.durationMs / 1000}
              disabled={disabled}
              onChange={(event) =>
                onChange({ ...move, durationMs: Math.round(Number(event.target.value) * 1000) })
              }
            />
          </label>
          <p className="muted small">at: 0 start to 1 end. x, y: the point to close in on.</p>
          {frames.map((frame, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: keyframes have no id; order is identity.
            <div className="row-actions" key={index}>
              {FIELDS.map((field) => (
                <label className="field inline" key={field.name}>
                  <span>{field.name}</span>
                  <input
                    type="number"
                    aria-label={`Keyframe ${index + 1} ${field.name}`}
                    min={field.min}
                    max={field.max}
                    step={field.step}
                    value={frame[field.name]}
                    disabled={disabled}
                    onChange={(event) =>
                      onChange({
                        ...move,
                        keyframes: frames.map((item, at) =>
                          at === index
                            ? { ...item, [field.name]: Number(event.target.value) }
                            : item,
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                aria-label={`Remove keyframe ${index + 1}`}
                disabled={disabled || frames.length <= 2}
                onClick={() =>
                  onChange({ ...move, keyframes: frames.filter((_, at) => at !== index) })
                }
              >
                Remove
              </button>
            </div>
          ))}
          <div className="row-actions">
            <button
              type="button"
              disabled={disabled || frames.length >= CAMERA_KEYFRAMES_MAX}
              onClick={addKeyframe}
            >
              Add keyframe
            </button>
            <button type="button" disabled={disabled} onClick={() => onChange(undefined)}>
              Remove camera move
            </button>
          </div>
        </>
      )}
      {props.problem !== undefined && (
        <p className="small error" role="alert">
          {props.problem}
        </p>
      )}
      <button
        type="button"
        disabled={disabled || props.problem !== undefined}
        onClick={props.onSave}
      >
        Save camera move
      </button>
    </fieldset>
  );
}

export function ImageEditor({ ctx, asset }: { ctx: EditorContext; asset: Atomic }) {
  const [draft, setDraft] = useState<Atomic>(asset);
  const [lore, setLore] = useState(asset.lore ?? "");
  const [move, setMove] = useState(asset.camera);
  const parsed = move === undefined ? undefined : cameraMoveSchema.safeParse(move);
  const problem = parsed?.success === false ? parsed.error.issues[0]?.message : undefined;
  const owner = draft.file === undefined ? ctx.packId : ownerOf(ctx.rows, ctx.packId, draft.file);
  // The preview plays the move being edited; an unfinished one is left out until it is valid.
  const library = useMemo(() => {
    const shown: Atomic = { ...draft };
    if (move !== undefined && cameraMoveSchema.safeParse(move).success) shown.camera = move;
    else delete shown.camera;
    return stageLibraryOf(ctx.rows, ctx.packId, { assets: { [ctx.row.id]: shown } });
  }, [ctx.rows, ctx.packId, ctx.row.id, draft, move]);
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
      {draft.kind === "image" && (
        <CameraEditor
          move={move}
          problem={problem}
          disabled={!ctx.editable || ctx.busy}
          onChange={setMove}
          onSave={() => {
            const next: Atomic = { ...draft };
            if (move === undefined) delete next.camera;
            else next.camera = move;
            saveDraft(next);
          }}
        />
      )}
      <GameArtSearch
        ctx={ctx}
        modalities={["image"]}
        kind={draft.kind}
        pools={poolsWith(ctx.rows, ctx.row.id)}
      />
      <StagePreview library={library} refFor={() => ctx.row.id} moods={[]} onError={ctx.notify} />
    </div>
  );
}
