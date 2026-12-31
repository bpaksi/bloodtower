// The tower connection and its calibration, as one state machine (spec §3.2, D9, D10, D21).
//
// Every connection gets its own adapter and its own library object, and both are cleaned up when
// the connection ends. The library keeps the tower's last state (drum positions included) in a
// private field that a disconnect does not clear, and it builds every stateful packet from that
// field. A tower switched off and on comes back uncalibrated, so a packet built from the old state
// would send it drum positions from before (GAP-HW-006). A fresh object starts from the library's
// default state, which carries none.
//
// Nothing here acts on its own: no reconnect, no retry, no calibration. Each physical action is
// one of the four calls below, made because a person asked.

import {
  BluetoothDeviceNotFoundError,
  type DeviceInformation,
  type IBluetoothAdapter,
  type LogOutput,
  UltimateDarkTower,
} from "ultimatedarktower";
import {
  type AdapterEventList,
  createAdapterEventList,
  instrumentAdapter,
} from "./adapters/instrumented.ts";
import type {
  CalibrationState,
  ConnectionPayload,
  ConnectionState,
  Device,
} from "./protocols/index.ts";
import { type HeldRadio, RadioHeldError, type RadioLock } from "./radioLock.ts";

export type SessionAction = "connect" | "reconnect" | "disconnect" | "calibrate";

/** An action the session cannot take in its current state. Nothing was sent to the tower. */
export class SessionStateError extends Error {
  readonly action: SessionAction;
  readonly status: ConnectionPayload;

  constructor(action: SessionAction, status: ConnectionPayload, reason: string) {
    super(reason);
    this.name = "SessionStateError";
    this.action = action;
    this.status = status;
  }
}

export interface TowerSessionOptions {
  /** Called once per connection attempt. The adapter is cleaned up when that connection ends. */
  createAdapter: () => IBluetoothAdapter;
  /** Receives every adapter event and the library's warnings and errors. */
  events?: AdapterEventList;
  /**
   * Taken before a connection's adapter is made, and let go once that connection is cleaned up, so
   * two programs never reach for one Tower (#1339). Left out for a mock Tower.
   */
  lock?: RadioLock;
}

/**
 * How long calibration may take. This is the library's own command timeout, which it applies to
 * calibration too and which cannot be changed through its public API: past it, `calibrate()`
 * rejects and the library stops waiting. The real tower took 20.6 s and 22.4 s in the M1 spike.
 */
export const CALIBRATION_LIMIT_MS = 30_000;

/** How long one connect may take. The scan inside it has its own 10 s limit; the later steps have none. */
export const CONNECT_LIMIT_MS = 30_000;

/**
 * How long letting go of a connection may take. After a lost link, noble on macOS never answers
 * the unsubscribe the library's cleanup sends, and the next connect waits for that cleanup.
 */
export const RELEASE_LIMIT_MS = 3_000;

/** False when `work` had not ended after `ms`. The work is left to run: it cannot be stopped. */
const within = async (work: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([work.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
};

export interface BatteryReading {
  millivolts: number;
  percent: number;
}

export interface TowerSession {
  status: () => ConnectionPayload;
  /** Calls `listener` with every new status. Returns a function that stops it. */
  subscribe: (listener: (status: ConnectionPayload) => void) => () => void;
  /** Resolves once the attempt has ended; how it ended is in `status()`. */
  connect: () => Promise<void>;
  /** The same as `connect`, offered after an unexpected disconnect (D10). */
  reconnect: () => Promise<void>;
  /** Also gives up a connect that is still in progress. */
  disconnect: () => Promise<void>;
  /** Resolves once the command is sent. Calibration ends later, reported in `status()`. */
  calibrate: () => Promise<void>;
  /** The library object of the current connection, from the moment it is constructed. */
  tower: () => UltimateDarkTower | undefined;
  /** How many packets have been written to the tower, over every connection. */
  writes: () => number;
  /**
   * Calls `listener` whenever the current connection's tower reports its state. Library-side
   * changes (a command it is about to send) are not reports. Returns a function that stops it.
   */
  onTowerReport: (listener: () => void) => () => void;
  /**
   * Calls `listener` with each battery reading from the current connection's tower, with the
   * library's percentage for it. Returns a function that stops it.
   */
  onBattery: (listener: (reading: BatteryReading) => void) => () => void;
  events: AdapterEventList;
  /** Ends any connection and stops reporting. For shutting the service down. */
  close: () => Promise<void>;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const limit = (text: string) => (text.length > 500 ? `${text.slice(0, 499)}…` : text);

/** A field the tower did not report, or reported empty, is null (spec §3.2). */
const toDevice = (info: DeviceInformation): Device => {
  const field = (value: string | undefined) => (value ? value.slice(0, 200) : null);
  return {
    manufacturerName: field(info.manufacturerName),
    modelNumber: field(info.modelNumber),
    serialNumber: field(info.serialNumber),
    hardwareRevision: field(info.hardwareRevision),
    firmwareRevision: field(info.firmwareRevision),
    softwareRevision: field(info.softwareRevision),
  };
};

const NOT_CONNECTED: ConnectionPayload = { state: "disconnected", calibration: "uncalibrated" };

/** A call that was given up on can still act on the Tower, so nothing new may connect. */
const STUCK: ConnectionPayload = {
  state: "error",
  calibration: "uncalibrated",
  error: {
    code: "connect-failed",
    message: "The tower did not let go of the last connection.",
    actionable: "Quit and restart this app, then press Connect.",
  },
};

/** Where a failed connect leaves the session, and what to tell the person (spec §6). */
const connectFailure = (error: unknown): ConnectionPayload => {
  if (error instanceof BluetoothDeviceNotFoundError) {
    return {
      ...NOT_CONNECTED,
      error: {
        code: "tower-not-found",
        message: "No tower was found.",
        actionable: "Switch the tower on, keep it near the Mac, and press Connect again.",
      },
    };
  }
  if (error instanceof RadioHeldError) {
    return {
      ...NOT_CONNECTED,
      error: {
        code: "tower-held",
        message: error.message,
        actionable:
          error.holder === undefined
            ? "Close that program, and press Connect again."
            : `Disconnect it in ${error.holder}, and press Connect again.`,
      },
    };
  }
  // noble's adapter says this when Bluetooth is off or the process may not use it.
  if (/adapter not ready|powered on/i.test(describe(error))) {
    return {
      state: "bluetooth-unavailable",
      calibration: "uncalibrated",
      error: {
        code: "bluetooth-unavailable",
        message: "Bluetooth is not available to the tower service.",
        actionable:
          "Turn Bluetooth on, and allow it for Terminal or Node in System Settings → Privacy & Security → Bluetooth.",
      },
    };
  }
  return {
    state: "error",
    calibration: "uncalibrated",
    error: { code: "connect-failed", message: limit(`Could not connect: ${describe(error)}`) },
  };
};

const CAN_CONNECT: readonly ConnectionState[] = ["disconnected", "error", "bluetooth-unavailable"];

/** Only one tower session may own the radio in a process (decision 0004). */
export class TowerSessionAlreadyOpenError extends Error {
  readonly code = "tower-session-already-open";

  constructor() {
    super("Only one tower session may be open in this process.");
    this.name = "TowerSessionAlreadyOpenError";
  }
}

let openSession: TowerSession | undefined;

const enforceSingleSession = () => process.env.VITEST !== "true";

export const createTowerSession = (options: TowerSessionOptions): TowerSession => {
  if (enforceSingleSession() && openSession !== undefined) {
    throw new TowerSessionAlreadyOpenError();
  }
  const events = options.events ?? createAdapterEventList();
  const listeners = new Set<(status: ConnectionPayload) => void>();
  const reportListeners = new Set<() => void>();
  const batteryListeners = new Set<(reading: BatteryReading) => void>();
  let writes = 0;
  const emit: typeof events.emit = (event) => {
    if (event.kind === "tx") writes += 1;
    events.emit(event);
  };
  let status = NOT_CONNECTED;
  let current: UltimateDarkTower | undefined;
  // Goes up whenever a connection ends or is given up. A callback or a connect that belongs to an
  // older number is about a connection the session has already let go, and is ignored. This is how
  // the session tells a disconnect it asked for from one it did not (GAP-LIB-009): asking moves the
  // number on before the library reports anything.
  let generation = 0;
  let closed = false;

  const set = (next: ConnectionPayload) => {
    if (closed) return;
    status = next;
    for (const listener of listeners) listener(status);
  };

  const connected = (calibration: CalibrationState, extra: Partial<ConnectionPayload> = {}) =>
    set({
      state: "connected",
      calibration,
      ...(status.device ? { device: status.device } : {}),
      ...extra,
    });

  // The library logs the tower's serial number at info level and its console output would go to
  // the service's terminal. Only warnings and errors are kept, in the event list. Its battery
  // heartbeat warning lands here and is not taken as a lost connection (GAP-LIB-008): the library
  // checks the link itself and reports a real loss through `onTowerDisconnect`.
  const libraryLog: LogOutput = {
    write: (level, message) => {
      if (level === "warn" || level === "error") {
        events.emit({ kind: "lifecycle", name: `library-${level}`, detail: message });
      }
    },
  };

  // Cleanups still running. A new connection waits for them, so that an old object's cleanup
  // cannot reach the Bluetooth stack (or the one mock tower) while the next connect is under way.
  let releasing: Promise<void> = Promise.resolve();
  /** The lock of the current connection. */
  let held: HeldRadio | undefined;
  /** Takes the lock for `owner`. A connection given up meanwhile lets go of it at once. */
  const hold = (lock: RadioLock, owner: number): Promise<void> => {
    const taken = lock.take().then(async (radio) => {
      if (owner === generation) held = radio;
      else await radio.release();
    });
    // The next connection waits for this too. How it failed is told by the one that asked.
    releasing = taken.catch(() => {});
    return taken;
  };
  const note = (name: string) => (error: unknown) => {
    events.emit({ kind: "lifecycle", name: `${name}:error`, detail: describe(error) });
  };
  /** False when a call that ends a connection gave no answer in time. */
  const bounded = async (name: string, work: Promise<void>) => {
    const ended = await within(work, RELEASE_LIMIT_MS);
    if (!ended) {
      events.emit({
        kind: "lifecycle",
        name: `${name}:timeout`,
        detail: `No answer within ${RELEASE_LIMIT_MS / 1000} s.`,
      });
    }
    return ended;
  };
  /** The adapter of each library object. */
  const adapters = new WeakMap<UltimateDarkTower, IBluetoothAdapter>();
  /** Given-up calls that may still act on the Tower. */
  let abandoned = 0;
  /** `connecting` is a connect that was given up and has not ended. */
  const release = (tower: UltimateDarkTower, connecting?: Promise<void>) => {
    const radio = held;
    held = undefined;
    releasing = releasing.then(async () => {
      // Or a connect that ends late starts the library's health timer on a retired object.
      tower.setConnectionMonitoring(false);
      const cleanup = tower.cleanup().catch(note("session-cleanup"));
      const ended = await bounded("session-cleanup", cleanup);
      const out = connecting ? [connecting] : [];
      // A hung cleanup on a live link still holds the Tower. On a dead one there is nothing to hold.
      // `isConnected` stays true until the disconnect has ended; `isGattConnected` is already
      // false while noble is still waiting to hear of it, and a late answer drops the next link.
      if (!ended && adapters.get(tower)?.isConnected()) out.push(cleanup);
      if (out.length === 0) {
        await radio?.release();
        return;
      }
      abandoned += 1;
      void Promise.all(out)
        .then(async () => {
          abandoned -= 1;
          await radio?.release();
        })
        .catch(note("session-late-release"));
    });
    return releasing;
  };

  /**
   * After a lost link there is nobody to unsubscribe from: noble on macOS never answers, and a late
   * answer would disconnect the peripheral object the next connection reuses. The library's
   * adapter does nothing more with a peripheral it no longer has.
   */
  const forgetLostPeripheral = (tower: UltimateDarkTower) => {
    const adapter = adapters.get(tower);
    if (adapter && !adapter.isGattConnected() && "peripheral" in adapter) {
      // The adapter removes this listener on its way past the peripheral, so it is done here.
      const rx = Reflect.get(adapter, "rxCharacteristic") as {
        removeListener: (event: string, listener: unknown) => void;
      } | null;
      rx?.removeListener("data", Reflect.get(adapter, "boundDataHandler"));
      Reflect.set(adapter, "peripheral", null);
    }
  };

  /** Ends the current connection as lost. */
  const endAsLost = () => {
    generation += 1;
    const tower = current;
    current = undefined;
    // Calibration resets with the connection (D10). Nothing reconnects.
    set({
      ...NOT_CONNECTED,
      error: {
        code: "unexpected-disconnect",
        message: "The tower disconnected without being asked to.",
        actionable: "Check that the tower is on and in range, then press Reconnect.",
      },
    });
    if (tower) {
      forgetLostPeripheral(tower);
      void release(tower);
    }
  };

  /** A lost link reported by the library, if it is about the current connection. */
  const lost = (owner: number) => {
    if (owner === generation && status.state === "connected") endAsLost();
  };

  const build = (owner: number) => {
    const adapter = options.createAdapter();
    const tower = new UltimateDarkTower({ adapter: instrumentAdapter(adapter, emit) });
    adapters.set(tower, adapter);
    // D21: the library would otherwise re-send a failed write up to five times.
    tower.retrySendCommandMax = 0;
    tower.setLoggerOutputs([libraryLog]);
    // The library can call this twice for one disconnect (once from the adapter, once from its own
    // disconnect); `lost` acts on the first only.
    tower.onTowerDisconnect = () => lost(owner);
    tower.onCalibrationComplete = () => {
      if (owner === generation && status.state === "connected") connected("calibrated");
    };
    // "tower response" is the library's name for a state the tower sent, as opposed to one it
    // is about to send.
    tower.onTowerStateUpdate = (_next, _previous, source) => {
      if (owner !== generation || source !== "tower response") return;
      for (const listener of reportListeners) listener();
    };
    // Called after the library has updated its own battery fields, so the percentage matches.
    tower.onBatteryLevelNotify = (millivolts) => {
      if (owner !== generation) return;
      const reading = { millivolts, percent: tower.currentBatteryPercent };
      for (const listener of batteryListeners) listener(reading);
    };
    return tower;
  };

  const refuse = (action: SessionAction, reason: string): never => {
    throw new SessionStateError(action, status, reason);
  };

  /** A connect that was given up: it ends by letting go of whatever it reached. */
  const abandonedConnect = new WeakMap<UltimateDarkTower, Promise<void>>();
  const connectWithin = async (tower: UltimateDarkTower) => {
    const attempt = tower.connect();
    if (await within(attempt, CONNECT_LIMIT_MS)) return;
    abandonedConnect.set(
      tower,
      attempt
        .catch(note("session-late-connect"))
        .then(() => adapters.get(tower)?.cleanup())
        .catch(note("session-late-connect")),
    );
    throw new Error(`The tower did not finish connecting within ${CONNECT_LIMIT_MS / 1000} s.`);
  };

  const open = async (action: "connect" | "reconnect") => {
    if (closed) refuse(action, "The session is closed.");
    if (!CAN_CONNECT.includes(status.state)) {
      refuse(action, `The tower is ${status.state}; ${action} needs it disconnected.`);
    }
    generation += 1;
    const owner = generation;
    let tower = options.lock ? undefined : build(owner);
    current = tower;
    set({ state: "connecting", calibration: "uncalibrated" });
    await releasing;
    // A disconnect or close during the wait has given this attempt up and reported it.
    if (owner !== generation) return;
    if (abandoned > 0) {
      generation += 1;
      current = undefined;
      set(STUCK);
      return;
    }
    if (options.lock) {
      try {
        await hold(options.lock, owner);
      } catch (error) {
        if (owner !== generation) {
          events.emit({ kind: "lifecycle", name: "session-lock:error", detail: describe(error) });
          return;
        }
        generation += 1;
        set(connectFailure(error));
        return;
      }
      if (owner !== generation) return;
    }
    if (!tower) {
      tower = build(owner);
      current = tower;
    }
    try {
      await connectWithin(tower);
    } catch (error) {
      // A disconnect or close gave this attempt up; it has already reported.
      if (owner !== generation) return;
      generation += 1;
      current = undefined;
      set(connectFailure(error));
      await release(tower, abandonedConnect.get(tower));
      return;
    }
    if (owner !== generation) return;
    if (!tower.isConnected) {
      // The link went between the adapter connecting and the library finishing.
      endAsLost();
      return;
    }
    set({
      state: "connected",
      calibration: "uncalibrated",
      device: toDevice(tower.getDeviceInformation()),
    });
  };

  const disconnect = async () => {
    if (status.state !== "connected" && status.state !== "connecting") {
      refuse("disconnect", `The tower is ${status.state}; there is nothing to disconnect.`);
    }
    generation += 1;
    const owner = generation;
    const tower = current;
    current = undefined;
    set({ state: "disconnecting", calibration: "uncalibrated" });
    if (tower) {
      if (tower.isConnected) {
        await bounded("session-disconnect", tower.disconnect().catch(note("session-disconnect")));
      }
      // Also ends a connect still in progress: the adapter gives it up.
      await release(tower);
    } else await releasing;
    if (owner === generation) set(abandoned > 0 ? STUCK : NOT_CONNECTED);
  };

  const calibrate = async () => {
    const tower = current;
    if (status.state !== "connected" || !tower) {
      return refuse("calibrate", `The tower is ${status.state}; calibration needs it connected.`);
    }
    if (status.calibration === "calibrating") {
      return refuse("calibrate", "The tower is already calibrating.");
    }
    const owner = generation;
    connected("calibrating");
    try {
      // Settles when the tower sends the state that ends calibration: the library does not count
      // the tower's unprompted sensor messages as an answer. The status changes through
      // `onCalibrationComplete`, which comes first.
      await tower.calibrate();
    } catch (error) {
      // Read again: the status may have moved on while the command was being sent.
      const now: ConnectionPayload = status;
      if (owner !== generation || now.calibration !== "calibrating") return;
      // Nothing is sent again. If the tower finishes after this, the library no longer reports
      // it as the end of calibration, so the status stays uncalibrated: the cautious side (D9).
      const timedOut = /timeout/i.test(describe(error));
      connected("uncalibrated", {
        error: timedOut
          ? {
              code: "calibration-failed",
              message: `The tower did not report the end of calibration within ${CALIBRATION_LIMIT_MS / 1000} s.`,
              actionable: "Check that the drums can turn freely, then press Calibrate again.",
            }
          : {
              code: "calibration-failed",
              message: limit(`Calibration could not be started: ${describe(error)}`),
            },
      });
    }
  };

  const session: TowerSession = {
    status: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect: () => open("connect"),
    reconnect: () => open("reconnect"),
    disconnect,
    calibrate,
    tower: () => current,
    writes: () => writes,
    onTowerReport: (listener) => {
      reportListeners.add(listener);
      return () => reportListeners.delete(listener);
    },
    onBattery: (listener) => {
      batteryListeners.add(listener);
      return () => batteryListeners.delete(listener);
    },
    events,
    close: async () => {
      if (closed) return;
      generation += 1;
      const tower = current;
      current = undefined;
      status = NOT_CONNECTED;
      closed = true;
      listeners.clear();
      reportListeners.clear();
      batteryListeners.clear();
      if (tower) {
        if (tower.isConnected) {
          await bounded("session-close", tower.disconnect().catch(note("session-close")));
        }
        await release(tower);
      } else await releasing;
      if (openSession === session) openSession = undefined;
    },
  };
  if (enforceSingleSession()) openSession = session;
  return session;
};
