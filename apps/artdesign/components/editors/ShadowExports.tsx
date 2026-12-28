"use client";

// The three backdrops as they would ship (#1138): export them, compare them side by side and in one
// frame, and look at each on the TV. Nothing here puts art in the pack.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ExportState } from "../../lib/server/shadow-export.ts";
import { VIEW_NAMES, VIEWS, type View } from "../../lib/shadow.ts";
import { ArrivalPreview } from "../ArrivalPreview.tsx";
import { asNotice, call, type Notice } from "../api.ts";
import type { EditorContext } from "./parts.tsx";

/** The one painting Bloodtower's TV preview can show. */
const ARRIVAL = "assets:bd.egans-end";

export function ShadowExports({
  ctx,
  saved,
  waiting,
  onStale,
}: {
  ctx: EditorContext;
  /** What is saved now. A change asks again whether the last export still shows it. */
  saved: string;
  /** Why nothing can be exported yet, or null. */
  waiting: string | null;
  /** The painting is not the one on screen: the editor looks again. */
  onStale: () => void;
}) {
  const [set, setSet] = useState<ExportState | null>(null);
  // Apart, so that looking again never takes away why an export failed.
  const [failed, setFailed] = useState<Notice | null>(null);
  const [unread, setUnread] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>("watching");
  const [onTv, setOnTv] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { packId, row } = ctx;

  const ask = useCallback(
    async (make: boolean) => {
      setBusy(true);
      const report = make ? setFailed : setUnread;
      if (make) setFailed(null);
      try {
        const answer = await call<{ set: ExportState | null }>("/api/shadows/export", "POST", {
          pack: packId,
          row: row.key,
          make,
        });
        setSet(answer.set);
        setUnread(null);
      } catch (error) {
        const notice = asNotice(error);
        console.error(`[${notice.code}] shadow export: ${notice.message}`);
        report(notice);
        if (notice.code === "GF_SHADOW_STALE") onStale();
      } finally {
        setBusy(false);
      }
    },
    [packId, row.key, onStale],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `saved` asks again after a save.
  useEffect(() => {
    void ask(false);
  }, [ask, saved]);
  useEffect(() => {
    if (onTv) dialog.current?.showModal();
  }, [onTv]);

  const url = (which: View) =>
    `/api/shadows/export?${new URLSearchParams({
      pack: packId,
      row: row.key,
      view: which,
      // A new export is a new address, so the last one is never shown in its place.
      v: set?.views[which].sha256 ?? "",
    })}`;
  const at = VIEWS.indexOf(view);
  const gone = () => {
    const notice = {
      code: "GF_MEDIA_READ",
      message: "An exported picture cannot be read. Export again.",
    };
    console.error(`[${notice.code}] shadow export: ${notice.message}`);
    setUnread(notice);
  };

  return (
    <section className="shadow-exports" aria-label="Exported backdrops">
      <div className="transport">
        <button type="button" disabled={busy || waiting !== null} onClick={() => void ask(true)}>
          Export all three
        </button>
        {waiting && <span className="muted">{waiting}</span>}
        {busy && <span role="status">Working…</span>}
      </div>
      {[failed, unread].map(
        (problem) =>
          problem && (
            <p key={problem.code + problem.message} role="alert">
              {problem.message} <span className="code">{problem.code}</span>
            </p>
          ),
      )}
      {set && (
        <>
          {!set.current && (
            <p role="alert">
              The painting or a shadow changed after this export. Export again before you compare.
            </p>
          )}
          <ul className="shadow-views" aria-label="The three side by side">
            {VIEWS.map((name) => (
              <li key={name}>
                <button type="button" aria-pressed={name === view} onClick={() => setView(name)}>
                  {/* biome-ignore lint/performance/noImgElement: a local export, served raw. */}
                  <img src={url(name)} alt="" onError={gone} />
                  {VIEW_NAMES[name]}
                </button>
              </li>
            ))}
          </ul>
          {/* biome-ignore lint/performance/noImgElement: a local export, served raw. */}
          <img
            className="shadow-large"
            src={url(view)}
            alt={`Exported ${VIEW_NAMES[view]}`}
            onError={gone}
          />
          <div className="transport">
            <button
              type="button"
              disabled={at === 0}
              onClick={() => setView(VIEWS[at - 1] ?? view)}
            >
              Calmer
            </button>
            <button
              type="button"
              disabled={at === VIEWS.length - 1}
              onClick={() => setView(VIEWS[at + 1] ?? view)}
            >
              Darker
            </button>
            <a href={url(view)} download={`${row.id}-${view}.png`}>
              Download {VIEW_NAMES[view]}
            </a>
            {row.key === ARRIVAL && (
              <button type="button" disabled={!set.current} onClick={() => setOnTv(true)}>
                Preview {VIEW_NAMES[view]} on the TV
              </button>
            )}
          </div>
          <p className="muted">
            {set.views.watching.width} × {set.views.watching.height}. Kept on this computer, not in
            the pack.
          </p>
        </>
      )}
      {onTv && set && (
        <dialog
          ref={dialog}
          className="arrival-dialog"
          aria-label="The TV on the first arrival"
          onClose={() => setOnTv(false)}
        >
          <ArrivalPreview pack={packId} row={row.key} url={url(view)} />
          <form method="dialog">
            <button type="submit" className="pill-button">
              Close
            </button>
          </form>
        </dialog>
      )}
    </section>
  );
}
