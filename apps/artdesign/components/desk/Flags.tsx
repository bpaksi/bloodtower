"use client";

// The flags of one beat (#1345): what was said while playing, where in the beat, and what to do with it.
import { useState } from "react";
import { flagFacts, flagWords, type PlacedFlag } from "../../lib/flags.ts";
import { asNotice } from "../api.ts";
import type { FlagsHere } from "../useFlags.ts";
import { clock } from "./Timeline.tsx";
import { copyText } from "./tools/clipboard.ts";

/** Where a flag stands on this beat's ruler, or undefined when its moment is not known. */
export const flagAt = (flag: PlacedFlag, durationMs: number): number | undefined => {
  const ms = flag.beat?.ms;
  return ms === null || ms === undefined ? undefined : Math.min(ms, durationMs);
};

export function FlagList(props: {
  flags: readonly PlacedFlag[];
  here: FlagsHere;
  beat: string;
  durationMs: number;
  /** The beat has unsaved changes. The prompt is written from the saved one. */
  unsaved: boolean;
  chosen: string | null;
  onChoose: (id: string) => void;
}) {
  const { here, durationMs } = props;
  const [done, setDone] = useState(false);
  const open = props.flags.filter((flag) => !flag.done);
  const closed = props.flags.length - open.length;
  const shown = done ? props.flags : open;
  return (
    <section aria-label="Flags from play" className="flags">
      <h2 className="side-title">Flags from play</h2>
      {here.problem && (
        <p className="desk-note refused" role="alert">
          {here.problem.message} ({here.problem.code})
        </p>
      )}
      {open.length === 0 && <p className="meta">None is open on this beat.</p>}
      <ul>
        {shown.map((flag) => (
          <OneFlag
            key={flag.id}
            flag={flag}
            here={here}
            beat={props.beat}
            durationMs={durationMs}
            chosen={props.chosen === flag.id}
            onChoose={() => props.onChoose(flag.id)}
          />
        ))}
      </ul>
      {closed > 0 && (
        <p className="beat-saves">
          <button
            type="button"
            className="pill-button"
            aria-pressed={done}
            onClick={() => setDone(!done)}
          >
            {done ? "Hide the ones that are done" : `Show ${closed} done`}
          </button>
        </p>
      )}
      {props.unsaved && open.length > 0 && (
        <p className="meta">A prompt is written from the saved beat, without your changes.</p>
      )}
    </section>
  );
}

function OneFlag(props: {
  flag: PlacedFlag;
  here: FlagsHere;
  beat: string;
  durationMs: number;
  chosen: boolean;
  onChoose: () => void;
}) {
  const { flag, here, durationMs } = props;
  const [said, setSaid] = useState("");
  const [prompt, setPrompt] = useState<string | null>(null);
  const at = flagAt(flag, durationMs);
  const late = (flag.beat?.ms ?? 0) > durationMs;
  const copy = async () => {
    setSaid("");
    setPrompt(null);
    const asked = here.prompt(props.beat, flag.id);
    try {
      if (await copyText(asked)) setSaid("Copied. Paste it into T3.");
      else {
        setPrompt(await asked);
        setSaid("This browser would not copy it. Select it below and copy it.");
      }
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] prompt for a flag: ${notice.message}`);
      setSaid(`${notice.message} (${notice.code})`);
    }
  };
  return (
    <li data-chosen={props.chosen || undefined} data-done={flag.done || undefined}>
      <q>{flagWords(flag)}</q>
      <small>{flagFacts(flag)}</small>
      {late && <small>The beat was longer then.</small>}
      {at === undefined && <small>The game did not know how far in it was.</small>}
      <span className="beat-saves">
        {at !== undefined && (
          <button type="button" className="pill-button" onClick={props.onChoose}>
            Go to {clock(at)}
          </button>
        )}
        <button
          type="button"
          className="pill-button"
          disabled={here.busy}
          onClick={() => here.mark(flag.id, !flag.done)}
        >
          {flag.done ? "Open again" : "Done"}
        </button>
        {!flag.done && (
          <button type="button" className="pill-button" onClick={() => void copy()}>
            Copy for T3
          </button>
        )}
      </span>
      {said && <small role="status">{said}</small>}
      {prompt !== null && (
        <textarea
          className="prompt-text"
          aria-label="The prompt"
          readOnly
          rows={10}
          value={prompt}
          onFocus={(event) => event.target.select()}
        />
      )}
    </li>
  );
}
