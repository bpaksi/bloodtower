"use client";

// The beat over time (#1298, #1299): one row for each kind of piece in use, the playhead, and the
// pieces themselves to choose, move and trim, by mouse or by keyboard.
import { Fragment, useMemo, useRef, useState } from "react";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  type PictureClip,
  type PieceState,
  rowKey,
  rowsOfBeat,
  spanOf,
  type TimelineRow,
  type TowerLane,
  type Track,
} from "../../lib/beat-timeline.ts";
import { type Namer, STATE_NAMES, TRANSITION_NAMES } from "../../lib/piece-names.ts";
import { type Change, EMPTY_BEAT_MS, picturesOf, transitionMs } from "../../lib/timeline-edit.ts";
import { Wave } from "./Wave.tsx";

export const ONE: Record<Track, string> = {
  picture: "a picture",
  camera: "a movement",
  visual: "an effect on a picture",
  dialogue: "a line",
  mouth: "a mouth",
  ambience: "ambience",
  music: "music",
  effects: "a sound effect",
  tower: "a Tower cue",
};
/** What one press of a row's + adds. Rows the desk cannot add to have none. */
export const addsTo = ({ track, lane }: Pick<TimelineRow, "track" | "lane">): string | undefined =>
  track === "mouth" || lane === "drums" || lane === "word"
    ? undefined
    : lane === "lights"
      ? "lights"
      : lane === "sound"
        ? "a Tower sound"
        : ONE[track];

export const clock = (ms: number): string => {
  const tenths = Math.round(ms / 100);
  const seconds = (tenths % 600) / 10;
  return `${Math.floor(tenths / 600)}:${seconds.toFixed(1).padStart(4, "0")}`;
};

export type Chosen = {
  id: string;
  /** The transition into this picture. */
  join?: true | undefined;
  /** The foe layer of this picture. */
  foe?: true | undefined;
} | null;

/** Somewhere to drop the next piece after the last one. */
export const viewMs = (timeline: BeatTimeline): number =>
  Math.max(timeline.durationMs, timeline.clips.length === 0 ? EMPTY_BEAT_MS : 1000) * 1.04;

const EDGE_PX = 9;

const Turn = ({ again = false }: { again?: boolean }) => (
  <svg className="turn" aria-hidden="true" viewBox="0 0 20 20" data-again={again}>
    <path d="M7.5 3.5 3.5 7.5l4 4M4 7.5h7.5a5 5 0 0 1 0 10H7" />
  </svg>
);

export function Timeline(props: {
  timeline: BeatTimeline;
  /** What each Tower clip does is in the piece it plays. */
  assets: Assets;
  namer: Namer;
  stateOf: (clip: BeatClip) => PieceState | null;
  /** Why the pack's rules refuse a piece, by clip. */
  problems: ReadonlyMap<string, string>;
  imageOf: (clip: PictureClip) => string | undefined;
  /** The recording a piece plays, when there is one. */
  soundOf: (clip: BeatClip) => string | undefined;
  /** How many images the picture is made of. */
  stackOf: (clip: PictureClip) => number;
  guessed: ReadonlySet<string>;
  chosen: Chosen;
  row: Pick<TimelineRow, "track" | "row" | "lane"> | null;
  /** The piece plays a sound that nobody has timed, so where it ends is not known. */
  untimed: (clip: BeatClip) => boolean;
  at: number;
  playing: boolean;
  locked: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onChoose: (chosen: Chosen) => void;
  onRow: (row: TimelineRow) => void;
  onSeek: (ms: number) => void;
  onPlay: () => void;
  onFullScreen: () => void;
  /** What happens when the beat is over, in a word or two. */
  ending: { words: string; open: boolean; refused: boolean };
  onEnding: () => void;
  /** Open flags from play whose moment is known. */
  flags: readonly { id: string; at: number; words: string; chosen: boolean }[];
  onFlag: (id: string) => void;
  /** Why the Tower's clips are not played here, if they are not. */
  towerNote: string | undefined;
  onChange: (
    id: string,
    change: Change,
    to: number,
    how: "drag" | "drop" | "key",
    zoom: number,
  ) => void;
  /** A drag was taken away, by a second finger or the system: nothing moved. */
  onCancel: () => void;
  onAdd: (row: Pick<TimelineRow, "track" | "row" | "lane">) => void;
  onLayers: () => void;
  onSplit: () => void;
  onRemove: () => void;
  onUndo: () => void;
  onRedo: () => void;
  picker?: React.ReactNode;
}) {
  const { timeline, namer, chosen, at, locked } = props;
  const [zoom, setZoom] = useState(1);
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    change: Change;
    x: number;
    from: number;
    moved: boolean;
  } | null>(null);
  const rows = useMemo(() => rowsOfBeat(timeline, props.assets), [timeline, props.assets]);
  const noted = props.towerNote ? rows.findLast(({ track }) => track === "tower") : undefined;
  const total = viewMs(timeline);
  const part = (ms: number) => `${(ms / total) * 100}%`;
  const msAt = (x: number): number => {
    const box = area.current?.getBoundingClientRect();
    if (!box || box.width === 0) return 0;
    return Math.max(0, Math.min(timeline.durationMs, ((x - box.left) / box.width) * total));
  };
  const step = [1, 2, 5, 10, 30, 60].find((s) => (total / 1000 / s) * 64 < 720 * zoom) ?? 60;
  const ticks = Array.from({ length: Math.ceil(total / 1000 / step) }, (_, i) => i * step);

  const clipButton = (clip: BeatClip, lane: TowerLane | undefined) => {
    const { start, end } = spanOf(clip, timeline);
    const state = props.stateOf(clip);
    const problem = props.problems.get(clip.id);
    const name = namer.clip(clip, timeline);
    const picture = clip.track === "picture" ? props.imageOf(clip) : undefined;
    const sound = props.soundOf(clip);
    const images = clip.track === "picture" ? props.stackOf(clip) : 0;
    const pressed = chosen?.id === clip.id && !chosen.join;
    const own = clip.track !== "mouth" && !locked;
    // The Tower plays a sound to its end, so only its start is the author's.
    const whole = lane === "sound";
    const untimed = whole && props.untimed(clip);
    const fades =
      "fadeInMs" in clip || "fadeOutMs" in clip
        ? { in: clip.fadeInMs ?? 0, out: clip.fadeOutMs ?? 0 }
        : { in: 0, out: 0 };
    const words = [
      name,
      state && STATE_NAMES[state].toLowerCase(),
      untimed
        ? `from ${(start / 1000).toFixed(1)} seconds, not timed`
        : `${(start / 1000).toFixed(1)} to ${(end / 1000).toFixed(1)} seconds`,
      props.guessed.has(clip.id) && "length is a guess",
      clip.track === "picture" && clip.foeSlot && "a foe stands in it",
      problem,
    ].filter(Boolean);
    return (
      <button
        key={clip.id}
        type="button"
        className={`clip ${state === "missing" ? "missing" : ""} ${problem ? "refused" : ""}`}
        data-clip={clip.id}
        data-track={clip.track}
        data-whole={whole || undefined}
        data-untimed={untimed || undefined}
        aria-pressed={pressed}
        aria-label={words.join(", ")}
        title={words.join(", ")}
        style={{
          left: part(start),
          width: part(end - start),
          ...(picture
            ? {
                backgroundImage: `linear-gradient(90deg,#1b1b1bcc,#1b1b1b33),url("${picture}")`,
                backgroundSize: "cover",
                backgroundPosition: "center 38%",
              }
            : {}),
          ...(clip.track === "picture"
            ? { paddingLeft: `calc(${(transitionMs(clip) / (end - start)) * 100}% + 14px)` }
            : {}),
        }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !own) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const box = event.currentTarget.getBoundingClientRect();
          const change = whole
            ? "move"
            : event.clientX - box.left < EDGE_PX
              ? "start"
              : box.right - event.clientX < EDGE_PX
                ? "end"
                : "move";
          drag.current = {
            id: clip.id,
            change,
            x: event.clientX,
            from: change === "end" ? end : start,
            moved: false,
          };
        }}
        onPointerMove={(event) => {
          const now = drag.current;
          const box = area.current?.getBoundingClientRect();
          if (now === null || !box) return;
          if (!now.moved && Math.abs(event.clientX - now.x) < 4) return;
          now.moved = true;
          const to = now.from + ((event.clientX - now.x) / box.width) * total;
          props.onChange(now.id, now.change, to, "drag", zoom);
        }}
        onPointerUp={(event) => {
          const now = drag.current;
          const box = area.current?.getBoundingClientRect();
          if (now?.moved && box) {
            const to = now.from + ((event.clientX - now.x) / box.width) * total;
            props.onChange(now.id, now.change, to, "drop", zoom);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
          props.onCancel();
        }}
        onClick={() => {
          const moved = drag.current?.moved;
          drag.current = null;
          if (!moved) props.onChoose({ id: clip.id });
        }}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey) return;
          const by = { ArrowLeft: -100, ArrowRight: 100 }[event.key];
          if (by !== undefined) {
            event.preventDefault();
            if (!own) return;
            const change = event.shiftKey ? "end" : event.altKey ? "start" : "move";
            props.onChange(clip.id, change, (change === "end" ? end : start) + by, "key", zoom);
          } else if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            if (!locked && pressed) props.onRemove();
          }
        }}
      >
        {sound && (
          <Wave
            url={sound}
            ms={end - start}
            loops={clip.track === "ambience" || clip.track === "music"}
          />
        )}
        {fades.in > 0 && (
          <i className="fade" style={{ width: `${(fades.in / (end - start)) * 100}%` }} />
        )}
        {fades.out > 0 && (
          <i className="fade out" style={{ width: `${(fades.out / (end - start)) * 100}%` }} />
        )}
        {state && <i className={`clip-dot is-${state}`} />}
        <span className="clip-name">
          {name}
          {untimed && <small>Not timed</small>}
          {state && state !== "final" && <small>{STATE_NAMES[state].toLowerCase()}</small>}
        </span>
        {images > 1 && <i className="stack-mark" title={`A stack of ${images} images`} />}
      </button>
    );
  };

  const joins = () =>
    picturesOf(timeline).map((clip, i) => {
      const kind = clip.in?.kind ?? "cut";
      if (kind === "cut" && i === 0) return null;
      const long = transitionMs(clip);
      const name = namer.clip(clip, timeline);
      return (
        <button
          key={`in-${clip.id}`}
          type="button"
          data-join={clip.id}
          className={kind === "cut" ? "join-cut" : `join ${i === 0 ? "first" : ""}`}
          aria-pressed={chosen?.id === clip.id && chosen.join === true}
          aria-label={
            kind === "cut"
              ? `Cut into ${name}. Change it`
              : `${TRANSITION_NAMES[kind]} into ${name}, ${(long / 1000).toFixed(1)} seconds`
          }
          title={kind === "cut" ? "Cut. Click to change" : TRANSITION_NAMES[kind]}
          style={
            kind === "cut"
              ? { left: part(clip.startMs) }
              : { left: part(clip.startMs), width: part(long) }
          }
          onClick={() => props.onChoose({ id: clip.id, join: true })}
        />
      );
    });

  const on = (row: TimelineRow) => props.row !== null && rowKey(props.row) === rowKey(row);
  return (
    <section className="score" aria-label="Timeline">
      <div className="score-bar">
        <button type="button" className="play" onClick={props.onPlay}>
          {props.playing ? "Stop" : "Play"}
        </button>
        <button
          type="button"
          className="pill-button"
          title="Play this beat alone in a window of its own"
          onClick={props.onFullScreen}
        >
          Full screen
        </button>
        <time>{clock(at)}</time>
        {props.picker}
        <span className="space" />
        <button
          type="button"
          className="pill-button"
          disabled={!props.canUndo}
          onClick={props.onUndo}
          aria-label="Undo"
          title="Undo"
        >
          <Turn />
        </button>
        <button
          type="button"
          className="pill-button"
          disabled={!props.canRedo}
          onClick={props.onRedo}
          aria-label="Redo"
          title="Redo"
        >
          <Turn again />
        </button>
        <button
          type="button"
          className="pill-button"
          disabled={locked || chosen === null}
          onClick={props.onSplit}
        >
          Split
        </button>
        <button
          type="button"
          className="pill-button"
          disabled={locked || chosen === null}
          onClick={props.onRemove}
        >
          Remove
        </button>
        <label>
          Zoom{" "}
          <input
            type="range"
            min="1"
            max="4"
            step="0.25"
            value={zoom}
            aria-label="Zoom the timeline"
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>
      </div>
      <div className="score-scroll">
        <div className="lanes" style={{ width: `${zoom * 100}%` }}>
          <div className="lane-names">
            <div className="ruler-gap" />
            {rows.map((row) => (
              <Fragment key={rowKey(row)}>
                <div className={`lane-name ${on(row) ? "on" : ""}`}>
                  <button type="button" aria-pressed={on(row)} onClick={() => props.onRow(row)}>
                    {row.label}
                  </button>
                  {addsTo(row) && !locked && (
                    <button
                      type="button"
                      className="lane-add"
                      aria-label={`Add ${addsTo(row)} to ${row.label}`}
                      title={`Add ${addsTo(row)} at the playhead`}
                      onClick={() => props.onAdd(row)}
                    >
                      +
                    </button>
                  )}
                </div>
                {row === noted && <div className="lane-note" />}
              </Fragment>
            ))}
            {!locked && (
              <button type="button" className="add-layer" onClick={props.onLayers}>
                Add layer
              </button>
            )}
          </div>
          <div className="lane-area" ref={area}>
            <div
              className="ruler"
              role="slider"
              tabIndex={0}
              aria-label="Playhead"
              aria-valuemin={0}
              aria-valuemax={timeline.durationMs}
              aria-valuenow={Math.round(at)}
              aria-valuetext={`${(at / 1000).toFixed(1)} seconds`}
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                props.onSeek(msAt(event.clientX));
              }}
              onPointerMove={(event) => {
                if (event.currentTarget.hasPointerCapture(event.pointerId))
                  props.onSeek(msAt(event.clientX));
              }}
              onKeyDown={(event) => {
                const big = event.shiftKey ? 1000 : 100;
                const to = {
                  ArrowLeft: at - big,
                  ArrowRight: at + big,
                  Home: 0,
                  End: timeline.durationMs,
                }[event.key];
                if (to === undefined) return;
                event.preventDefault();
                props.onSeek(Math.max(0, Math.min(timeline.durationMs, to)));
              }}
            >
              {ticks.map((s) => (
                <span key={s} style={{ left: part(s * 1000) }}>
                  {s}s
                </span>
              ))}
            </div>
            {props.flags.map((flag) => (
              <button
                key={flag.id}
                type="button"
                className="flag-mark"
                style={{ left: part(flag.at) }}
                aria-pressed={flag.chosen}
                title={flag.words}
                aria-label={`Flag at ${(flag.at / 1000).toFixed(1)} seconds: ${flag.words}`}
                onClick={() => props.onFlag(flag.id)}
              />
            ))}
            {timeline.clips.length > 0 && (
              <button
                type="button"
                className={`end-mark ${props.ending.refused ? "refused" : ""}`}
                style={{ left: part(timeline.durationMs) }}
                aria-pressed={props.ending.open}
                title="What happens when the beat is over"
                aria-label={`When it ends: ${props.ending.words}`}
                onClick={props.onEnding}
              >
                {props.ending.words}
              </button>
            )}
            {rows.map((row) => (
              <Fragment key={rowKey(row)}>
                <div className={`lane ${on(row) ? "on" : ""}`} data-lane={row.lane ?? row.track}>
                  {row.clips.map((clip) => clipButton(clip, row.lane))}
                  {row.track === "picture" && joins()}
                </div>
                {row === noted && <p className="lane-note">{props.towerNote}</p>}
              </Fragment>
            ))}
            <i className="playhead" style={{ left: part(at) }} />
          </div>
        </div>
      </div>
    </section>
  );
}
