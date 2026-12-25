// One command of a beat's clip, sent once and judged (#1325, shared with ArtDesign in #1339). It
// sits on the executor's lane, so a clip waits for whatever the Tower does before it.
import { randomUUID } from "node:crypto";
import type { UltimateDarkTower } from "ultimatedarktower";
import { type CommandExecutor, createCommandExecutor } from "./executor.ts";
import { type LightsNow, readLights } from "./lights.ts";
import { type CommandLifecyclePayload, SILENT_LIGHT_SEQUENCES } from "./protocols/index.ts";
import type { TowerSession } from "./session.ts";
import type { TowerRecords } from "./towerRecords.ts";

/** Where a caller hears of trouble, by code (decision 0003). */
export type TowerLog = {
  debug: (code: string, message: string) => void;
  warn: (code: string, message: string) => void;
  error: (code: string, message: string) => void;
};

/** Why a beat's clip was not sent after all, or how its command ended. */
export type ClipOutcome<Why extends string> = "ok" | "failed" | "not-ready" | Why;

/**
 * One command of a beat's clip (#1325). `gate` is asked as the command would start, with the lights
 * as they are then: a word from it leaves the command out, with nothing written and nothing logged.
 * The same goes for a Tower that cannot take a command by then. It is sent once.
 */
export type PlayClip<Log extends TowerLog> = <Why extends string>(
  capabilityId: string,
  params: Record<string, unknown>,
  gate: (lights: LightsNow | undefined) => Why | undefined,
  log: Log,
) => Promise<ClipOutcome<Why>>;

export type ClipLane = {
  executor: CommandExecutor;
  /** Sends one command, once, and returns the stage it ended on. */
  submit: (
    capabilityId: string,
    params: Record<string, unknown>,
    gate?: (tower: UltimateDarkTower) => string | undefined,
  ) => Promise<CommandLifecyclePayload | undefined>;
  /** Turns how a command ended into an answer, and logs anything but a confirmation. */
  judge: (
    capabilityId: string,
    end: CommandLifecyclePayload | undefined,
    log: TowerLog,
  ) => "ok" | "failed";
  /** What each of the 24 lights shows, or undefined until the Tower has reported it. */
  lights: () => LightsNow | undefined;
  playClip: PlayClip<TowerLog>;
  /** Waits until no command is waiting or running. */
  free: () => Promise<void>;
};

/** How often `free` looks. */
const LANE_LOOK_MS = 25;

export const createClipLane = (options: {
  session: TowerSession;
  records: TowerRecords;
  /** Who the commands come from, for the diagnostics. */
  clientId: string;
  /** The host's own, when it has one. */
  createExecutor?: typeof createCommandExecutor | undefined;
  /** Every stage of every command. */
  onLifecycle?: ((payload: CommandLifecyclePayload) => void) | undefined;
  /** A clip's command went to the Tower and ended. */
  onPlayed?: (() => void) | undefined;
}): ClipLane => {
  const { session, records, clientId, createExecutor = createCommandExecutor } = options;
  /** The latest stage of each command still being waited on, by command id. */
  const waiting = new Map<string, CommandLifecyclePayload | undefined>();
  const executor = createExecutor({
    session,
    records,
    onLifecycle: (payload) => {
      options.onLifecycle?.(payload);
      if (waiting.has(payload.commandId)) waiting.set(payload.commandId, payload);
    },
  });
  /** The connection the Tower has said its state on. The library starts each with every light off. */
  let reportedOn: UltimateDarkTower | undefined;
  session.onTowerReport(() => {
    reportedOn = session.tower();
  });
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
        clientId,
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
    log: TowerLog,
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

  const playClip: ClipLane["playClip"] = async <Why extends string>(
    capabilityId: string,
    params: Record<string, unknown>,
    gate: (lights: LightsNow | undefined) => Why | undefined,
    log: TowerLog,
  ): Promise<ClipOutcome<Why>> => {
    let why: Why | undefined;
    try {
      const end = await submit(capabilityId, params, (tower) => {
        why = gate(lightsOf(tower));
        return why;
      });
      if (why !== undefined) return why;
      // Not connected or calibrating: the clip's moment has passed, and that is no fault.
      const status = session.status();
      const ready = status.state === "connected" && status.calibration === "calibrated";
      if (end?.stage === "rejected" && !ready) return "not-ready";
      options.onPlayed?.();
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
  const free = async () => {
    while (executor.busy()) await new Promise((resolve) => setTimeout(resolve, LANE_LOOK_MS));
  };

  return { executor, submit, judge, lights: () => lightsOf(session.tower()), playClip, free };
};
