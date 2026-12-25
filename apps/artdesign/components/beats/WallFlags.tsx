"use client";

// The game's flags over the list of beats (#1345): how many are open, only those beats, and the flags
// that are on no beat here.
import { flagFacts, flagWords } from "../../lib/flags.ts";
import type { FlagsHere } from "../useFlags.ts";

export function FlagBar(props: {
  here: FlagsHere;
  only: boolean;
  setOnly: (only: boolean) => void;
}) {
  const { all, problem } = props.here;
  const open = all?.flags.filter(({ done }) => !done) ?? [];
  const onBeats = open.some(({ places }) => places.length > 0);
  return (
    <section className="flag-bar" aria-label="Flags from play">
      {problem ? (
        <p role="alert">
          {problem.message} ({problem.code}){" "}
          <button type="button" onClick={props.here.again}>
            Try again
          </button>
        </p>
      ) : !all ? (
        <p>Looking for flags from play…</p>
      ) : all.found === "nowhere" ? (
        <p>
          No game data on this Mac, so no flags from play. Looked in <code>{all.folder}</code>
        </p>
      ) : all.flags.length === 0 ? (
        <p>
          No flags yet. Press Flag while you play, and it shows here. Looked in{" "}
          <code>{all.folder}</code>
        </p>
      ) : (
        <p>
          {open.length === 0
            ? "No open flags from play."
            : `${open.length} open ${open.length === 1 ? "flag" : "flags"} from play.`}{" "}
          {(onBeats || props.only) && (
            <button
              type="button"
              aria-pressed={props.only}
              onClick={() => props.setOnly(!props.only)}
            >
              Only flagged beats
            </button>
          )}
        </p>
      )}
      {all && all.broken > 0 && (
        <p>
          {all.broken === 1 ? "One line" : `${all.broken} lines`} of the game's file could not be
          read as a flag. The rest are here.
        </p>
      )}
    </section>
  );
}

/** Flags on no beat of this pack, with why. */
export function LooseFlags(props: {
  here: FlagsHere;
  /** The ones that are done, too. */
  done: boolean;
  setDone: (done: boolean) => void;
}) {
  const loose = props.here.all?.flags.filter(({ places }) => places.length === 0) ?? [];
  if (loose.length === 0) return null;
  const closed = loose.filter(({ done }) => done).length;
  const shown = props.done ? loose : loose.filter(({ done }) => !done);
  return (
    <section aria-label="Flags on no beat here" className="beat-left">
      <h2>Flags on no beat here</h2>
      <ul>
        {shown.map((flag) => (
          <li key={flag.id}>
            <span>
              {flagWords(flag)}
              <small>{flag.why}</small>
              <small>{flagFacts(flag)}</small>
            </span>
            <button
              type="button"
              disabled={props.here.busy}
              onClick={() => props.here.mark(flag.id, !flag.done)}
            >
              {flag.done ? "Open again" : "Done"}
            </button>
          </li>
        ))}
      </ul>
      {closed > 0 && (
        <p className="beat-more">
          <button
            type="button"
            aria-pressed={props.done}
            onClick={() => props.setDone(!props.done)}
          >
            {props.done ? "Hide the ones that are done" : `Show ${closed} done`}
          </button>
        </p>
      )}
    </section>
  );
}
