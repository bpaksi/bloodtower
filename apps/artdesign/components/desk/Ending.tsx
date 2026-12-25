"use client";

// What happens when the beat is over (#1327): it holds, starts again, or goes to another beat.
import { type Ending as End, PICTURE_TRANSITIONS } from "@dark-tower/pack-core";
import type { BeatTimeline } from "../../lib/beat-timeline.ts";
import type { NextBeat } from "../../lib/ending.ts";
import { TRANSITION_NAMES } from "../../lib/piece-names.ts";
import { type EditResult, endingIn, setEnding } from "../../lib/timeline-edit.ts";
import { Field, Step } from "./fields.tsx";

const NOTES: Record<End["kind"], [string, string]> = {
  hold: ["Hold", "The last picture stays. Its effects and the ambience go on"],
  loop: ["Loop", "It starts again, until the game goes on"],
  "go-to": ["Go to", "Another beat plays, and then its own ending"],
};

/** The ending in a word or two, for its mark on the timeline. */
export const endingWords = (timeline: BeatTimeline, beats: readonly NextBeat[]): string => {
  const { ending } = timeline;
  if (ending?.kind === "loop") return "Loops";
  if (ending?.kind !== "go-to") return "Holds";
  return `Goes to ${beats.find(({ ref }) => ref === ending.beat)?.title ?? "a beat that is gone"}`;
};

export function Ending(props: {
  timeline: BeatTimeline;
  beats: readonly NextBeat[];
  problems: readonly string[];
  locked: boolean;
  /** The end is being shown. */
  seeing: boolean;
  apply: (result: EditResult, tag?: string) => void;
  onSee: () => void;
  /** Open the beat it goes to. */
  onOpen: ((ref: string) => void) | undefined;
}) {
  const { timeline, beats, locked } = props;
  const ending: End = timeline.ending ?? { kind: "hold" };
  const goes = ending.kind === "go-to" ? ending : undefined;
  const set = (next: End, tag?: string) => props.apply(setEnding(timeline, next), tag);
  const first = beats.find(({ why }) => why === undefined);
  const comes = goes?.in ?? { kind: "cut" as const };
  const long = comes.kind === "cut" ? 0 : comes.durationMs;
  return (
    <section aria-label="When it ends">
      <h2 className="side-title">When it ends</h2>
      <div className="options" role="radiogroup" aria-label="When it ends">
        {(["hold", "loop", "go-to"] as const).map((kind) => (
          // biome-ignore lint/a11y/useSemanticElements: a choice drawn as a card.
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={ending.kind === kind}
            disabled={locked || (kind === "go-to" && !first && !goes)}
            onClick={() => {
              if (kind === ending.kind) return;
              if (kind !== "go-to") set({ kind });
              else if (first) set({ kind, beat: first.ref });
            }}
          >
            {NOTES[kind][0]}
            <small>
              {kind === "go-to" && !first ? "No beat has a timeline yet" : NOTES[kind][1]}
            </small>
          </button>
        ))}
      </div>
      {props.problems.map((text) => (
        <p key={text} className="desk-note refused" role="alert">
          {text}
        </p>
      ))}
      {goes && (
        <>
          <Field
            title="The next beat"
            side={
              props.onOpen && (
                <button
                  type="button"
                  className="pill-button"
                  onClick={() => props.onOpen?.(goes.beat)}
                >
                  Open it
                </button>
              )
            }
          >
            <div className="options next-beats" role="radiogroup" aria-label="The next beat">
              {beats.map(({ ref, title, why }) => (
                // biome-ignore lint/a11y/useSemanticElements: a choice drawn as a card.
                <button
                  key={ref}
                  type="button"
                  role="radio"
                  aria-checked={goes.beat === ref}
                  disabled={locked || why !== undefined}
                  onClick={() => set({ ...goes, beat: ref })}
                >
                  {title}
                  {why && <small>{why}</small>}
                </button>
              ))}
            </div>
          </Field>
          <Field title="How it comes in">
            <select
              aria-label="How it comes in"
              value={comes.kind}
              disabled={locked}
              onChange={(event) => {
                const kind = PICTURE_TRANSITIONS.find((name) => name === event.target.value);
                if (kind) set({ ...goes, in: endingIn(kind, long || undefined) });
              }}
            >
              {PICTURE_TRANSITIONS.map((kind) => (
                <option key={kind} value={kind}>
                  {TRANSITION_NAMES[kind]}
                </option>
              ))}
            </select>
          </Field>
          {comes.kind !== "cut" && (
            <Field
              title="Length"
              side={
                <Step
                  label="length"
                  value={`${(long / 1000).toFixed(1)} s`}
                  off={locked}
                  less={() => set({ ...goes, in: endingIn(comes.kind, long - 500) }, "ending in")}
                  more={() => set({ ...goes, in: endingIn(comes.kind, long + 500) }, "ending in")}
                />
              }
            />
          )}
        </>
      )}
      <p className="desk-field">
        <button
          type="button"
          className="pill-button strong"
          disabled={props.problems.length > 0 || timeline.durationMs === 0}
          onClick={props.onSee}
        >
          {props.seeing ? "Stop" : "See the ending"}
        </button>
      </p>
      <p className="meta">
        It plays the last two seconds and what comes after. The Tower stops at the beat's end.
      </p>
    </section>
  );
}
