"use client";

// The Tower in the header (#1339): its state in words, and a small panel to connect it. Nothing
// physical happens without a press here.
import { useEffect, useState } from "react";
import {
  DELAY_MAX_MS,
  DELAY_STEP_MS,
  type TowerSettings,
  type TowerStep,
  towerWords,
  VOLUMES,
} from "../../lib/tower-view.ts";
import { asNotice } from "../api.ts";
import { usePop } from "../usePop.ts";
import { askTower, useTower } from "./useTower.ts";

const DOTS: Record<TowerStep, string> = {
  off: "",
  connecting: "draft",
  calibrating: "draft",
  uncalibrated: "draft",
  disconnecting: "draft",
  ready: "ok",
};

export function TowerButton() {
  const { view, lost } = useTower();
  const { open, setOpen, root, button } = usePop();
  const [now, setNow] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const step = view?.step;
  const waiting = !lost && (step === "connecting" || step === "calibrating");

  useEffect(() => {
    if (!waiting) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  const ask = async (body: Parameters<typeof askTower>[0]) => {
    setAsking(true);
    setRefused(null);
    try {
      await askTower(body);
    } catch (error) {
      const { code, message } = asNotice(error);
      console.error(`[${code}] Tower: ${message}`);
      setRefused(`${message} (${code})`);
    } finally {
      setAsking(false);
    }
  };

  const words = lost ? "Cannot be checked" : view ? towerWords(view, now) : "Checking";
  const problem = view?.problem;
  const dot = lost || (step === "off" && problem) ? "off" : step ? DOTS[step] : "";
  return (
    <div className="head-tower" ref={root}>
      <button
        ref={button}
        type="button"
        className="head-button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <i className={`head-dot ${dot}`} />
        <span>
          Tower
          {/* The seconds are for the eye. Read aloud, each one would be news. */}
          <small aria-live={waiting ? "off" : "polite"}>{words}</small>
        </span>
      </button>
      {open && (
        <div className="head-pop" role="dialog" aria-label="Tower">
          <h2>Tower</h2>
          {lost && <p role="alert">ArtDesign's server does not answer. (GF_NETWORK)</p>}
          {refused && <p role="alert">{refused}</p>}
          {!lost && problem && (
            <p role="alert">
              {problem.message} {problem.fix} ({problem.code})
            </p>
          )}
          {view && !lost && (
            <>
              <p>
                {step === "off" &&
                  "Switch the Tower on and keep it near this Mac. Connecting also calibrates it, so its drums turn."}
                {step === "connecting" && "Looking for the Tower."}
                {step === "calibrating" &&
                  "The drums are turning to find their place. This takes about 20 seconds."}
                {step === "uncalibrated" && "The Tower is connected, but its drums were not set."}
                {step === "disconnecting" && "Letting go of the Tower."}
                {step === "ready" &&
                  (view.practice
                    ? "This is the practice Tower. Nothing real lights up or sounds."
                    : "The Tower is connected.")}
              </p>
              <div className="head-actions">
                {step === "off" ? (
                  <button
                    type="button"
                    disabled={asking}
                    onClick={() => void ask({ action: "connect" })}
                  >
                    {problem?.code === "unexpected-disconnect" ? "Reconnect" : "Connect"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={asking || step === "disconnecting"}
                    onClick={() => void ask({ action: "disconnect" })}
                  >
                    {step === "connecting" ? "Stop connecting" : "Disconnect"}
                  </button>
                )}
                {step === "uncalibrated" && (
                  <button
                    type="button"
                    disabled={asking}
                    onClick={() => void ask({ action: "calibrate" })}
                  >
                    Calibrate again
                  </button>
                )}
              </div>
              <Settings
                settings={view.settings}
                keep={(change) => void ask({ action: "set", ...change })}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Settings(props: {
  settings: TowerSettings;
  keep: (change: Partial<TowerSettings>) => void;
}) {
  const { settings, keep } = props;
  /** The delay under the pointer, kept once it is let go. */
  const [drag, setDrag] = useState<number | null>(null);
  const done = () => {
    if (drag !== null && drag !== settings.delayMs) keep({ delayMs: drag });
    setDrag(null);
  };
  const delay = drag ?? settings.delayMs;
  return (
    <div className="head-settings">
      <label>
        <span>TV delay</span>
        <input
          type="range"
          min={0}
          max={DELAY_MAX_MS}
          step={DELAY_STEP_MS}
          value={delay}
          aria-valuetext={`${delay} milliseconds`}
          onChange={(event) => setDrag(Number(event.target.value))}
          onPointerUp={done}
          onKeyUp={done}
          onBlur={done}
        />
        <output>{delay} ms</output>
      </label>
      <p>The Tower waits this long, for a TV that shows its picture late.</p>
      <label>
        <span>Tower volume</span>
        <select
          value={settings.volume}
          onChange={(event) => keep({ volume: Number(event.target.value) })}
        >
          {VOLUMES.map((name, level) => (
            <option key={name} value={level}>
              {name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
