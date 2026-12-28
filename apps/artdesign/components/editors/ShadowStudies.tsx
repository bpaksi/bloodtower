"use client";

// The two shadow studies of a painting (#1137, DEC-997). Watching is the painting alone. Hungry and
// Furious are each a shape drawn over it, edited, undone and saved on its own. The painting is never
// written.
import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { OpenShadows } from "../../lib/server/shadows.ts";
import {
  addPoint,
  blurOf,
  change,
  drawnPoints,
  type Editing,
  editingOf,
  isStale,
  MOOD_NAMES,
  MOODS,
  type Mood,
  movePoint,
  type Point,
  removePoint,
  SHADOW_COLOUR,
  type Shadow,
  sameShadow,
  startShadow,
  undo,
  VIEW_NAMES,
  VIEWS,
  type View,
} from "../../lib/shadow.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { asNotice, call, type Notice } from "../api.ts";
import { MediaCanvas } from "../MediaProblem.tsx";
import { useRemembered } from "./MediaTakesTab.tsx";
import type { EditorContext } from "./parts.tsx";
import { Recovery, useKept, valuesPart } from "./Recovery.tsx";
import { ShadowExports } from "./ShadowExports.tsx";
import "./shadows.css";

type Drafts = Record<Mood, Editing>;

const STEPS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** What a mood's editor is compared with: the saved shape, or the one it starts from. */
const base = (found: OpenShadows, mood: Mood): Shadow =>
  found.shadows[mood] ?? startShadow(mood, found.painting);

type Studies = { found: OpenShadows; drafts: Drafts };

/**
 * A fresh look at the pack. A mood with unsaved changes keeps its draft and the saved shape it was
 * opened with, so a shape saved elsewhere since is still a choice to make and never just replaced.
 */
function follow(before: Studies | null, fresh: OpenShadows): Studies {
  const shadows = { ...fresh.shadows };
  const drafts = {} as Drafts;
  for (const mood of MOODS) {
    const draft = before?.drafts[mood];
    if (before && draft && !sameShadow(draft.now, base(before.found, mood))) {
      const opened = before.found.shadows[mood];
      if (opened) shadows[mood] = opened;
      else delete shadows[mood];
      drafts[mood] = draft;
    } else {
      drafts[mood] = editingOf(base(fresh, mood));
    }
  }
  return { found: { ...fresh, shadows }, drafts };
}

/** A painting's own picture, or its shadow studies in its place. */
export function ShadowSwitch({ ctx, children }: { ctx: EditorContext; children: ReactNode }) {
  const [show, setShow] = useRemembered("shadows", false);
  // Once opened it stays on the page, so putting it away loses nothing unsaved.
  const [opened, setOpened] = useState(show);
  return (
    <>
      <div className="transport" role="toolbar" aria-label="Shadows">
        <button
          type="button"
          aria-pressed={show}
          onClick={() => {
            setOpened(true);
            setShow(!show);
          }}
        >
          Shadow studies
        </button>
      </div>
      {opened && (
        <div hidden={!show}>
          <ShadowStudies ctx={ctx} />
        </div>
      )}
      {!show && children}
    </>
  );
}

export function ShadowStudies({ ctx }: { ctx: EditorContext }) {
  const [state, setState] = useState<Studies | null>(null);
  const [problem, setProblem] = useState<Notice | null>(null);
  const [view, setView] = useState<View>("watching");
  const [picked, setPicked] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  /** A save that ran into a newer shape, saved from somewhere else. */
  const [clash, setClash] = useState<{ mood: Mood; stored: Shadow | null } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);
  const { packId, row } = ctx;

  const load = useCallback(async () => {
    try {
      const found = await call<OpenShadows>("/api/shadows", "POST", {
        pack: packId,
        row: row.key,
      });
      setProblem(null);
      setState((now) => follow(now, found));
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] open shadows: ${notice.message}`);
      setProblem(notice);
    }
  }, [packId, row.key]);
  useEffect(() => {
    void load();
  }, [load]);

  const unsaved = state
    ? MOODS.filter((mood) => !sameShadow(state.drafts[mood].now, base(state.found, mood)))
    : [];
  const dirty = unsaved.length > 0;
  const set = (mood: Mood, next: (editing: Editing) => Editing) =>
    setState((now) =>
      now ? { ...now, drafts: { ...now.drafts, [mood]: next(now.drafts[mood]) } } : now,
    );
  const piece = `${packId} shadows ${row.key}`;
  const parts = {
    shape: valuesPart<Shadow>(
      Object.fromEntries(unsaved.map((mood) => [mood, state?.drafts[mood].now as Shadow])),
      (mood) => (state ? base(state.found, mood as Mood) : undefined),
      (back) => {
        for (const mood of MOODS) {
          const shadow = back[mood];
          if (shadow) set(mood, (editing) => change(editing, shadow));
        }
      },
      { label: (mood) => `${MOOD_NAMES[mood as Mood]} shadow` },
    ),
  };
  const kept = useKept(piece, parts, dirty);

  // Also shown over an editor that is already open, when a later look fails.
  const trouble = problem && (
    <div className="card" role="alert">
      <p>
        {problem.message} <span className="code">{problem.code}</span>
      </p>
      <button type="button" onClick={() => void load()}>
        Try again
      </button>
    </div>
  );

  if (!state) {
    return (
      trouble || (
        <p className="muted" role="status">
          Opening the painting…
        </p>
      )
    );
  }

  const { found, drafts } = state;
  const mood = view === "watching" ? null : view;
  const editing = mood ? drafts[mood] : null;
  const shadow = editing?.now;
  const stale = shadow ? isStale(shadow, found.painting) : false;
  const editable = ctx.editable && !stale;
  const point = shadow ? Math.min(picked, shadow.points.length - 1) : 0;

  const edit = (next: (now: Shadow) => Shadow, gesture: string | null = null) => {
    if (mood) set(mood, (now) => change(now, next(now.now), gesture));
  };
  const done = () => {
    if (mood) set(mood, (now) => ({ ...now, gesture: null }));
  };
  const at = (event: PointerEvent): Point | null => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
    };
  };

  const save = async (which: Mood, over?: { stored: Shadow | null }) => {
    const sent = drafts[which].now;
    await ctx.run("save the shadow", async () => {
      let written: Parameters<EditorContext["afterWrite"]>[0];
      try {
        written = await call(
          "/api/authoring",
          "POST",
          {
            pack: packId,
            op: "shadow",
            row: row.key,
            mood: which,
            painting: found.painting,
            shadow: sent,
            opened: found.shadows[which] ?? null,
            ...(over ? { over: over.stored } : {}),
          },
          // Asked for so the answer carries the newer shape; this editor offers the choice itself.
          { target: `shadow:${row.key}:${which}`, keepMine: () => {} },
        );
      } catch (error) {
        const notice = asNotice(error);
        if (notice.conflict) {
          setClash({ mood: which, stored: (notice.conflict.stored ?? null) as Shadow | null });
        }
        if (notice.code === "GF_SHADOW_STALE") await load();
        throw { code: notice.code, message: notice.message } satisfies Notice;
      }
      setClash(null);
      setState((now) =>
        now
          ? {
              ...now,
              found: { ...now.found, shadows: { ...now.found.shadows, [which]: sent } },
            }
          : now,
      );
      ctx.afterWrite(written);
    });
  };
  const openNewer = () => {
    if (!clash) return;
    const { mood: which, stored } = clash;
    const shadows = { ...found.shadows };
    if (stored) shadows[which] = stored;
    else delete shadows[which];
    const next = { ...found, shadows };
    setState({
      found: next,
      drafts: { ...drafts, [which]: change(drafts[which], base(next, which)) },
    });
    setClash(null);
  };

  const url = `${packMediaUrl(found.pack, found.file)}&revision=${found.painting}`;
  const overlay = () => {
    if (!shadow || !size) return null;
    const shape = drawnPoints(shadow, size.w, size.h)
      .map((p) => `${p.x},${p.y}`)
      .join(" ");
    return (
      <svg
        viewBox={`0 0 ${size.w} ${size.h}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        data-testid="shadow-shape"
      >
        <filter
          id="shadow-edge"
          filterUnits="userSpaceOnUse"
          x={-size.w / 2}
          y={-size.h / 2}
          width={size.w * 2}
          height={size.h * 2}
        >
          <feGaussianBlur stdDeviation={blurOf(shadow.softness, size.w)} />
        </filter>
        <polygon
          points={shape}
          fill={SHADOW_COLOUR}
          fillOpacity={shadow.opacity}
          filter="url(#shadow-edge)"
        />
      </svg>
    );
  };

  const slider = (name: "softness" | "opacity", label: string) =>
    shadow && (
      <label className="shadow-slider">
        <span>{label}</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={shadow[name]}
          disabled={!editable}
          onChange={(event) => {
            const value = Number(event.target.value);
            edit((now) => ({ ...now, [name]: value }), name);
          }}
          onPointerUp={done}
          onKeyUp={done}
          onBlur={done}
        />
        <output>{Math.round(shadow[name] * 100)}%</output>
      </label>
    );

  return (
    <div className="shadows shadow-editor" data-dirty={dirty}>
      <div className="transport" role="toolbar" aria-label="Which view">
        {VIEWS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={view === name}
            onClick={() => {
              setView(name);
              setPicked(0);
            }}
          >
            {VIEW_NAMES[name]}
            {name !== "watching" && unsaved.includes(name) && " •"}
          </button>
        ))}
      </div>
      {trouble}
      <Recovery piece={piece} parts={parts} dirty={dirty} />
      {!kept && dirty && (
        <p role="status">This browser cannot keep a copy of unsaved work. Save before you leave.</p>
      )}
      <MediaCanvas key={url} url={url} onError={ctx.notify}>
        {(src, onLoadError) => (
          <div
            className="shadow-picture"
            ref={box}
            // Short enough that the sliders and Save stay in view under it.
            style={size ? { maxWidth: `calc(48vh * ${size.w / size.h})` } : undefined}
          >
            {/* biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media. */}
            <img
              src={src}
              alt={`${row.name}, ${mood ? `${MOOD_NAMES[mood]} shadow` : "Watching"}`}
              draggable={false}
              onError={onLoadError}
              onLoad={(event) => {
                const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
                setSize({ w, h });
              }}
            />
            {overlay()}
            {editable &&
              shadow?.points.map((p, index) => (
                <button
                  // biome-ignore lint/suspicious/noArrayIndexKey: a point is known by its place in the outline.
                  key={index}
                  type="button"
                  className="shadow-point"
                  aria-label={`Point ${index + 1}`}
                  aria-pressed={index === point}
                  style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                  onFocus={() => setPicked(index)}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                    event.currentTarget.focus();
                    dragging.current = index;
                  }}
                  onPointerMove={(event) => {
                    const to = dragging.current === index ? at(event) : null;
                    if (to) edit((now) => movePoint(now, index, to), `point ${index}`);
                  }}
                  onLostPointerCapture={() => {
                    dragging.current = null;
                    done();
                  }}
                  onPointerUp={() => {
                    dragging.current = null;
                    done();
                  }}
                  onKeyDown={(event) => {
                    const step = STEPS[event.key];
                    if (!step) return;
                    event.preventDefault();
                    const by = event.shiftKey ? 0.025 : 0.005;
                    edit((now) => {
                      const from = now.points[index] ?? p;
                      return movePoint(now, index, {
                        x: from.x + step[0] * by,
                        y: from.y + step[1] * by,
                      });
                    }, `key ${index}`);
                  }}
                  onKeyUp={done}
                />
              ))}
          </div>
        )}
      </MediaCanvas>
      {!mood && <p className="muted">Watching is the painting alone.</p>}
      {mood && shadow && editing && (
        <>
          {stale && (
            <div className="card" role="alert">
              <p>
                The painting changed since the {MOOD_NAMES[mood]} shadow was drawn. Look at it over
                the new painting before you use it again.
              </p>
              <button
                type="button"
                disabled={!ctx.editable}
                onClick={() => edit((now) => ({ ...now, painting: found.painting }))}
              >
                Use this shape on the new painting
              </button>
            </div>
          )}
          {slider("softness", "Edge softness")}
          {slider("opacity", "Opacity")}
          <div className="transport" role="toolbar" aria-label="Shadow tools">
            <button
              type="button"
              disabled={!editable}
              onClick={() => {
                edit((now) => addPoint(now, point));
                setPicked(point + 1);
              }}
            >
              Add point after
            </button>
            <button
              type="button"
              disabled={!editable}
              onClick={() => edit((now) => removePoint(now, point))}
            >
              Remove point
            </button>
            <button
              type="button"
              disabled={!ctx.editable || editing.past.length === 0}
              onClick={() => set(mood, undo)}
            >
              Undo
            </button>
            <button
              type="button"
              disabled={!ctx.editable || sameShadow(shadow, base(found, mood))}
              onClick={() => edit(() => base(found, mood))}
            >
              Reset
            </button>
            <button
              type="button"
              className="primary"
              disabled={!editable || ctx.busy || (found.shadows[mood] && !unsaved.includes(mood))}
              onClick={() => void save(mood)}
            >
              Save {MOOD_NAMES[mood]}
            </button>
          </div>
          {clash?.mood === mood && (
            <div className="card" role="alert">
              <p>This shadow was saved from somewhere else after you opened it.</p>
              <button type="button" onClick={openNewer}>
                Open the saved shape
              </button>{" "}
              <button type="button" disabled={ctx.busy} onClick={() => void save(mood, clash)}>
                Keep mine
              </button>
            </div>
          )}
        </>
      )}
      <ShadowExports
        ctx={ctx}
        onStale={load}
        // A save, a new painting or a saved camera move asks whether the last export still shows it.
        saved={JSON.stringify([found.painting, found.shadows, ctx.row.value])}
        waiting={
          dirty
            ? "Save your changes first."
            : MOODS.every((name) => found.shadows[name])
              ? null
              : "Save both shadows first."
        }
      />
    </div>
  );
}
