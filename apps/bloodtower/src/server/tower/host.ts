import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { type CommandLifecyclePayload, SILENT_LIGHT_SEQUENCES } from "@dark-tower/tower";
import {
  createAdapterEventList,
  createCommandExecutor,
  createMockTower,
  createStateStore,
  createTowerRecords,
  createTowerSession,
  feedStateStore,
  openDiagLog,
  teeEventList,
} from "@dark-tower/tower/runtime";
import {
  BluetoothAdapterFactory,
  BluetoothPlatform,
  type UltimateDarkTower,
} from "ultimatedarktower";
import type { TowerSnapshot as ShellTowerSnapshot } from "../../engine/loops/session/tower.ts";
import type { HostLogger } from "../log/hostLog.ts";
import { type LightsNow, readLights } from "./lights.ts";

/** How often a calibration looks whether the commands before it have ended. */
const LANE_LOOK_MS = 25;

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

/** Why a beat's clip was not sent after all, or how its command ended. */
export type ClipOutcome<Why extends string> = "ok" | "failed" | "not-ready" | Why;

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
  /** What each of the 24 lights shows, or undefined until the Tower has reported it. */
  lights: () => LightsNow | undefined;
  /**
   * One command of a beat's clip (#1325). `gate` is asked as the command would start, with the
   * lights as they are then: a word from it leaves the command out, with nothing written and
   * nothing logged. The same goes for a Tower that cannot take a command by then. It is sent once.
   */
  playClip: <Why extends string>(
    capabilityId: string,
    params: Record<string, unknown>,
    gate: (lights: LightsNow | undefined) => Why | undefined,
    log: HostLogger,
  ) => Promise<ClipOutcome<Why>>;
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
  /** The latest stage of each command still being waited on, by command id. */
  const waiting = new Map<string, CommandLifecyclePayload | undefined>();
  const executor = createCommandExecutor({
    session,
    records,
    onLifecycle: (payload) => {
      feed.refresh();
      if (waiting.has(payload.commandId)) waiting.set(payload.commandId, payload);
    },
  });
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  session.subscribe(() => notify());
  /** The connection the Tower has said its state on. The library starts each with every light off. */
  let reportedOn: UltimateDarkTower | undefined;
  session.onTowerReport(() => {
    reportedOn = session.tower();
    notify();
  });

  const snapshot = () => mapShellTower(session.status());
  const lightsOf = (tower: UltimateDarkTower | undefined) =>
    tower !== undefined && tower === reportedOn
      ? readLights(tower.getCurrentTowerState())
      : undefined;

  /** Sends one command, once, and returns the stage it ended on. */
  const submit = async (
    capabilityId: string,
    params: Record<string, unknown>,
    gate?: (tower: UltimateDarkTower) => string | undefined,
  ) => {
    const commandId = `cmd-${randomUUID()}`;
    waiting.set(commandId, undefined);
    try {
      await executor.submit({
        commandId,
        clientId: "bloodtower-host",
        capabilityId,
        params,
        ...(gate ? { gate } : {}),
      });
      return waiting.get(commandId);
    } finally {
      waiting.delete(commandId);
    }
  };

  /** Turns how a command ended into the host's answer, and logs anything but a confirmation. */
  const judge = (
    capabilityId: string,
    end: CommandLifecyclePayload | undefined,
    log: HostLogger,
  ): "ok" | "failed" => {
    const stage = end?.stage;
    if (stage === "confirmed") return "ok";
    const reason = end?.reason?.trim() ?? "";
    // A drum that did not confirm its turn counts as failed, answered or not. So does the light a
    // player is asked to find (#1184): each one changes a light, so the tower owes an answer.
    if (capabilityId === "mechanics.rotate-drum" || capabilityId === "lighting.set") {
      log.error(
        "tower-command-failed",
        reason ||
          (stage === "indeterminate" || stage === undefined
            ? `Tower command ${capabilityId} was not answered.`
            : `Tower command ${capabilityId} ${stage}.`),
      );
      return "failed";
    }
    if (stage === "indeterminate") {
      // Nothing had to be written: the tower was already dark.
      if (capabilityId === "lighting.all-off" && end?.written === false) return "ok";
      log.warn(
        "tower-command-unanswered",
        `Tower command ${capabilityId} indeterminate: ${reason || "The tower did not answer."}`,
      );
      return "ok";
    }
    log.error(
      "tower-command-failed",
      `Tower command ${capabilityId} ${stage ?? "ended with no outcome"}: ${reason || "No reason was given."}`,
    );
    return "failed";
  };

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

  const playClip: BloodtowerTower["playClip"] = async <Why extends string>(
    capabilityId: string,
    params: Record<string, unknown>,
    gate: (lights: LightsNow | undefined) => Why | undefined,
    log: HostLogger,
  ): Promise<ClipOutcome<Why>> => {
    let why: Why | undefined;
    try {
      const end = await submit(capabilityId, params, (tower) => {
        why = gate(lightsOf(tower));
        return why;
      });
      if (why !== undefined) return why;
      // Not connected or calibrating: the clip's moment has passed, and that is no fault.
      const { connection, calibrated } = snapshot();
      const ready =
        connection === "connected" && calibrated.state === "known" && calibrated.calibrated;
      if (end?.stage === "rejected" && !ready) return "not-ready";
      notify();
      // The Tower never answers these, nor an all-off that finds it dark, as after one of them. So
      // its silence says nothing.
      const silent =
        capabilityId === "lighting.all-off" ||
        SILENT_LIGHT_SEQUENCES.some((sequence) => sequence === params.sequence);
      if (silent && end?.stage === "indeterminate") return "ok";
      return judge(capabilityId, end, log);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      log.error(
        "tower-command-failed",
        message.trim() === "" ? `Tower command ${capabilityId} failed.` : message,
      );
      return "failed";
    }
  };

  /** Waits until no command is waiting or running. */
  const laneFree = async () => {
    while (executor.busy()) await new Promise((resolve) => setTimeout(resolve, LANE_LOOK_MS));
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
        await laneFree();
        await session.calibrate();
        notify();
        return ended(capabilityId, session.status().calibration === "calibrated", log);
      }
      const end = await submit(capabilityId, params);
      notify();
      return judge(capabilityId, end, log);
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
    lights: () => lightsOf(session.tower()),
    playClip,
    close: async () => {
      feed.stop();
      await session.close();
    },
  };
};
