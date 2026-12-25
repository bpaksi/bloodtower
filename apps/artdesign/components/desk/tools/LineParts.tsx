"use client";

// Who says what in a line, and how it should sound (#1303). The story's words are only read here: a
// pause or a stutter is kept beside them, and the TV shows the words as the story has them.
import { useRef, useState } from "react";
import {
  joinPart,
  type LinePart,
  NARRATOR,
  PARTS_MAX,
  splitPart,
} from "../../../lib/line-parts.ts";
import { SOUNDS_BETWEEN } from "../../../lib/voices.ts";

export type Person = { id: string; name: string; voice: string };

function Part(props: {
  part: LinePart;
  at: number;
  parts: readonly LinePart[];
  people: readonly Person[];
  off: boolean;
  set: (parts: LinePart[]) => void;
}) {
  const { part, at, parts, people, off } = props;
  const [splitting, setSplitting] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const alone = parts.length === 1;
  const person = people.find(({ id }) => id === part.who);
  const change = (next: Partial<LinePart>) =>
    props.set(parts.map((item, i) => (i === at ? { ...item, ...next } : item)));
  const insert = (mark: string) => {
    const box = field.current;
    const text = part.spoken ?? part.words;
    const from = box?.selectionStart ?? text.length;
    const space = (side: string) => (side === "" || /\s/.test(side) ? "" : " ");
    const put = `${space(text.slice(0, from).slice(-1))}${mark}${space(text.slice(from, from + 1))}`;
    change({ spoken: text.slice(0, from) + put + text.slice(from) });
    // The caret goes behind what was put in, once the box has it.
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(from + put.length, from + put.length);
    });
  };
  const words = part.words.split(/\s+/);
  const called = alone ? "" : ` ${part.id}`;
  return (
    <fieldset className="line-part" aria-label={alone ? "The line" : `Part ${part.id}`}>
      <div className="line-part-who">
        {!alone && <b>{part.id}</b>}
        <select
          aria-label={`Who says it${called}`}
          value={part.who}
          disabled={off}
          onChange={(event) => change({ who: event.target.value, voice: undefined })}
        >
          {people.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <span className="meta">
          {part.voice && part.voice !== person?.voice
            ? `Trying ${part.voice}`
            : (person?.voice ?? "")}
        </span>
      </div>
      <textarea
        ref={field}
        aria-label={`Spoken as${called}`}
        value={part.spoken ?? part.words}
        maxLength={1000}
        rows={Math.min(5, 1 + Math.ceil((part.spoken ?? part.words).length / 40))}
        onChange={(event) => change({ spoken: event.target.value })}
        onBlur={() => {
          if (!part.spoken?.trim() || part.spoken.trim() === part.words)
            change({ spoken: undefined });
        }}
      />
      {part.spoken !== undefined && part.spoken.trim() !== part.words && (
        <p className="meta">
          The TV shows: {part.words}{" "}
          <button type="button" className="link" onClick={() => change({ spoken: undefined })}>
            Say it as written
          </button>
        </p>
      )}
      <div className="line-part-tools">
        {SOUNDS_BETWEEN.map(({ name, mark }) => (
          <button key={name} type="button" disabled={off} onClick={() => insert(mark)}>
            {name}
          </button>
        ))}
        {words.length > 1 && parts.length < PARTS_MAX && (
          <button
            type="button"
            disabled={off}
            aria-expanded={splitting}
            onClick={() => setSplitting(!splitting)}
          >
            Split
          </button>
        )}
        {at > 0 && (
          <button type="button" disabled={off} onClick={() => props.set(joinPart(parts, at))}>
            Join with {parts[at - 1]?.id}
          </button>
        )}
      </div>
      {splitting && (
        <div className="line-part-words">
          <p className="meta">Choose the word the next part begins with.</p>
          {words.map((word, i) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the words of one fixed sentence.
              key={i}
              type="button"
              disabled={i === 0}
              onClick={() => {
                setSplitting(false);
                props.set(splitPart(parts, at, i));
              }}
            >
              {word}
            </button>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function LineParts(props: {
  parts: readonly LinePart[];
  people: readonly Person[];
  off: boolean;
  set: (parts: LinePart[]) => void;
}) {
  const { parts } = props;
  return (
    <div className="desk-field">
      <span>Spoken as</span>
      {parts.map((part, at) => (
        <Part key={part.id} {...props} part={part} at={at} />
      ))}
      <p className="meta">
        Type a stutter as you want it said, like “W-winter”. The TV keeps the story's words.
        {parts.some(({ who }) => who !== NARRATOR) &&
          parts.length > 1 &&
          " Each part is recorded in its own voice."}
      </p>
    </div>
  );
}
