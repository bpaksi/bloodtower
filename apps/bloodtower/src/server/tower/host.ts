import { resolve } from "node:path";
import {
  type ClipLane,
  createAdapterEventList,
  createClipLane,
  createCommandExecutor,
  createMockTower,
  createRadioLock,
  createStateStore,
  createTowerRecords,
  createTowerSession,
  feedStateStore,
  openDiagLog,
  type PlayClip,
  teeEventList,
} from "@dark-tower/tower/runtime";
import { BluetoothAdapterFactory, BluetoothPlatform } from "ultimatedarktower";
import type { TowerSnapshot as ShellTowerSnapshot } from "../../engine/loops/session/tower.ts";
import type { HostLogger } from "../log/hostLog.ts";

const mapShellTower = (status: { state: string; calibration: string }): ShellTowerSnapshot => {
  const connection =
    status.state === "connected"
      ? "connected"
      : status.state === "connecting" || status.state === "scanning"
        ? "connecting"
        : status.state === "disconnected" || status.state === "disconnecting"
          ? "disconnected"
          : "unavailable";
  const calibrated =
    status.calibration === "calibrated"
      ? { state: "known" as const, calibrated: true }
      : status.calibration === "uncalibrated" || status.calibration === "calibrating"
        ? { state: "known" as const, calibrated: false }
        : { state: "unavailable" as const };
  return { connection, calibrated };
};

export type BloodtowerTower = {
  snapshot: () => ShellTowerSnapshot;
  subscribe: (listener: () => void) => () => void;
  /**
   * Skulls the Tower sensed since its last report on this connection. The first report of a
   * connection only sets where counting starts, so what went in while it was away is never guessed.
   */
  onSkulls: (listener: (count: number) => void) => () => void;
  /** MOCK Tower only: a skull passes its sensor. Absent with a real Tower. */
  dropMockSkull?: () => void;
  /** Pressed samples and Game Start need the distinction the general clip judge elides. */
  runSound?: (
    soundIndex: number,
    volume: number,
    current: () => boolean,
    log: HostLogger,
  ) => Promise<"ok" | "failed" | "unanswered">;
  runCapability: (
    capabilityId: string,
    params: Record<string, unknown>,
    log: HostLogger,
  ) => Promise<"ok" | "failed">;
  /** What each of the 24 lights shows, and one command of a beat's clip (#1325). */
  lights: ClipLane["lights"];
  playClip: PlayClip<HostLogger>;
  close: () => Promise<void>;
};

export type TowerHostOptions = {
  mock?: boolean;
  /** Where a lost link and a cleanup that was given up are written. */
  log?: HostLogger;
};

export const createBloodtowerTower = (options: TowerHostOptions = {}): BloodtowerTower => {
  const useMock = options.mock ?? (process.env.MOCK === "1" || process.env.VITEST === "true");
  const diagPath = process.env.DIAG_LOG?.trim();
  const events = createAdapterEventList();
  const diagLog = diagPath ? openDiagLog(resolve(diagPath)) : undefined;
  let mock: ReturnType<typeof createMockTower> | undefined;
  const recorded = diagLog ? teeEventList(events, diagLog) : events;
  const session = createTowerSession({
    events: {
      ...recorded,
      emit: (event) => {
        recorded.emit(event);
        if (event.kind === "lifecycle" && event.name.endsWith(":timeout")) {
          options.log?.warn("tower-release-timeout", `${event.name}. ${event.detail}`);
        }
      },
    },
    createAdapter: () => {
      if (!useMock) return BluetoothAdapterFactory.create(BluetoothPlatform.NODE);
      mock = createMockTower();
      return mock.adapter;
    },
    // ArtDesign can reach for the same Tower (#1339). A mock one is nobody else's.
    ...(useMock ? {} : { lock: createRadioLock({ program: "Bloodtower" }) }),
  });
  const store = createStateStore();
  const records = createTowerRecords(store);
  const skullListeners = new Set<(count: number) => void>();
  const feed = feedStateStore(session, store, {
    skulls: {
      addSkullDrops: (count) => {
        records.addSkullDrops(count);
        for (const listener of skullListeners) listener(count);
      },
    },
  });
  const lane = createClipLane({
    session,
    records,
    clientId: "bloodtower-host",
    createExecutor: createCommandExecutor,
    onLifecycle: () => feed.refresh(),
    onPlayed: () => notify(),
  });
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  /** The link was lost and has not been made again. */
  let lost = false;
  session.subscribe((status) => {
    if (status.error?.code === "unexpected-disconnect") {
      lost = true;
      options.log?.error("tower-lost", status.error.message);
    }
    notify();
  });
  session.onTowerReport(() => notify());

  const snapshot = () => mapShellTower(session.status());

  /** A connect or calibrate is ok only when the session's own status says it happened. */
  const ended = (capabilityId: string, ok: boolean, log: HostLogger): "ok" | "failed" => {
    if (ok) return "ok";
    const error = session.status().error;
    log.error(
      "tower-command-failed",
      error
        ? [error.message, error.actionable].filter(Boolean).join(" ")
        : `Tower command ${capabilityId} did not finish.`,
    );
    return "failed";
  };

  let pendingSound = false;
  const runSound: NonNullable<BloodtowerTower["runSound"]> = async (
    soundIndex,
    volume,
    current,
    log,
  ) => {
    const started = performance.now();
    const link = snapshot().connection;
    const cue = `#${soundIndex}@${volume}`;
    if (pendingSound) {
      log.error("tower-command-failed", `Skipped ${cue}: the Tower is still answering a sound.`);
      return "failed";
    }
    pendingSound = true;
    try {
      log.info("tower-sound", `Submit ${cue} link=${link}`);
      const end = await lane.submit("sound.play-stateful", { soundIndex, volume }, () =>
        current() ? undefined : "The pressed sound is no longer current.",
      );
      const stage = end?.stage;
      log.info(
        "tower-sound",
        `Result ${cue} stage=${stage ?? "unavailable"} link=${link}->${snapshot().connection} elapsed=${Math.round(performance.now() - started)}ms`,
      );
      if (!stage || stage === "indeterminate" || stage === "timed-out") {
        log.warn("tower-command-unanswered", `${cue} ${end?.reason ?? "No Tower response."}`);
        return "unanswered";
      }
      return lane.judge("sound.play-stateful", end, log);
    } finally {
      pendingSound = false;
    }
  };

  const runCapability = async (
    capabilityId: string,
    params: Record<string, unknown>,
    log: HostLogger,
  ) => {
    try {
      if (capabilityId === "tower.connect") {
        // A new night asks for the tower again while the last one's link still holds (DEC-713): it
        // is there, so there is nothing to connect. The tower check that follows still runs.
        const again = lost;
        if (session.status().state !== "connected") {
          if (again) log.info("tower-reconnect", "Connecting the Tower again.");
          else log.debug("tower-connect", "Connecting the Tower.");
          await session.connect();
        }
        notify();
        if (session.status().state === "connected") {
          lost = false;
          if (again) log.info("tower-reconnect", "The Tower is connected again.");
        }
        // The session reports a failed attempt in its status and does not throw.
        return ended(capabilityId, session.status().state === "connected", log);
      }
      if (capabilityId === "tower.calibrate") {
        // A command still in the lane would write while the drums turn.
        await lane.free();
        await session.calibrate();
        notify();
        return ended(capabilityId, session.status().calibration === "calibrated", log);
      }
      // Never hold the session queue behind an unanswered opening or preview.
      // A manual calibration above still waits for the lane to be safe for the drums.
      if (pendingSound) {
        log.error(
          "tower-command-failed",
          `Skipped ${capabilityId} while the Tower was answering a sound.`,
        );
        return "failed" as const;
      }
      const end = await lane.submit(capabilityId, params);
      notify();
      return lane.judge(capabilityId, end, log);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(
        "tower-command-failed",
        message.trim() === "" ? `Tower command ${capabilityId} failed.` : message,
      );
      notify();
      return "failed";
    }
  };

  return {
    snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onSkulls: (listener) => {
      skullListeners.add(listener);
      return () => skullListeners.delete(listener);
    },
    ...(useMock ? { dropMockSkull: () => mock?.dropSkull() } : {}),
    runCapability,
    runSound,
    lights: lane.lights,
    playClip: (capabilityId, params, gate, log) => {
      if (pendingSound) {
        log.warn(
          "tower-clip-busy",
          `Skipped ${capabilityId} while the Tower was answering a sound.`,
        );
        return Promise.resolve("not-ready" as const);
      }
      return lane.playClip(capabilityId, params, gate, log);
    },
    close: async () => {
      feed.stop();
      await session.close();
    },
  };
};
