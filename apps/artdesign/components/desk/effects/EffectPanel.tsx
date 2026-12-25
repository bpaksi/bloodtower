"use client";

// One effect you see (#1327): how strong and fast it is, where it stands, its mask, and in front of what.
// Everything here can be changed while the beat plays. The rules are pack-core's own.
import {
  FIGURE_EVERY_MS,
  type SourceAsset,
  type StackLayer,
  VISUAL_KINDS,
  VISUAL_RULES,
  type VisualKind,
  visualLayer,
  visualStands,
} from "@dark-tower/pack-core";
import { useId, useRef } from "react";
import { HELD } from "../../../lib/beat-copy.ts";
import {
  type Assets,
  type BeatTimeline,
  clipOf,
  type EffectPart,
  type PieceState,
  spanOf,
  type VisualClip,
} from "../../../lib/beat-timeline.ts";
import { heading } from "../../../lib/names.ts";
import { STATE_NAMES } from "../../../lib/piece-names.ts";
import { type Change, type EffectChange, needsMask, STEP_MS } from "../../../lib/timeline-edit.ts";
import { Field, Step, Two } from "../fields.tsx";

export const EFFECT_NOTES: Record<VisualKind, string> = {
  light: "A lamp, a window or a moon that glows and wavers",
  mist: "Drifts over the ground, or over all of it",
  fire: "Makes a painted fire move, or adds one",
  sparks: "Rise from a fire",
  water: "Moves the water you mark with a mask",
  figure: "Something that crosses a window or a doorway",
  bats: "Cross the sky now and then",
};
/** The mist's own colour, which the player uses when the clip has none. */
const MIST = "#8a8f92";
const BATS_EVERY_MS = 90_000;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The seven kinds, to add one. */
export function EffectList(props: { off: boolean; onAdd: (kind: VisualKind) => void }) {
  return (
    <div className="big">
      {VISUAL_KINDS.map((kind) => (
        <button key={kind} type="button" disabled={props.off} onClick={() => props.onAdd(kind)}>
          {heading(kind)}
          <small>{EFFECT_NOTES[kind]}</small>
        </button>
      ))}
    </div>
  );
}

/** Drags of any slider, over the whole page: each is a step of its own to undo. */
let drags = 0;

/** A slider that changes the beat while it moves. One drag is one step, however long it takes. */
function Slide(props: {
  name: string;
  value: number;
  low: number;
  high: number;
  step: number;
  off: boolean;
  onChange: (value: number, tag: string) => void;
}) {
  const { name, value } = props;
  const id = useId();
  const held = useRef<number | null>(null);
  const letGo = () => {
    held.current = null;
  };
  return (
    <div className="desk-field slide">
      <label htmlFor={id}>
        {name} <b>{Math.round(value * 100)}%</b>
      </label>
      <input
        id={id}
        type="range"
        min={props.low}
        max={props.high}
        step={props.step}
        value={value}
        disabled={props.off}
        onPointerDown={() => {
          held.current = ++drags;
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onBlur={letGo}
        onChange={(event) =>
          props.onChange(
            Number(event.target.value),
            held.current === null ? name : `${HELD}${held.current} ${name}`,
          )
        }
      />
    </div>
  );
}

/** What the TV shows over the picture for this effect. */
export type Aim = { clip: string; what: "place" | EffectPart };

export type EffectPanelProps = {
  clip: VisualClip;
  timeline: BeatTimeline;
  assets: Assets;
  locked: boolean;
  at: number;
  pictureName: string;
  layers: readonly StackLayer[];
  stateOf: (assetId: string) => PieceState;
  /** Other masks of the same painting that the pack has. */
  masks: readonly { id: string; name: string }[];
  aim: Aim["what"] | null;
  setAim: (what: Aim["what"] | null) => void;
  /** The painting can be shown. */
  drawn: boolean;
  apply: (change: EffectChange, tag?: string, pieces?: Record<string, SourceAsset>) => void;
  onTime: (id: string, change: Change, to: number) => void;
  /** A piece with nothing in it yet, for this effect. */
  onNewPart: (part: EffectPart) => void;
  onTool: (tool: "make" | "takes", part: EffectPart) => void;
};

const maskOf = (assets: Assets, id: string): string | undefined => {
  const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
  return asset?.type === "atomic" ? asset.mask_of : undefined;
};

export function EffectPanel(props: EffectPanelProps) {
  const { clip, timeline, locked, layers, aim, setAim } = props;
  const { kind } = clip;
  const { takes } = VISUAL_RULES[kind];
  const { start, end } = spanOf(clip, timeline);
  const fit = clip.startMs === undefined;
  const set = (change: EffectChange, tag?: string) =>
    props.apply(change, tag && `${tag} ${clip.id}`);
  const grounded = (over: number | undefined) =>
    layers[visualLayer({ ...clip, over }, layers.length)]?.ground !== undefined;
  const bottom = clip.place ? clip.place.y + clip.place.height : 1;
  const foot = clip.foot ?? bottom;
  const every = clip.everyMs ?? (kind === "bats" ? BATS_EVERY_MS : FIGURE_EVERY_MS);
  const mustPlace = VISUAL_RULES[kind].needs.some(
    (group) =>
      group.includes("place") &&
      !group.some((name) => name !== "place" && clip[name as "mask"] !== undefined),
  );
  return (
    <>
      <p className="meta">
        {EFFECT_NOTES[kind]}. It is on “{props.pictureName}”.
      </p>
      <Slide
        name="Strength"
        value={clip.strength ?? 1}
        low={0}
        high={2}
        step={0.05}
        off={locked}
        onChange={(strength, tag) => set({ strength }, tag)}
      />
      <Slide
        name="Speed"
        value={clip.speed ?? 1}
        low={0.1}
        high={4}
        step={0.05}
        off={locked}
        onChange={(speed, tag) => set({ speed }, tag)}
      />
      <Field
        title="As long as the picture"
        side={
          <Two
            label="As long as the picture"
            on={fit}
            yes="Yes"
            no="No"
            off={locked}
            set={(next) => set({ fit: next })}
          />
        }
      />
      {!fit && (
        <>
          <Field
            title="Starts at"
            side={
              <Step
                label="start"
                value={seconds(start)}
                off={locked}
                less={() => props.onTime(clip.id, "move", start - 500)}
                more={() => props.onTime(clip.id, "move", start + 500)}
              />
            }
          />
          <Field
            title="Lasts"
            side={
              <Step
                label="length"
                value={seconds(end - start)}
                off={locked}
                less={() => props.onTime(clip.id, "end", end - 500)}
                more={() => props.onTime(clip.id, "end", end + 500)}
              />
            }
          />
        </>
      )}
      {takes.includes("color") && (
        <Field
          title="Colour"
          side={
            <span className="colour">
              {clip.color && (
                <button
                  type="button"
                  className="pill-button"
                  disabled={locked}
                  onClick={() => set({ color: undefined })}
                >
                  Its own
                </button>
              )}
              <input
                type="color"
                aria-label="Colour"
                value={clip.color ?? MIST}
                disabled={locked}
                onChange={(event) => set({ color: event.target.value }, "colour")}
              />
            </span>
          }
        />
      )}
      {takes.includes("atMs") && (
        <Field
          title="Crosses"
          side={
            <Two
              label="Crosses"
              on={clip.atMs === undefined}
              yes="Again and again"
              no="Once"
              off={locked}
              set={(again) =>
                set(
                  again
                    ? { atMs: undefined }
                    : {
                        everyMs: undefined,
                        atMs: Math.max(start, Math.min(end - STEP_MS, Math.round(props.at))),
                      },
                )
              }
            />
          }
        />
      )}
      {clip.atMs !== undefined ? (
        <Field
          title="It comes at"
          side={
            <Step
              label="time it comes"
              value={seconds(clip.atMs)}
              off={locked}
              less={() => set({ atMs: Math.max(start, (clip.atMs ?? 0) - 500) }, "comes")}
              more={() => set({ atMs: Math.min(end - STEP_MS, (clip.atMs ?? 0) + 500) }, "comes")}
            />
          }
        />
      ) : (
        takes.includes("everyMs") && (
          <Field
            title="Every"
            side={
              <Step
                label="time between"
                value={`${Math.round(every / 1000)} s`}
                off={locked}
                less={() => set({ everyMs: Math.max(5000, every - 5000) }, "every")}
                more={() => set({ everyMs: Math.min(600_000, every + 5000) }, "every")}
              />
            }
          />
        )
      )}
      {layers.length > 1 && (
        <Field title="In front of">
          <select
            aria-label="In front of"
            value={clip.over ?? ""}
            disabled={locked}
            onChange={(event) => {
              const over = event.target.value === "" ? undefined : Number(event.target.value);
              set({ over, ...(grounded(over) ? {} : { foot: undefined }) });
            }}
          >
            <option value="">Everything</option>
            {layers.slice(0, -1).map((layer, at) => (
              <option key={layer.file} value={at}>
                {layer.name}
              </option>
            ))}
          </select>
          <p className="meta">What is nearer hides it.</p>
        </Field>
      )}
      {layers.length <= 1 && clip.over !== undefined && (
        <p className="beat-saves">
          <button
            type="button"
            className="pill-button"
            disabled={locked}
            onClick={() => set({ over: undefined, foot: undefined })}
          >
            Put it in front of the whole picture
          </button>
        </p>
      )}
      {takes.includes("place") && (
        <Field
          title="Place"
          side={
            clip.place && !mustPlace ? (
              <button
                type="button"
                className="pill-button"
                disabled={locked}
                onClick={() => {
                  setAim(null);
                  set({ place: undefined, foot: undefined });
                }}
              >
                All of the picture
              </button>
            ) : undefined
          }
        >
          <p className="meta">
            {clip.place
              ? `${Math.round(clip.place.width * 100)}% wide and ${Math.round(clip.place.height * 100)}% high, ${Math.round(clip.place.x * 100)}% from the left and ${Math.round(clip.place.y * 100)}% from the top.`
              : "All of the picture."}
          </p>
          <button
            type="button"
            className="pill-button"
            aria-pressed={aim === "place"}
            disabled={locked || !props.drawn}
            onClick={() => {
              if (!clip.place) set({ place: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } });
              setAim(aim === "place" ? null : "place");
            }}
          >
            {aim === "place" ? "Done" : "Move it on the picture"}
          </button>
        </Field>
      )}
      {visualStands(clip) && grounded(clip.over) && (
        <Field
          title="Stands at"
          side={
            <Step
              label="height it stands at"
              value={`${Math.round(foot * 100)}%`}
              off={locked}
              less={() => set({ foot: Math.max(0, Math.round(foot * 100 - 1) / 100) }, "foot")}
              more={() => set({ foot: Math.min(1, Math.round(foot * 100 + 1) / 100) }, "foot")}
            />
          }
        >
          <p className="meta">From the top of the picture. It moves with the ground there.</p>
        </Field>
      )}
      {takes.includes("mask") && <Part {...props} part="mask" />}
      {takes.includes("art") && <Part {...props} part="art" />}
    </>
  );
}

const PARTS: Record<EffectPart, { title: string; add: string; none: string; note: string }> = {
  mask: {
    title: "Mask",
    add: "Add a mask",
    none: "It has none, so it shows in all of its place.",
    note: "A black picture, white where the effect shows.",
  },
  art: {
    title: "Fire from another picture",
    add: "Add one",
    none: "It moves the fire in the painting.",
    note: "A fire on black, laid over the painting.",
  },
};

/** One picture of the effect's own: see it, make it again, or take it off. */
function Part(props: EffectPanelProps & { part: EffectPart }) {
  const { clip, part, locked, aim, setAim, assets } = props;
  const words = PARTS[part];
  const id = clip[part];
  const picture = clipOf(props.timeline, clip.picture);
  const painting = picture?.track === "picture" ? picture.ref : undefined;
  if (id === undefined)
    return (
      <Field
        title={words.title}
        side={
          <button
            type="button"
            className="pill-button"
            disabled={locked}
            onClick={() => props.onNewPart(part)}
          >
            {words.add}
          </button>
        }
      >
        <p className="meta">{words.none}</p>
      </Field>
    );
  const state = props.stateOf(id);
  const elsewhere = part === "mask" && maskOf(assets, id) !== painting;
  const optional = !(
    part === "mask" &&
    (needsMask(clip.kind) || (clip.kind === "light" && !clip.place))
  );
  return (
    <Field title={words.title} side={<em className={`is-${state}`}>{STATE_NAMES[state]}</em>}>
      <p className="meta">
        {elsewhere
          ? "This mask is for another painting, so it cannot be used on this one."
          : state === "missing"
            ? `${words.note} There is none yet, so nothing shows.`
            : words.note}
      </p>
      <p className="beat-saves">
        {state !== "missing" && !elsewhere && (
          <button
            type="button"
            className="pill-button"
            aria-pressed={aim === part}
            disabled={!props.drawn}
            onClick={() => setAim(aim === part ? null : part)}
          >
            {aim === part ? "Hide it" : part === "mask" ? "Show it on the picture" : "Show it"}
          </button>
        )}
        {elsewhere ? (
          <button
            type="button"
            className="pill-button strong"
            disabled={locked}
            onClick={() => props.onNewPart(part)}
          >
            Start a new one
          </button>
        ) : (
          <button
            type="button"
            className={`pill-button ${state === "missing" ? "strong" : ""}`}
            onClick={() => props.onTool("make", part)}
          >
            {state === "missing" ? "Make it" : "Make it again"}
          </button>
        )}
        {state !== "missing" && !elsewhere && (
          <button type="button" className="pill-button" onClick={() => props.onTool("takes", part)}>
            Takes
          </button>
        )}
        {optional && (
          <button
            type="button"
            className="pill-button"
            disabled={locked}
            onClick={() => {
              setAim(null);
              props.apply({ [part]: undefined, ...(part === "art" ? { foot: undefined } : {}) });
            }}
          >
            Take it off
          </button>
        )}
      </p>
      {part === "mask" && props.masks.some((mask) => mask.id !== id) && (
        <select
          aria-label="Use another mask of this picture"
          value={id}
          disabled={locked}
          onChange={(event) => props.apply({ mask: event.target.value })}
        >
          {!props.masks.some((mask) => mask.id === id) && <option value={id}>This one</option>}
          {props.masks.map((mask) => (
            <option key={mask.id} value={mask.id}>
              {mask.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
