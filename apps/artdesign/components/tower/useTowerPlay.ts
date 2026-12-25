"use client";

// A beat's Tower clips, sent as the player's own clock reaches them (#1339). The TV delay is in the
// plan's times already. The server says whether a clip may still go out, and puts the lights back.
import { type BeatLookup, type Timeline, type TowerStep, towerPlan } from "@dark-tower/pack-core";
import { useCallback, useEffect, useRef } from "react";
import { PAGE } from "../../lib/recovery.ts";
import { ALIVE_MS, towerCursor } from "../../lib/tower-play.ts";
import type { TowerView } from "../../lib/tower-view.ts";
import { asNotice, type Notice } from "../api.ts";
import { askTower, holdTower, useTower } from "./useTower.ts";

/** The runs of this page, over every beat it plays. */
let runs = 0;
export const nextRun = (): number => ++runs;
/** A run is begun before its clips are sent. A rest waits for nothing. */
let inOrder: Promise<unknown> = Promise.resolve();

/**
 * A first report further than this from where the beat can be by now is an old one, from before the
 * jump. On a slow computer the first true one comes late, and is that much further on.
 */
const NEAR_MS = 500;

type Run = {
  readonly run: number;
  readonly from: number;
  /** When Play was pressed. */
  readonly since: number;
  /** The TV delay that is in its steps. */
  readonly delayMs: number;
  readonly letGo: () => void;
  readonly cursor: ReturnType<typeof towerCursor<TowerStep>>;
  /** The player has said where it is, so its clock runs. */
  moving: boolean;
  /** The server's stream has named this run, so its silence about it means it is over. */
  seen: boolean;
  timers: ReturnType<typeof setTimeout>[];
  alive: ReturnType<typeof setInterval>;
};

/** One run of this page: what it asks goes out in order, and it ends once. */
export function useRuns(onNotice: (notice: Notice) => void) {
  const { view, lost } = useTower();
  const tell = useRef(onNotice);
  tell.current = onNotice;
  const failed = useRef(0);
  const ask = useCallback((run: number, body: Parameters<typeof askTower>[0], now = false) => {
    const send = () =>
      askTower({ window: PAGE, run, ...body }).catch((error: unknown) => {
        const notice = asNotice(error);
        console.error(`[${notice.code}] Tower: ${notice.message}`);
        // Once for each Play: the next clip would only say the same.
        if (failed.current !== run) tell.current(notice);
        failed.current = run;
      });
    if (now) void send();
    else inOrder = inOrder.then(send);
  }, []);
  return { view: lost ? null : view, ask, next: nextRun };
}

const isMine = (view: TowerView, run: number) =>
  view.playing?.window === PAGE && view.playing.run === run;

export type TowerPlay = {
  /** Play was pressed at this moment of the beat. */
  begin: (fromMs: number) => void;
  /** The player reports its time. */
  time: (ms: number) => void;
  /** The beat came to its end. The Tower still has the TV delay to go. */
  end: (ms: number) => void;
  /** Pause, a jump or Stop: the lights go back now. */
  rest: () => void;
};

export function useTowerPlay(options: {
  timeline: Timeline;
  lookup: BeatLookup;
  onNotice: (notice: Notice) => void;
}): TowerPlay {
  const { view, ask, next } = useRuns(options.onNotice);
  const latest = useRef({ ...options, view, next });
  latest.current = { ...options, view, next };
  const run = useRef<Run | null>(null);

  const drop = useCallback(() => {
    const own = run.current;
    if (!own) return undefined;
    run.current = null;
    own.letGo();
    clearInterval(own.alive);
    for (const timer of own.timers) clearTimeout(timer);
    return own;
  }, []);
  const rest = useCallback(() => {
    const own = drop();
    if (own) ask(own.run, { action: "rest" }, true);
  }, [ask, drop]);

  const send = useCallback(
    (own: Run, step: TowerStep, dueAt: number) =>
      ask(
        own.run,
        step.do === "restore"
          ? { action: "restore" }
          : { action: "send", clip: step.clip, command: step.command, dueAt },
      ),
    [ask],
  );
  const look = useCallback(
    (own: Run, ms: number) => {
      const now = Date.now();
      for (const timer of own.timers.splice(0)) clearTimeout(timer);
      const found = own.cursor.look(ms);
      for (const { step, inMs } of found.now) send(own, step, now + inMs);
      for (const step of found.missed) ask(own.run, { action: "missed", clip: step.clip });
      for (const { step, inMs } of found.soon)
        own.timers.push(
          setTimeout(() => {
            own.cursor.sent(step);
            send(own, step, now + inMs);
          }, inMs),
        );
    },
    [ask, send],
  );

  const begin = useCallback(
    (from: number) => {
      const { view, timeline, lookup, next } = latest.current;
      rest();
      // Without a Tower the beat plays on the TV alone. One that connects waits for the next Play.
      if (view?.step !== "ready") return;
      const { steps } = towerPlan(timeline, lookup, view.settings);
      if (steps.length === 0) return;
      const id = next();
      run.current = {
        run: id,
        from,
        since: Date.now(),
        delayMs: view.settings.delayMs,
        letGo: holdTower(),
        cursor: towerCursor(steps, from),
        moving: false,
        seen: false,
        timers: [],
        alive: setInterval(() => ask(id, { action: "alive" }, true), ALIVE_MS),
      };
      ask(id, { action: "play" });
    },
    [ask, rest],
  );
  const time = useCallback(
    (ms: number) => {
      const own = run.current;
      if (!own) return;
      const on = ms - own.from;
      if (!own.moving && (on < -NEAR_MS || on > Date.now() - own.since + NEAR_MS)) return;
      own.moving = true;
      look(own, ms);
    },
    [look],
  );
  const end = useCallback(
    (ms: number) => {
      const own = run.current;
      if (!own) return;
      const since = Date.now();
      const on = () => {
        if (run.current !== own) return;
        const over = Date.now() - since;
        look(own, ms + over);
        // A beat made shorter while it played ends here too, whatever its old steps still hold.
        if (own.cursor.done() || over >= own.delayMs) {
          // The last clip is on its way, and it may have to wait for the Tower. This goes behind it.
          drop();
          ask(own.run, { action: "finish" });
        } else own.timers.push(setTimeout(on, 50));
      };
      on();
    },
    [ask, drop, look],
  );

  // Another window plays, the Tower is gone, or the server heard nothing: this run is over there.
  useEffect(() => {
    const own = run.current;
    if (!own || !view) return;
    if (isMine(view, own.run)) own.seen = true;
    else if (own.seen) drop();
  }, [view, drop]);

  useEffect(() => {
    // A page that is put away can still say this much.
    window.addEventListener("pagehide", rest);
    return () => {
      window.removeEventListener("pagehide", rest);
      rest();
    };
  }, [rest]);

  return { begin, time, end, rest };
}

/** What this window should say about the Tower and its beat, if anything. */
export function towerNote(view: TowerView | null): string | undefined {
  if (!view) return undefined;
  if (view.step !== "ready") return "Skipped: no Tower connected";
  if (view.playing?.kind === "beat" && view.playing.window !== PAGE)
    return "Playing in another window";
  return undefined;
}

/** Shows what went wrong in the full-screen window, from now on. That window covers a TV. */
export function useStageTrouble(view: TowerView | null, onNotice: (notice: Notice) => void) {
  const from = useRef(Date.now());
  const stage = view?.stage;
  const tell = useRef(onNotice);
  tell.current = onNotice;
  useEffect(() => {
    if (!stage || stage.window === PAGE || stage.at <= from.current) return;
    from.current = stage.at;
    tell.current({ code: stage.code, message: `Full-screen Play: ${stage.message}` });
  }, [stage]);
}
