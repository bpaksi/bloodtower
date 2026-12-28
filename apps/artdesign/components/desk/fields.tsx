"use client";

// The small controls of the right panel: a stepper, a choice of two, a slider, and a titled field.
import { useId, useRef } from "react";
import { HELD } from "../../lib/beat-copy.ts";

export function Step(props: {
  label: string;
  value: string;
  less: () => void;
  more: () => void;
  off?: boolean;
}) {
  return (
    <div className="step">
      <button
        type="button"
        aria-label={`Less ${props.label}`}
        disabled={props.off}
        onClick={props.less}
      >
        −
      </button>
      <b>{props.value}</b>
      <button
        type="button"
        aria-label={`More ${props.label}`}
        disabled={props.off}
        onClick={props.more}
      >
        +
      </button>
    </div>
  );
}

export function Two(props: {
  on: boolean;
  yes: string;
  no: string;
  label: string;
  set: (on: boolean) => void;
  off?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: two buttons that belong together, not a form.
    <span className="two" role="group" aria-label={props.label}>
      {[true, false].map((value) => (
        <button
          key={String(value)}
          type="button"
          aria-pressed={props.on === value}
          disabled={props.off}
          onClick={() => props.on !== value && props.set(value)}
        >
          {value ? props.yes : props.no}
        </button>
      ))}
    </span>
  );
}

export function Field(props: {
  title: string;
  side?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="desk-field">
      <span>
        {props.title} {props.side}
      </span>
      {props.children}
    </div>
  );
}

/** Drags of any slider or handle, over the whole page: each is a step of its own to undo. */
let drags = 0;
export const newHold = (): string => `${HELD}${++drags}`;

/** A slider that changes the beat while it moves. One drag is one step, however long it takes. */
export function Slide(props: {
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
  const held = useRef<string | null>(null);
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
          held.current = newHold();
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onBlur={letGo}
        onChange={(event) =>
          props.onChange(
            Number(event.target.value),
            held.current === null ? name : `${held.current} ${name}`,
          )
        }
      />
    </div>
  );
}
