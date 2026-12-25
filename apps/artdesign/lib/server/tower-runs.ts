// One press of Play, seen from the Tower (#1339). The window that plays keeps the time and sends each
// clip when it is due. This decides whether it may still go out, and puts the lights back when the
// run is over, however it ends. There is no timer for a beat here, so nothing is sent on its own.
import type { TowerCommand, TowerLights } from "@dark-tower/pack-core";
import { TOWER_LEVELS, TOWER_SIDES } from "@dark-tower/pack-core";
import { validateCommand } from "@dark-tower/tower";
import type { BeatLights, TowerLog } from "@dark-tower/tower/runtime";
import { GfError } from "../errors.ts";
import { ALIVE_MS, LATE_MS } from "../tower-play.ts";
import type { TowerPlaying } from "../tower-view.ts";

/** A window that says nothing for this long has stopped, crashed or gone to sleep. */
export const SILENT_MS = 5 * ALIVE_MS;
/** A stream that breaks may come back within this. A page that reloads has another name. */
export const BACK_MS = 2_000;
/** How long the lights of one flash of the delay test stay on. */
export const FLASH_MS = 400;

/** What a window may ask for. Only this file puts the lights out. */
const ALLOWED: readonly string[] = ["lighting.set", "lighting.sequence", "sound.play-stateful"];

const FLASH: TowerLights = {
  doorway: TOWER_LEVELS.flatMap((level) =>
    TOWER_SIDES.map((position) => ({ level, position, style: "on" as const })),
  ),
};

type Run = TowerPlaying & {
  over: boolean;
  silent?: ReturnType<typeof setTimeout>;
};
type Window = {
  /** The highest run it began, and the highest it ended. A run can end before its Play arrives. */
  begun: number;
  ended: number;
  streams: number;
  gone?: ReturnType<typeof setTimeout> | undefined;
};

export function createTowerRuns(options: {
  /** Connected and calibrated. */
  ready: () => boolean;
  /** False once somebody asked the Tower to go. */
  mayPlay: () => boolean;
  lights: () => BeatLights | undefined;
  log: TowerLog;
  /** Another run plays now, or none. */
  changed: () => void;
  now?: (() => number) | undefined;
}) {
  const { ready, mayPlay, lights, log, changed, now = Date.now } = options;
  const windows = new Map<string, Window>();
  let current: Run | null = null;

  const windowOf = (name: string): Window => {
    const found = windows.get(name) ?? { begun: 0, ended: 0, streams: 0 };
    windows.set(name, found);
    return found;
  };

  /** Ends the run for good, before anything is waited for, and puts its lights back. */
  const end = (): Promise<void> => {
    if (current) {
      current.over = true;
      clearTimeout(current.silent);
      const own = windowOf(current.window);
      own.ended = Math.max(own.ended, current.run);
      current = null;
      changed();
    }
    const held = lights();
    if (!held) return Promise.resolve();
    if (!held.busy() && !held.lit()) return held.settled();
    return held.inTurn(async () => {
      if (ready()) await held.putBack(ready);
      else held.forget();
    });
  };

  const listen = (run: Run) => {
    clearTimeout(run.silent);
    run.silent = setTimeout(() => {
      if (run.over) return;
      log.warn("tower-window-silent", "The window that played stopped answering. The Tower rests.");
      void end();
    }, SILENT_MS);
    run.silent.unref?.();
  };
  /** The run a request belongs to, when it is the one that plays. */
  const mine = (window: string, run: number): Run | undefined => {
    if (!current || current.window !== window || current.run !== run) return undefined;
    listen(current);
    return current;
  };

  /** What a clip stands for. Anything but lights and sounds the Tower knows is refused. */
  const commandFrom = (command: unknown, name: string): TowerCommand => {
    const { capabilityId, params } = (command ?? {}) as Partial<TowerCommand>;
    if (typeof capabilityId !== "string" || !ALLOWED.includes(capabilityId))
      throw new GfError("GF_BAD_REQUEST", "A beat cannot ask that of the Tower.");
    if (!validateCommand(capabilityId, params).ok)
      throw new GfError("GF_BAD_REQUEST", `The Tower does not know that command (${name}).`);
    return command as TowerCommand;
  };
  const sendIn = async (own: Run, command: TowerCommand, name: string, dueAt: number) => {
    const held = lights();
    if (own.over || !held) return "ended";
    const end = await held.sendClip(command, () => {
      if (own.over) return "ended";
      if (!ready()) return "not-now";
      return now() > dueAt + LATE_MS ? "late" : undefined;
    });
    if (end === "late") log.warn("tower-late", `The Tower was busy, so ${name} was left out.`);
    else if (end !== "ok" && end !== "failed")
      log.debug("tower-skip", `${name} was not sent (${end}).`);
    return end;
  };
  /** A new run in this window. The one before it is over, and its lights go back first. */
  const start = (window: string, run: number, kind: Run["kind"]): Run | undefined => {
    const own = windowOf(window);
    own.begun = run;
    void end();
    // Stopped before it was heard of, or no Tower to play on. Both are quiet.
    if (run <= own.ended || !ready() || !mayPlay()) return undefined;
    const begun: Run = { window, run, kind, over: false };
    current = begun;
    listen(begun);
    changed();
    return begun;
  };

  return {
    playing: (): TowerPlaying | null =>
      current && { window: current.window, run: current.run, kind: current.kind },

    /** A window listens. Returns how it leaves. */
    arrive: (name: string): (() => void) => {
      const own = windowOf(name);
      own.streams += 1;
      clearTimeout(own.gone);
      own.gone = undefined;
      let here = true;
      return () => {
        if (!here) return;
        here = false;
        own.streams -= 1;
        if (own.streams > 0) return;
        own.gone = setTimeout(() => {
          if (current?.window === name) void end();
          windows.delete(name);
        }, BACK_MS);
        own.gone.unref?.();
      };
    },

    play: (window: string, run: number): void => {
      if (run <= windowOf(window).begun)
        throw new GfError("GF_BAD_REQUEST", "That Play is an old one.");
      start(window, run, "beat");
    },

    /**
     * One light or sound on its own (#1340). It answers when the Tower has taken it, and says "ended"
     * when its run is over: the window left it, or another one took the Tower. The first one of a
     * window begins the run, and the later ones go out inside it, so each is one command.
     */
    tryOut: async (
      window: string,
      run: number,
      name: string,
      command: unknown,
    ): Promise<"sent" | "ended"> => {
      const known = commandFrom(command, name);
      if (!ready() || !mayPlay()) throw new GfError("GF_TOWER", "No Tower is connected.");
      if (current?.kind === "beat") throw new GfError("GF_TOWER", "A beat is playing.");
      const own =
        mine(window, run) ?? (run > windowOf(window).begun ? start(window, run, "try") : undefined);
      const gone = () => new GfError("GF_TOWER", "The Tower is no longer connected.");
      const held = lights();
      if (!ready() || !held) throw gone();
      if (!own) return "ended";
      const from = now();
      let outcome: Awaited<ReturnType<typeof sendIn>> = "failed";
      await held.inTurn(async () => {
        outcome = await sendIn(own, known, name, from);
      });
      // Told apart by a wider type: the lines above set it where the compiler does not look.
      const end = outcome as Awaited<ReturnType<typeof sendIn>>;
      if (end === "ok" || end === "same") return "sent";
      // Its going ends the run as well, and the author has to hear why nothing happened.
      if (!ready() || end === "not-now") throw gone();
      if (end === "ended") return "ended";
      throw new GfError(
        "GF_TOWER",
        end === "late"
          ? "The Tower was busy with something else. Try again."
          : "The Tower did not take it. Try again.",
      );
    },

    /** Takes a clip. Answers at once: the Tower may need longer than the beat has. */
    send: (window: string, run: number, clip: string, command: unknown, dueAt: number): void => {
      const known = commandFrom(command, clip);
      const own = mine(window, run);
      if (!own) return;
      void lights()?.inTurn(async () => {
        await sendIn(own, known, `clip ${clip}`, dueAt);
      });
    },

    /** The lights of the clips so far go back, and the beat goes on. */
    restore: (window: string, run: number): void => {
      const own = mine(window, run);
      const held = lights();
      if (own) void held?.inTurn(() => (own.over ? Promise.resolve() : held.putBack(ready)));
    },

    /** One flash of the delay test. */
    flash: (window: string, run: number, dueAt: number): void => {
      const own = mine(window, run);
      const held = lights();
      if (!own || !held) return;
      const command = { capabilityId: "lighting.set", params: FLASH } as TowerCommand;
      void held.inTurn(async () => {
        await sendIn(own, command, "a flash", dueAt);
        if (own.over) return;
        await new Promise((resolve) => setTimeout(resolve, FLASH_MS));
        if (!own.over) await held.putBack(ready);
      });
    },

    alive: (window: string, run: number): void => {
      mine(window, run);
    },

    /** A window left clips out, because its own clock leapt over them. */
    missed: (window: string, run: number, clip: string): void => {
      if (mine(window, run))
        log.warn("tower-late", `The window fell behind, so clip ${clip} was left out.`);
    },

    /** Pause, a jump or Stop. A word about an older run leaves a newer one alone. */
    rest: (window: string, run: number): void => {
      const own = windowOf(window);
      own.ended = Math.max(own.ended, run);
      if (current?.window === window && current.run <= run) void end();
    },

    /** The beat played to its end: what it asked for already has its turn, and then it rests. */
    finish: (window: string, run: number): void => {
      const own = mine(window, run);
      if (!own) return;
      // The window has said its last word, so its silence means nothing now.
      clearTimeout(own.silent);
      const over = async () => {
        if (current === own) void end();
      };
      void (lights()?.inTurn(over) ?? over());
    },

    /** Whatever plays is over. Settles when the lights are back, or forgotten without a Tower. */
    end,
  };
}
export type TowerRuns = ReturnType<typeof createTowerRuns>;
