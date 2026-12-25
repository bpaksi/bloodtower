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
};

export const createBloodtowerTower = (options: TowerHostOptions = {}): BloodtowerTower => {
  const useMock = options.mock ?? (process.env.MOCK === "1" || process.env.VITEST === "true");
  const diagPath = process.env.DIAG_LOG?.trim();
  const events = createAdapterEventList();
  const diagLog = diagPath ? openDiagLog(resolve(diagPath)) : undefined;
  let mock: ReturnType<typeof createMockTower> | undefined;
  const session = createTowerSession({
    events: diagLog ? teeEventList(events, diagLog) : events,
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
  session.subscribe(() => notify());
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

  const runCapability = async (
    capabilityId: string,
    params: Record<string, unknown>,
    log: HostLogger,
  ) => {
    try {
      if (capabilityId === "tower.connect") {
        // A new night asks for the tower again while the last one's link still holds (DEC-713): it
        // is there, so there is nothing to connect. The tower check that follows still runs.
        if (session.status().state !== "connected") await session.connect();
        notify();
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
    lights: lane.lights,
    playClip: lane.playClip,
    close: async () => {
      feed.stop();
      await session.close();
    },
  };
};
