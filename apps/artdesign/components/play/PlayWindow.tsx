"use client";

// One beat, alone and as large as the window (#1339). It is its own clock, begins only on a press,
// plays once and holds. Nothing lies over the beat while it plays: what goes wrong is told to the
// desk, and shown here once the beat stands still.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Anchor } from "../../lib/authoring.ts";
import { keptOf } from "../../lib/beat-copy.ts";
import { assetsOf, type BeatVariant } from "../../lib/beats.ts";
import { copyAt, PAGE } from "../../lib/recovery.ts";
import type { Row } from "../../lib/rows.ts";
import { lookupIn, stageLibraryOf } from "../../lib/stage.ts";
import { asNotice, type Notice } from "../api.ts";
import { BeatPlayer } from "../desk/BeatPlayer.tsx";
import { useBeat } from "../desk/useBeat.ts";
import { askTower } from "../tower/useTower.ts";
import { useTowerPlay } from "../tower/useTowerPlay.ts";

/** The pointer hides after this long. */
const QUIET_MS = 2_000;

export function PlayWindow(props: {
  packId: string;
  title: string;
  variant: BeatVariant | null;
  refs: readonly string[];
  rows: readonly Row[];
  anchors: Readonly<Record<string, Anchor>>;
  /** The name of the desk's unsaved copy, when it has one. */
  copy: string | null;
}) {
  const { packId, rows, copy } = props;
  const assets = useMemo(() => assetsOf(rows), [rows]);
  const open = useBeat({
    packId,
    variant: props.variant ?? undefined,
    pool: undefined,
    refs: props.refs,
    rows,
    assets,
    wrote: null,
  });
  /** Undefined until the copy was looked for: the saved beat must not play in its place unsaid. */
  const [found, setFound] = useState<boolean | undefined>(copy === null ? true : undefined);
  const restore = useRef(open.restore);
  restore.current = open.restore;
  useEffect(() => {
    if (copy === null) return;
    const kept = keptOf(copyAt(copy)?.["beat/timeline"]?.mine);
    if (kept) restore.current(kept);
    setFound(kept !== undefined);
  }, [copy]);

  const { timeline } = open;
  const library = useMemo(
    () => stageLibraryOf(rows, packId, { assets: open.pieces }),
    [rows, packId, open.pieces],
  );
  const lookup = useMemo(() => lookupIn(library), [library]);
  const [state, setState] = useState<"new" | "playing" | "paused" | "over">("new");
  const [at, setAt] = useState(0);
  const [jump, setJump] = useState(0);
  /** Each once. The player tells a problem once too, so they stay for the next Play. */
  const [problems, setProblems] = useState<Notice[]>([]);
  const report = (notice: Notice) => {
    setProblems((now) =>
      now.some(({ message }) => message === notice.message) ? now : [...now, notice],
    );
    askTower({
      action: "stage",
      window: PAGE,
      code: notice.code,
      message: notice.message.slice(0, 500),
    }).catch((error: unknown) => {
      // This window shows it all the same.
      const { code, message } = asNotice(error);
      console.error(`[${code}] tell the desk: ${message}`);
    });
  };
  const tower = useTowerPlay({ timeline, lookup, onNotice: report });
  const ready = found !== undefined && open.reading.unmeasured.length === 0;

  const toggle = () => {
    if (!ready) return;
    if (state === "playing") {
      setState("paused");
      tower.rest();
      return;
    }
    const from = state === "paused" ? at : 0;
    // Also after a pause: the player can be further than the time it last told, on a slow computer.
    setAt(from);
    setJump((count) => count + 1);
    setState("playing");
    tower.begin(from);
  };
  const wide = () => {
    const done = document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen();
    done.catch((error: unknown) =>
      report({ code: "GF_STAGE", message: `Full screen was refused: ${String(error)}` }),
    );
  };

  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    if (event.key === " ") {
      event.preventDefault();
      toggle();
    } else if (event.key.toLowerCase() === "f") wide();
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);

  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const move = () => {
      setQuiet(false);
      clearTimeout(timer);
      timer = setTimeout(() => setQuiet(true), QUIET_MS);
    };
    move();
    document.addEventListener("pointermove", move);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointermove", move);
    };
  }, []);

  const card = state === "new" || (state !== "playing" && problems.length > 0);
  return (
    <main className="play-window" data-quiet={quiet && !card} data-state={state}>
      <section className="play-screen" aria-label="The beat">
        <BeatPlayer
          timeline={timeline}
          library={library}
          anchors={props.anchors}
          at={at}
          jump={jump}
          // It holds its last picture, and a fire in it goes on burning.
          playing={state === "playing" || state === "over"}
          missing={() => true}
          onTime={(ms) => {
            setAt(ms);
            tower.time(ms);
          }}
          onEnd={() => {
            setState("over");
            tower.end(timeline.durationMs);
          }}
          onError={report}
        />
      </section>
      {card && (
        <div className="play-card">
          <h1>{props.title}</h1>
          {found === false && (
            <p role="alert">
              The desk's unsaved copy is gone, so this is the beat as it was last saved. Open it
              from the desk again for the newest one.
            </p>
          )}
          {problems.map(({ code, message }) => (
            <p key={message} role="alert">
              {message} ({code})
            </p>
          ))}
          <p>Put this window on the TV. Space plays and pauses, F fills the screen.</p>
          <div className="play-actions">
            <button type="button" className="strong" disabled={!ready} onClick={toggle}>
              {ready ? "Play" : "Reading its recordings…"}
            </button>
            <button type="button" onClick={wide}>
              Fill the screen
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
