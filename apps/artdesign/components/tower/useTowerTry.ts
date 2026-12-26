"use client";

import type { TowerCommand } from "@dark-tower/pack-core";
// One light or sound on the Tower at a press (#1340), without playing the beat. A light stays until it is
// put back, the beat plays, or its panel goes. Nothing is asked of a Tower that is not there.
import { useCallback, useEffect, useRef, useState } from "react";
import { PAGE } from "../../lib/recovery.ts";
import { ALIVE_MS } from "../../lib/tower-play.ts";
import type { TowerView } from "../../lib/tower-view.ts";
import { asNotice, call, type Notice } from "../api.ts";
import { askTower, holdTower, useTower } from "./useTower.ts";
import { nextRun } from "./useTowerPlay.ts";

type Run = {
  readonly run: number;
  readonly letGo: () => void;
  readonly alive: ReturnType<typeof setInterval>;
  /** The server's stream has named this run, so its silence about it means it is over. */
  seen: boolean;
  /** The Tower took something in it. */
  used: boolean;
};

/** Why a press would do nothing now, in words for beside the button. */
export function whyNoTry(view: TowerView | null, lost: boolean, playing: boolean) {
  if (lost || !view) return "ArtDesign's server does not answer, so the Tower cannot be reached.";
  if (view.step !== "ready") return "No Tower is connected.";
  if (playing || view.playing?.kind === "beat") return "A beat is playing.";
  return undefined;
}

export type TowerTry = ReturnType<typeof useTowerTry>;

/** `playing`: this window plays its beat, on the Tower or only on the TV. */
export function useTowerTry(playing: boolean) {
  const { view, lost } = useTower();
  const why = whyNoTry(view, lost, playing);
  const run = useRef<Run | null>(null);
  const [lit, setLit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Notice | null>(null);

  const say = useCallback((error: unknown) => {
    const notice = asNotice(error);
    console.error(`[${notice.code}] Tower: ${notice.message}`);
    setProblem(notice);
  }, []);
  /** Forgets the run here. The server has ended it, or is told to. */
  const drop = useCallback(() => {
    const own = run.current;
    run.current = null;
    setLit(false);
    if (!own) return undefined;
    clearInterval(own.alive);
    own.letGo();
    return own;
  }, []);
  const rest = useCallback(() => {
    const own = drop();
    if (own) askTower({ action: "rest", window: PAGE, run: own.run }).catch(say);
  }, [drop, say]);

  const begin = (): Run => {
    const id = nextRun();
    const own: Run = {
      run: id,
      letGo: holdTower(),
      alive: setInterval(() => {
        askTower({ action: "alive", window: PAGE, run: id }).catch(say);
      }, ALIVE_MS),
      seen: false,
      used: false,
    };
    run.current = own;
    return own;
  };
  const ask = async (own: Run, clip: string, command: TowerCommand) => {
    const { outcome } = await call<TowerView & { outcome: "sent" | "ended" }>(
      "/api/tower",
      "POST",
      { action: "try", window: PAGE, run: own.run, clip, command },
    );
    if (outcome === "sent") own.used = true;
    return outcome;
  };
  const send = async (clip: string, command: TowerCommand) => {
    if (why !== undefined || busy) return;
    setBusy(true);
    setProblem(null);
    let own = run.current ?? begin();
    try {
      let outcome = await ask(own, clip, command);
      if (outcome === "ended" && run.current === own) {
        // Another window had the Tower since, and this one has not heard. The press still counts.
        drop();
        own = begin();
        outcome = await ask(own, clip, command);
      }
      if (run.current !== own) return;
      if (outcome === "ended") drop();
      else if (command.capabilityId !== "sound.play-stateful") setLit(true);
      // A sound ends by itself, so it keeps the Tower for nobody.
      else if (!lit) rest();
    } catch (error) {
      say(error);
      if (run.current === own && !own.used) rest();
    } finally {
      setBusy(false);
    }
  };

  // Another window took the Tower, or it is gone: this run is over there.
  useEffect(() => {
    const own = run.current;
    if (!own || !view || lost) return;
    if (view.playing?.window === PAGE && view.playing.run === own.run) own.seen = true;
    else if (own.seen) drop();
  }, [view, lost, drop]);
  useEffect(() => {
    // A page that is put away can still say this much.
    window.addEventListener("pagehide", rest);
    return () => {
      window.removeEventListener("pagehide", rest);
      rest();
    };
  }, [rest]);

  return { why, lit, busy, problem, send, rest, volume: view?.settings.volume };
}
