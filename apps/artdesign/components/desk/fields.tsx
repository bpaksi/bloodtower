"use client";

// The small controls of the right panel: a stepper, a choice of two, and a titled field.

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
