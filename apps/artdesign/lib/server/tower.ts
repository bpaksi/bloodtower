// ArtDesign's one hold on the Tower (#1339, decision 0004). Nothing here acts on its own: a Connect
// was pressed, and one Connect calibrates once. A lost Tower stays lost until somebody presses again.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BeatLights, TowerLog, TowerSession } from "@dark-tower/tower/runtime";
import { errorText, GfError } from "../errors.ts";
import {
  isDelay,
  isVolume,
  TOWER_SETTINGS,
  type TowerSettings,
  type TowerStep,
  type TowerView,
} from "../tower-view.ts";
import { workRoot } from "./pair.ts";
import { serialize } from "./serialize.ts";
import { createTowerRuns, type TowerRuns } from "./tower-runs.ts";

/** How long letting go may wait for the lights, and closing ArtDesign for the Tower. */
export const CLOSE_MS = 2_000;

/** The Tower, opened: its session, and the lights a beat changes on it. */
export type OpenTower = { session: TowerSession; lights: BeatLights };

export type TowerDesk = {
  view: () => TowerView;
  /** Tells a window everything from now on, the present state first. Returns how to stop. */
  watch: (window: string, tell: (view: TowerView) => void, end?: () => void) => () => void;
  /** What a window that plays asks for. */
  runs: Omit<TowerRuns, "arrive" | "end" | "playing">;
  /** The full-screen window had a problem. It is logged here and told to the desk. */
  stage: (window: string, code: string, message: string) => void;
  /** Answers once the attempt has begun. How it goes is told to every window. */
  connect: () => Promise<void>;
  /** Calibrate again after it failed. */
  calibrate: () => Promise<void>;
  disconnect: () => Promise<void>;
  set: (change: Partial<TowerSettings>) => Promise<void>;
  /** Lets go of the Tower and then ends every watch. */
  close: () => Promise<void>;
};

const settingsFile = (root: string) => join(root, "tower.json");

/** What was kept on this computer. A file that cannot be read counts as the start values, and is logged. */
export async function readTowerSettings(root: string): Promise<TowerSettings> {
  try {
    const kept = JSON.parse(await readFile(settingsFile(root), "utf8")) as Partial<TowerSettings>;
    if (isDelay(kept?.delayMs) && isVolume(kept.volume))
      return { delayMs: kept.delayMs, volume: kept.volume };
    throw new Error("it does not hold a delay and a volume");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.error(
        `[GF_TOWER] The Tower's settings cannot be read, so they start again: ${errorText(error)}`,
      );
    return TOWER_SETTINGS;
  }
}

async function writeTowerSettings(root: string, settings: TowerSettings): Promise<void> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const temp = `${settingsFile(root)}.${randomUUID()}`;
  try {
    await writeFile(temp, JSON.stringify(settings), { flag: "wx", mode: 0o600 });
    await rename(temp, settingsFile(root));
  } finally {
    await rm(temp, { force: true });
  }
}

const stepOf = ({ state, calibration }: ReturnType<TowerSession["status"]>): TowerStep => {
  if (state === "connecting" || state === "scanning") return "connecting";
  if (state === "disconnecting") return "disconnecting";
  if (state !== "connected") return "off";
  if (calibration === "calibrated") return "ready";
  return calibration === "calibrating" ? "calibrating" : "uncalibrated";
};

export function createTowerDesk(options: {
  root: string;
  practice: boolean;
  settings: TowerSettings;
  /** Called at the first Connect and never before, because it may load the Bluetooth library. */
  open: (log: TowerLog) => Promise<OpenTower>;
  now?: () => number;
}): TowerDesk {
  const { root, practice, open, now = Date.now } = options;
  const watchers = new Map<symbol, { tell: (view: TowerView) => void; end?: () => void }>();
  let settings = options.settings;
  let opening: Promise<TowerSession> | undefined;
  let session: TowerSession | undefined;
  let lights: BeatLights | undefined;
  let closed = false;
  /** Goes up with every Disconnect, so a Connect given up does not go on to calibrate. */
  let presses = 0;
  /** Disconnect was pressed, and the lights are on their way back. */
  let leaving = false;
  let view: TowerView = { step: "off", since: now(), settings, practice, playing: null };

  const tell = (next: TowerView) => {
    view = next;
    for (const watcher of watchers.values()) watcher.tell(view);
  };
  /** A new step. What went wrong before it is over, unless it brings its own. */
  const go = (step: TowerStep, problem?: TowerView["problem"]) => {
    const { problem: _, ...rest } = view;
    tell({
      ...rest,
      step,
      since: step === view.step ? view.since : now(),
      ...(problem ? { problem } : {}),
    });
  };
  const problem = (code: string, message: string, fix?: string) => {
    console.error(`[${code}] Tower: ${message}`);
    return { code, message, ...(fix ? { fix } : {}) };
  };
  /** A beat's clips. What goes wrong with one is logged, and shown in the Tower's panel. */
  const log: TowerLog = {
    debug: (code, message) => console.debug(`[${code}] Tower: ${message}`),
    warn: (code, message) => {
      console.warn(`[${code}] Tower: ${message}`);
      tell({ ...view, trouble: { code, message } });
    },
    error: (code, message) => {
      console.error(`[${code}] Tower: ${message}`);
      tell({ ...view, trouble: { code, message } });
    },
  };
  const runs = createTowerRuns({
    // Lights may still go back while the Tower is being let go.
    ready: () => session !== undefined && stepOf(session.status()) === "ready",
    mayPlay: () => !leaving && !closed,
    lights: () => lights,
    log,
    changed: () => {
      const { trouble, ...rest } = view;
      const playing = runs.playing();
      tell({ ...rest, playing, ...(trouble && !playing ? { trouble } : {}) });
    },
    now,
  });
  /** The run's lights go back, but nobody waits longer than this for them. */
  const settle = async () => {
    let late: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      runs.end(),
      new Promise<void>((resolve) => {
        late = setTimeout(() => {
          console.error("[GF_TOWER] The Tower's lights did not go back in time.");
          resolve();
        }, CLOSE_MS);
      }),
    ]);
    clearTimeout(late);
  };
  const refresh = () => {
    if (!session) return;
    const status = session.status();
    const step = stepOf(status);
    // Lost or let go: the run ends, and with no Tower its lights are forgotten.
    if (step !== "ready") void runs.end();
    // Between connected and calibrating there is a moment that nobody needs to hear of.
    if (step === "uncalibrated" && !status.error) return;
    go(
      step,
      status.error && problem(status.error.code, status.error.message, status.error.actionable),
    );
  };

  const getSession = () => {
    opening ??= open(log).then(
      (made) => {
        session = made.session;
        lights = made.lights;
        session.subscribe(refresh);
        return session;
      },
      (error: unknown) => {
        // The next Connect may try again.
        opening = undefined;
        throw error;
      },
    );
    return opening;
  };
  const refuse = (why: string) => new GfError("GF_TOWER", why);

  const attempt = async (press: number) => {
    try {
      const tower = await getSession();
      if (press !== presses || closed) return;
      await tower.connect();
      if (press !== presses || tower.status().state !== "connected") return;
      await tower.calibrate();
    } catch (error) {
      if (press !== presses) return;
      go(
        session ? stepOf(session.status()) : "off",
        problem("connect-failed", `Could not connect: ${errorText(error)}`),
      );
    }
  };

  return {
    view: () => view,
    runs,
    stage: (window, code, message) => {
      console.error(`[${code}] full-screen Play: ${message}`);
      tell({ ...view, stage: { at: now(), window, code, message } });
    },
    watch: (window, listener, end) => {
      if (closed) {
        // A window connects again by itself while ArtDesign closes. Kept open, it would hold Next back.
        listener(view);
        end?.();
        return () => {};
      }
      const id = Symbol();
      const leave = runs.arrive(window);
      watchers.set(id, { tell: listener, ...(end ? { end } : {}) });
      listener(view);
      return () => {
        watchers.delete(id);
        leave();
      };
    },
    connect: async () => {
      if (closed) throw refuse("ArtDesign is closing.");
      if (view.step !== "off") throw refuse("The Tower is already connected or on its way.");
      presses += 1;
      // Told at once, so a second press in any window is refused.
      go("connecting");
      void attempt(presses);
    },
    calibrate: async () => {
      if (!session || view.step !== "uncalibrated")
        throw refuse("Only a connected Tower that is not calibrated can be calibrated.");
      const press = presses;
      session.calibrate().catch((error: unknown) => {
        if (press === presses)
          tell({ ...view, problem: problem("calibration-failed", errorText(error)) });
      });
    },
    disconnect: async () => {
      if (view.step === "off" || view.step === "disconnecting")
        throw refuse("The Tower is not connected.");
      presses += 1;
      leaving = true;
      go("disconnecting");
      try {
        await settle();
        const state = session?.status().state;
        if (session && (state === "connected" || state === "connecting"))
          await session.disconnect();
      } finally {
        leaving = false;
        // A Tower that did not let go is still held, and the desk goes on saying so.
        const status = session?.status();
        const held = status?.state === "error" ? status.error : undefined;
        go("off", held && problem(held.code, held.message, held.actionable));
      }
    },
    set: async (change) => {
      const delayMs = change.delayMs ?? settings.delayMs;
      const volume = change.volume ?? settings.volume;
      if (!isDelay(delayMs) || !isVolume(volume))
        throw new GfError("GF_BAD_REQUEST", "The delay is 0 to 500 ms and the volume 0 to 3.");
      settings = { delayMs, volume };
      tell({ ...view, settings });
      // The newest values, also when several changes wait for one another.
      await serialize(() => writeTowerSettings(root, settings));
    },
    close: async () => {
      if (closed) return;
      closed = true;
      presses += 1;
      let late: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          runs.end().then(() => session?.close()),
          new Promise<void>((resolve) => {
            late = setTimeout(() => {
              console.error("[GF_TOWER] The Tower did not let go in time.");
              resolve();
            }, CLOSE_MS);
          }),
        ]);
      } finally {
        clearTimeout(late);
        for (const watcher of watchers.values()) watcher.end?.();
        watchers.clear();
      }
    },
  };
}

/** The Tower's session: the practice one, or the real one behind the lock. */
async function openTower(practice: boolean, log: TowerLog): Promise<OpenTower> {
  const runtime = await import("@dark-tower/tower/runtime");
  const { createAdapterEventList, createMockTower, createRadioLock, createTowerSession } = runtime;
  const withLights = (session: TowerSession): OpenTower => {
    const lane = runtime.createClipLane({
      session,
      records: runtime.createTowerRecords(runtime.createStateStore()),
      clientId: "artdesign",
    });
    return { session, lights: runtime.createBeatLights({ tower: lane, log }) };
  };
  const list = createAdapterEventList();
  const events: typeof list = {
    ...list,
    emit: (event) => {
      list.emit(event);
      if (event.kind === "lifecycle" && /(:|-)error$/.test(event.name))
        console.error(`[GF_TOWER] ${event.name}: ${event.detail ?? ""}`);
    },
  };
  if (practice)
    return withLights(
      createTowerSession({ events, createAdapter: () => createMockTower().adapter }),
    );
  if (process.env.VITEST) throw new Error("A test must never reach for the real Tower.");
  const { BluetoothAdapterFactory, BluetoothPlatform } = await import("ultimatedarktower");
  const lock = createRadioLock({ program: "ArtDesign" });
  const session = createTowerSession({
    events,
    createAdapter: () => BluetoothAdapterFactory.create(BluetoothPlatform.NODE),
    lock: {
      take: async () => {
        const held = await lock.take();
        try {
          // The Tower library hides why this failed, and would only say "not found".
          await import("@stoprocent/noble");
        } catch (error) {
          await held.release();
          throw error;
        }
        return held;
      },
    },
  });
  return withLights(session);
}

/**
 * Holds the program's exit back until `closing` is done. Next exits as soon as no request is open,
 * and a hidden or closed window has none, so the Tower's lights could be left on.
 */
export function holdExit(closing: Promise<unknown>, program: Pick<NodeJS.Process, "exit">): void {
  const { exit } = program;
  const done = closing.finally(() => {
    program.exit = exit;
  });
  program.exit = ((code) => {
    void done.finally(() => exit.call(program, code));
  }) as typeof exit;
}

const kept = globalThis as typeof globalThis & { artdesignTower?: Promise<TowerDesk> };

/** The one desk of this process. It survives a reload of this file in development. */
export function towerDesk(): Promise<TowerDesk> {
  kept.artdesignTower ??= (async () => {
    const root = workRoot();
    const practice = process.env.ARTDESIGN_TOWER === "mock";
    const desk = createTowerDesk({
      root,
      practice,
      settings: await readTowerSettings(root),
      open: (log) => openTower(practice, log),
    });
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      process.once(signal, () =>
        holdExit(
          desk
            .close()
            .catch((error: unknown) =>
              console.error(`[GF_TOWER] Closing the Tower failed: ${errorText(error)}`),
            ),
          process,
        ),
      );
    return desk;
  })();
  return kept.artdesignTower;
}
