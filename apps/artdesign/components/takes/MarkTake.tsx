"use client";

import { useEffect, useRef, useState } from "react";
import type { TakeMarks } from "./marks.ts";
import type { Take } from "./takes.ts";

/** A favourite and a note on the chosen take. Kept on this computer; the pack never changes. */
export function MarkTake({ marks, take }: { marks: TakeMarks; take: Take }) {
  const mark = marks.of(take.id);
  const [typed, setTyped] = useState<string | null>(null);
  const [state, setState] = useState<"" | "saving" | "kept">("");
  const note = typed ?? mark.note ?? "";
  const waiting = typed !== null && typed !== (mark.note ?? "");
  const save = useRef<() => Promise<void>>(async () => {});
  save.current = async () => {
    if (!waiting) return;
    setState("saving");
    setState((await marks.set(take.id, { note: typed })) ? "kept" : "");
  };
  // Kept shortly after the last key, and at once when the take or the view changes.
  useEffect(() => {
    if (typed === null) return;
    const timer = setTimeout(() => void save.current(), 600);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => () => void save.current(), []);
  return (
    <section className="easel-mark" aria-label={`Your view of ${take.name}`}>
      <header>
        <h2>{take.name}</h2>
        <button
          type="button"
          aria-pressed={mark.favourite === true}
          disabled={!marks.ready}
          onClick={() => void marks.set(take.id, { favourite: !mark.favourite })}
        >
          {mark.favourite ? "★ Favourite" : "☆ Favourite"}
        </button>
      </header>
      <textarea
        aria-label={`Note on ${take.name}`}
        placeholder="What works, and what doesn’t"
        rows={5}
        maxLength={4000}
        value={note}
        disabled={!marks.ready}
        data-dirty={waiting && marks.error !== ""}
        onChange={(event) => {
          setTyped(event.target.value);
          setState("");
        }}
        onBlur={() => void save.current()}
      />
      <p role="status">
        {state === "saving"
          ? "Saving…"
          : state === "kept" && !waiting
            ? "Saved on this computer"
            : ""}
      </p>
      {marks.error && (
        <p role="alert">
          Your notes could not be kept. <span className="code">{marks.error}</span>
        </p>
      )}
    </section>
  );
}
