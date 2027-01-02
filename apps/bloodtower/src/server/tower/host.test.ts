import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as TowerRuntime from "@dark-tower/tower/runtime";
import { mapSideToCorner, UltimateDarkTower } from "ultimatedarktower";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sideLights } from "../../engine/loops/session/facing.ts";
import { createHostLogger, type LogEntry } from "../log/hostLog.ts";
import { type BloodtowerTower, createBloodtowerTower } from "./host.ts";

/**
 * The real host over the real executor and mock tower. Only two seams are wrapped: the adapter
 * write, to make the tower misbehave, and `submit`, to count what the host sends.
 */
const seams = vi.hoisted(() => ({
  write: "pass" as "pass" | "drop" | "throw" | "hang",
  failConnect: undefined as "not-found" | undefined,
  submits: [] as { commandId: string; capabilityId: string }[],
  dropConnection: undefined as (() => void) | undefined,
  hangCleanup: undefined as (() => void) | undefined,
}));

vi.mock("@dark-tower/tower/runtime", async (importOriginal) => {
  const real = await importOriginal<typeof TowerRuntime>();
  return {
    ...real,
    createMockTower: (...args: Parameters<typeof real.createMockTower>) => {
      const [options, ...rest] = args;
      const mock = real.createMockTower({ ...options, failConnect: seams.failConnect }, ...rest);
      seams.dropConnection = mock.dropConnection;
      seams.hangCleanup = () => {
        mock.adapter.cleanup = () => new Promise<void>(() => {});
      };
      const write = mock.adapter.writeCharacteristic;
      mock.adapter.writeCharacteristic = async (data) => {
        if (seams.write === "throw") throw new Error("The write broke.");
        if (seams.write === "hang") return new Promise<void>(() => {});
        if (seams.write === "pass") await write(data);
      };
      return mock;
    },
    createCommandExecutor: (...args: Parameters<typeof real.createCommandExecutor>) => {
      const executor = real.createCommandExecutor(...args);
      return {
        ...executor,
        submit: (request: Parameters<typeof executor.submit>[0]) => {
          seams.submits.push(request);
          return executor.submit(request);
        },
      };
    },
  };
});

let dataDir: string;
let tower: BloodtowerTower;
let lines: LogEntry[];
let log: ReturnType<typeof createHostLogger>;

/** Runs a host call to its end under fake timers. */
const settled = async <T>(call: Promise<T>): Promise<T> => {
  await vi.advanceTimersByTimeAsync(60_000);
  return call;
};
const run = (capabilityId: string, params: Record<string, unknown> = {}) =>
  settled(tower.runCapability(capabilityId, params, log));
const connect = async () => {
  expect(await run("tower.connect")).toBe("ok");
};
const logged = () => lines.map(({ level, code, message }) => ({ level, code, message }));

beforeEach(() => {
  vi.useFakeTimers();
  seams.write = "pass";
  seams.failConnect = undefined;
  seams.submits.length = 0;
  dataDir = mkdtempSync(join(tmpdir(), "bt-tower-host-"));
  log = createHostLogger({ dataDir, mirror: false });
  lines = [];
  log.subscribe((entry) => lines.push(entry));
  tower = createBloodtowerTower({ mock: true });
});

afterEach(async () => {
  await settled(tower.close());
  vi.useRealTimers();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("skulls the Tower senses (#1188)", () => {
  it("reports each one once, through the Tower's own state, and none it missed", async () => {
    const counted: number[] = [];
    const stop = tower.onSkulls((count) => counted.push(count));
    // Nobody is connected: the Tower cannot say so, and nobody guesses later.
    tower.dropMockSkull?.();
    await connect();
    expect(await run("tower.calibrate")).toBe("ok");
    expect(counted).toEqual([]);
    tower.dropMockSkull?.();
    tower.dropMockSkull?.();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(counted.reduce((sum, count) => sum + count, 0)).toBe(2);
    // A command's echo carries the same count: it is not another skull.
    expect(await run("lighting.all-off")).toBe("ok");
    expect(counted.reduce((sum, count) => sum + count, 0)).toBe(2);
    stop();
    tower.dropMockSkull?.();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(counted.reduce((sum, count) => sum + count, 0)).toBe(2);
  });

  it("gives a real Tower no way to fake a skull", async () => {
    const real = createBloodtowerTower({ mock: false });
    expect(real.dropMockSkull).toBeUndefined();
    await settled(real.close());
  });
});

describe("a lost Tower link (#1507)", () => {
  it("is logged, and so is the reconnect that follows", async () => {
    await settled(tower.close());
    const options = { mock: true, log };
    tower = createBloodtowerTower(options);
    await connect();
    expect(logged()).toEqual([]);
    seams.dropConnection?.();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(logged()).toMatchObject([{ level: "error", code: "tower-lost" }]);
    await connect();
    expect(logged().slice(1)).toMatchObject([
      { level: "info", code: "tower-reconnect" },
      { level: "info", code: "tower-reconnect" },
    ]);
  });
});

describe("Tower log lines (#1507)", () => {
  const start = async (debug: boolean) => {
    await settled(tower.close());
    log = createHostLogger({ dataDir, mirror: false, debug });
    log.subscribe((entry) => lines.push(entry));
    tower = createBloodtowerTower({ mock: true, log });
    await connect();
  };

  it("has a debug line for a first connect", async () => {
    await start(true);
    expect(logged()).toContainEqual({
      level: "debug",
      code: "tower-connect",
      message: "Connecting the Tower.",
    });
  });

  it("warns when the cleanup of a lost link is given up", async () => {
    await start(false);
    seams.hangCleanup?.();
    seams.dropConnection?.();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(logged()).toMatchObject([
      { level: "error", code: "tower-lost" },
      { level: "warn", code: "tower-release-timeout" },
    ]);
  });
});

describe("tower host command outcomes", () => {
  it("answers a connect while the tower is already connected, without connecting again (#1195)", async () => {
    // A new night asks for the tower while the last night's link still holds.
    await connect();
    await connect();
    expect(tower.snapshot().connection).toBe("connected");
    expect(lines.filter((line) => line.level === "error")).toEqual([]);
  });

  it("reports a connect that finds no tower as failed, with why (#1184)", async () => {
    await settled(tower.close());
    seams.failConnect = "not-found";
    tower = createBloodtowerTower({ mock: true });
    expect(await run("tower.connect")).toBe("failed");
    expect(tower.snapshot().connection).not.toBe("connected");
    expect(lines.at(-1)).toMatchObject({ level: "error", code: "tower-command-failed" });
    expect(lines.at(-1)?.message).not.toBe("");
  });

  it("reports a side the tower never says it lit as failed, once (#1184)", async () => {
    await connect();
    expect(await run("tower.calibrate")).toBe("ok");
    seams.write = "drop";
    expect(await run("lighting.set", sideLights("on"))).toBe("failed");
    expect(logged()).toMatchObject([{ level: "error", code: "tower-command-failed" }]);
    expect(seams.submits).toHaveLength(1);
    // The next press is a change whatever the tower did, and leaving turns it dark.
    seams.write = "pass";
    expect(await run("lighting.set", sideLights("breathe"))).toBe("ok");
    expect(await run("lighting.all-off")).toBe("ok");
  });

  it("reports a calibrate the tower never finishes as failed, with why (#1184)", async () => {
    // Not connected: the session keeps the reason in its status and does not throw.
    expect(await run("tower.calibrate")).toBe("failed");
    expect(tower.snapshot().calibrated).not.toEqual({ state: "known", calibrated: true });
    expect(lines.at(-1)).toMatchObject({ level: "error", code: "tower-command-failed" });
    expect(lines.at(-1)?.message).not.toBe("");

    await connect();
    const failures = () => lines.filter((line) => line.code === "tower-command-failed").length;
    const before = failures();
    seams.write = "throw";
    expect(await run("tower.calibrate")).toBe("failed");
    expect(failures()).toBeGreaterThan(before);
    expect(tower.snapshot().calibrated).not.toEqual({ state: "known", calibrated: true });
  });

  it("frames only the north face at all 24 SDK addresses, then clears every light", async () => {
    await connect();
    expect(await run("tower.calibrate")).toBe("ok");
    for (const style of ["on", "breathe", "off"] as const) {
      expect(await run("lighting.set", sideLights(style))).toBe("ok");
      const lights = tower.lights();
      expect(lights?.size).toBe(24);
      for (const side of ["north", "east", "south", "west"] as const) {
        for (const level of ["top", "middle", "bottom"]) {
          expect(lights?.get(`doorway/${level}/${side}`)).toBe(side === "north" ? style : "off");
        }
        const corner = mapSideToCorner(side);
        const edge = corner === "northeast" || corner === "northwest" ? style : "off";
        expect(lights?.get(`ledge/${corner}`)).toBe(edge);
        for (const level of ["top", "bottom"])
          expect(lights?.get(`base/${level}/${side}`)).toBe(edge);
      }
    }
    expect(lines.filter((line) => line.level === "error")).toEqual([]);
    expect(seams.submits.map((row) => row.capabilityId)).toEqual([
      "lighting.set",
      "lighting.set",
      "lighting.set",
    ]);
  });

  it("reports a rejected light sequence as failed and logs why", async () => {
    await connect();

    expect(await run("lighting.sequence", { sequence: "no-such-sequence" })).toBe("failed");

    expect(logged()).toEqual([
      {
        level: "error",
        code: "tower-command-failed",
        message: "Tower command lighting.sequence rejected: The parameters are not valid.",
      },
    ]);
    expect(seams.submits).toHaveLength(1);
  });

  it.each([
    ["throw", "failed: The write broke."],
    ["hang", "timed-out: The library did not finish within 5 s. Nothing was sent again."],
  ] as const)(
    "reports a command whose write %ss as failed, and sends it once",
    async (write, end) => {
      await connect();
      seams.write = write;

      expect(await run("lighting.all-on")).toBe("failed");

      expect(logged()).toEqual([
        {
          level: "error",
          code: "tower-command-failed",
          message: `Tower command lighting.all-on ${end}`,
        },
      ]);
      expect(seams.submits).toHaveLength(1);
    },
  );

  it.each(["lighting.all-on", "lighting.all-off"])(
    "reports a written %s the tower never answers as ok, with a warning",
    async (capabilityId) => {
      await connect();
      // All-off only writes when a light is on.
      expect(await run("lighting.all-on")).toBe("ok");
      seams.submits.length = 0;
      seams.write = "drop";

      expect(await run(capabilityId)).toBe("ok");

      expect(logged()).toEqual([
        {
          level: "warn",
          code: "tower-command-unanswered",
          message: expect.stringContaining(`Tower command ${capabilityId} indeterminate: `),
        },
      ]);
      expect(seams.submits).toHaveLength(1);
    },
  );

  it("reports an all-off that had nothing to write as ok, without a warning", async () => {
    await connect();
    // The library writes every all-off today, so the case is made by having it send nothing.
    const skipped = vi.spyOn(UltimateDarkTower.prototype, "allLightsOff").mockResolvedValue();

    expect(await run("lighting.all-off")).toBe("ok");

    expect(skipped).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual([]);
    skipped.mockRestore();
  });

  it("still reports a drum turn the tower never answers as failed", async () => {
    await connect();
    expect(await run("tower.calibrate")).toBe("ok");
    seams.submits.length = 0;
    seams.write = "drop";

    expect(await run("mechanics.rotate-drum", { drumIndex: 0, position: 1 })).toBe("failed");

    expect(logged()).toEqual([
      {
        level: "error",
        code: "tower-command-failed",
        message: expect.stringContaining("no state back within 30 s"),
      },
    ]);
    expect(seams.submits).toHaveLength(1);
  });

  it("gives each command of a burst its own id and its own outcome", async () => {
    await connect();

    const results = await settled(
      Promise.all([
        tower.runCapability("lighting.all-on", {}, log),
        tower.runCapability("lighting.sequence", { sequence: "no-such-sequence" }, log),
        tower.runCapability("lighting.all-off", {}, log),
      ]),
    );

    expect(results).toEqual(["ok", "failed", "ok"]);
    expect(new Set(seams.submits.map((request) => request.commandId)).size).toBe(3);
  });
});

describe("one pressed sound on the controlled adapter", () => {
  it.each([
    ["pass", "ok"],
    ["throw", "failed"],
    ["drop", "unanswered"],
    ["hang", "unanswered"],
  ] as const)("a %s write yields %s without reporting a lost link", async (write, result) => {
    await connect();
    seams.write = write;
    if (!tower.runSound) throw new Error("Missing sound port");
    expect(await settled(tower.runSound(95, 2, () => true, log))).toBe(result);
    expect(tower.snapshot().connection).toBe("connected");
    expect(seams.submits.map((s) => s.capabilityId)).toEqual(["sound.play-stateful"]);
    expect(logged().some((l) => l.code === "tower-lost")).toBe(false);
    expect(
      logged().some(
        (l) =>
          l.message.includes("Result #95@2") && l.message.includes("link=connected->connected"),
      ),
    ).toBe(true);
  });

  it("a disconnected adapter reports the loss independently of the failed opening sound", async () => {
    await settled(tower.close());
    tower = createBloodtowerTower({ mock: true, log });
    await connect();
    seams.write = "drop";
    if (!tower.runSound) throw new Error("Missing sound port");
    const result = tower.runSound(95, 1, () => true, log);
    await vi.advanceTimersByTimeAsync(500);
    expect(
      await tower.playClip(
        "sound.play-stateful",
        { soundIndex: 1, volume: 1 },
        () => undefined,
        log,
      ),
    ).toBe("not-ready");
    expect(await tower.runCapability("lighting.all-off", {}, log)).toBe("failed");
    seams.dropConnection?.();
    expect(await settled(result)).toBe("failed");
    expect(tower.snapshot().connection).not.toBe("connected");
    expect(logged().map((l) => l.code)).toEqual(
      expect.arrayContaining(["tower-lost", "tower-command-failed", "tower-clip-busy"]),
    );
    expect(seams.submits).toHaveLength(1);
  });
});
