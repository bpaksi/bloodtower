"use client";

// What else is known about a piece's "What to make" (#1247): the words T3 suggests while it is paired
// with the piece, and every earlier version. Neither is saved by looking.
import { useState } from "react";
import type { HistoryEntry } from "../../../lib/authoring.ts";
import type { WriteResult } from "../../../lib/compile-report.ts";
import type { reviewBrief } from "../../../lib/server/brief.ts";
import { asNotice, call } from "../../api.ts";
import type { StudioContext } from "../../studio-context.ts";
import { Suggestion } from "./Suggestion.tsx";

type Proposal = NonNullable<Awaited<ReturnType<typeof reviewBrief>>>;

export function PromptWords(props: {
  ctx: Pick<StudioContext, "packId" | "busy" | "afterWrite">;
  row: string;
  editable: boolean;
  /** What the pack has. */
  saved: string;
  /** Words are typed that are not saved. */
  typed: boolean;
  history: readonly HistoryEntry[];
  /** The T3 conversation, when it is paired with this piece. */
  session: string | undefined;
  /** Put words in the box, unsaved. */
  write: (text: string) => void;
}) {
  const { ctx, row, editable, session } = props;
  const [item, setItem] = useState<Proposal | null>(null);
  const [said, setSaid] = useState("");
  const [working, setWorking] = useState(false);
  const busy = ctx.busy || working;
  /** T3's words are taken through their own journalled save. */
  const ask = async (action: "review" | "accept" | "discard", text?: string) => {
    if (!session || working) return;
    if (action === "accept" && props.typed) {
      setSaid("Save or undo your own words first.");
      return;
    }
    setWorking(true);
    setSaid("");
    try {
      const { proposal, result } = await call<{
        proposal: Proposal | null;
        result: WriteResult | null;
      }>("/api/workbench", "POST", {
        pack: ctx.packId,
        row,
        key: session,
        action,
        id: item?.id,
        revision: item?.revision,
        text,
      });
      setItem(proposal);
      if (!proposal)
        setSaid(
          action === "review"
            ? "Nothing yet. Look again after T3 sends one."
            : action === "discard"
              ? "Suggestion discarded."
              : "Saved.",
        );
      if (result) ctx.afterWrite(result, row);
    } catch (failure) {
      const notice = asNotice(failure);
      console.error(`[${notice.code}] T3 suggestion: ${notice.message}`);
      setSaid(`${notice.message} (${notice.code})`);
    } finally {
      setWorking(false);
    }
  };
  const earlier = [...props.history].reverse().filter(({ prompt }) => prompt !== props.saved);
  return (
    <>
      {session && editable && !item && (
        <p className="desk-field">
          <button
            type="button"
            className="pill-button"
            disabled={busy}
            onClick={() => void ask("review")}
          >
            {working ? "Looking…" : "See T3’s suggestion"}
          </button>
        </p>
      )}
      {item && (
        <Suggestion
          key={`${item.id}:${item.revision}`}
          from="T3"
          saved={item.saved ?? ""}
          text={item.text}
          busy={busy}
          note={
            item.interrupted
              ? "These words were saved. Use them once more to finish their history."
              : item.conflict
                ? "The words changed after T3 wrote this. The changes shown are against what is saved now."
                : undefined
          }
          takeLabel={item.interrupted ? "Finish saving" : "Use these words"}
          onTake={(text) => void ask("accept", item.interrupted ? item.text : text)}
          onDiscard={() => void ask("discard")}
          onClose={() => setItem(null)}
        />
      )}
      {said && <p role="status">{said}</p>}
      {earlier.length > 0 && (
        <details className="earlier">
          <summary>Earlier versions ({earlier.length})</summary>
          <ol>
            {earlier.map((entry) => (
              <li key={`${entry.at}:${entry.prompt}`}>
                <time className="meta" dateTime={entry.at}>
                  {new Date(entry.at).toLocaleString()}
                </time>
                <p className="said">{entry.prompt || "(empty)"}</p>
                {editable && (
                  <button
                    type="button"
                    className="pill-button"
                    onClick={() => props.write(entry.prompt)}
                  >
                    Bring this back
                  </button>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}
