"use client";

// The TV delay test (#1339): this window flashes white every 2 seconds, and the Tower lights up with
// it, held back by the delay. Turn the delay until both come at once.
import { useEffect, useRef, useState } from "react";
import { PAGE } from "../../lib/recovery.ts";
import { ALIVE_MS } from "../../lib/tower-play.ts";
import { asNotice, type Notice } from "../api.ts";
import { DelaySlider } from "../tower/TowerButton.tsx";
import { askTower, holdTower } from "../tower/useTower.ts";
import { useRuns } from "../tower/useTowerPlay.ts";

/** Far below the three a second that can harm. */
export const EVERY_MS = 2_000;
const FLASH_MS = 150;
/** Nobody watches for longer, and the Tower should not flash all night. */
export const LONGEST_MS = 120_000;

export function DelayTest() {
  const [problem, setProblem] = useState<Notice | null>(null);
  const { view, ask, next } = useRuns(setProblem);
  const [run, setRun] = useState<number | null>(null);
  const [white, setWhite] = useState(false);
  const delay = useRef(0);
  delay.current = view?.settings.delayMs ?? 0;
  const ready = view?.step === "ready";

  const start = () => {
    setProblem(null);
    const id = next();
    ask(id, { action: "play" });
    setRun(id);
  };
  useEffect(() => {
    if (run === null) return;
    const letGo = holdTower();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (at: number, what: () => void) => {
      const timer = setTimeout(
        () => {
          timers.delete(timer);
          what();
        },
        Math.max(0, at - Date.now()),
      );
      timers.add(timer);
    };
    const begun = Date.now() + 500;
    const flash = (at: number) =>
      later(at, () => {
        if (at - begun >= LONGEST_MS) {
          setRun(null);
          return;
        }
        // Both are counted from the moment it really turns white.
        const now = Date.now();
        setWhite(true);
        later(now + FLASH_MS, () => setWhite(false));
        const dueAt = now + delay.current;
        later(dueAt, () => ask(run, { action: "flash", dueAt }));
        flash(at + EVERY_MS);
      });
    flash(begun);
    const alive = setInterval(() => ask(run, { action: "alive" }, true), ALIVE_MS);
    return () => {
      for (const timer of timers) clearTimeout(timer);
      clearInterval(alive);
      setWhite(false);
      ask(run, { action: "rest" }, true);
      letGo();
    };
  }, [run, ask]);

  // The Tower went, or another window took it.
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (run === null || !view) return;
    if (view.playing?.window === PAGE && view.playing.run === run) seen.current = run;
    else if (seen.current === run) setRun(null);
  }, [view, run]);

  const keep = (delayMs: number) => {
    askTower({ action: "set", delayMs }).catch((error: unknown) => {
      const notice = asNotice(error);
      console.error(`[${notice.code}] TV delay: ${notice.message}`);
      setProblem(notice);
    });
  };
  return (
    <main className="play-window" data-state={run === null ? "new" : "playing"}>
      {white && <div className="delay-flash" />}
      {run === null && (
        <div className="play-card">
          <h1>Test the TV delay</h1>
          <p>
            Put this window on the TV. It turns white every 2 seconds, and the Tower lights up with
            it. Turn the delay until both come at once.
          </p>
          {!ready && <p role="status">Connect the Tower in ArtDesign first.</p>}
          <button type="button" className="strong" disabled={!ready} onClick={start}>
            Start
          </button>
        </div>
      )}
      <div className="delay-bar">
        {view && <DelaySlider delayMs={view.settings.delayMs} keep={keep} />}
        {run !== null && (
          <button type="button" onClick={() => setRun(null)}>
            Stop
          </button>
        )}
      </div>
      {problem && (
        <p role="alert">
          {problem.message} ({problem.code})
        </p>
      )}
    </main>
  );
}
