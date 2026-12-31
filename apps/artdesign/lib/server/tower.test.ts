// Connecting the Tower from ArtDesign (#1339), on the practice Tower only.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createBeatLights,
  createClipLane,
  createMockTower,
  createStateStore,
  createTowerRecords,
  createTowerSession,
  RadioHeldError,
  type TowerLog,
} from "@dark-tower/tower/runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TOWER_SETTINGS, type TowerView, towerWords } from "../tower-view.ts";
import { CLOSE_MS, createTowerDesk, holdExit, readTowerSettings } from "./tower.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "tower-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function start(options: { fail?: "not-found"; held?: string; broken?: boolean } = {}) {
  const mock = createMockTower({
    timings: { connectMs: 5, calibrationMs: 20 },
    ...(options.fail ? { failConnect: options.fail } : {}),
  });
  const seen: TowerView[] = [];
  const open = vi.fn(async (log: TowerLog) => {
    if (options.broken) throw new Error("no native file");
    const session = createTowerSession({
      createAdapter: () => mock.adapter,
      ...(options.held
        ? { lock: { take: () => Promise.reject(new RadioHeldError(options.held, 1)) } }
        : {}),
    });
    const lane = createClipLane({
      session,
      records: createTowerRecords(createStateStore()),
      clientId: "test",
    });
    return { session, lights: createBeatLights({ tower: lane, log }) };
  });
  const desk = createTowerDesk({ root, practice: true, settings: TOWER_SETTINGS, open });
  const end = vi.fn();
  desk.watch("one", (view) => seen.push(view), end);
  const until = (step: TowerView["step"]) =>
    vi.waitFor(() => expect(desk.view().step).toBe(step), { timeout: 3000, interval: 5 });
  return { mock, desk, seen, open, end, until, steps: () => seen.map(({ step }) => step) };
}

it("loads nothing and touches nothing until Connect, which calibrates once", async () => {
  const { desk, open, until, steps } = start();
  expect(steps()).toEqual(["off"]);
  expect(open).not.toHaveBeenCalled();
  await desk.connect();
  await expect(desk.connect()).rejects.toMatchObject({ code: "GF_TOWER" });
  await until("ready");
  expect([...new Set(steps())]).toEqual(["off", "connecting", "calibrating", "ready"]);
  expect(steps().filter((step) => step === "calibrating")).toHaveLength(1);
  await desk.disconnect();
  expect(desk.view()).toMatchObject({ step: "off" });
  await desk.connect();
  await until("ready");
  expect(open).toHaveBeenCalledTimes(1);
});

it("says what went wrong, and leaves a lost Tower alone", async () => {
  const missing = start({ fail: "not-found" });
  await missing.desk.connect();
  await missing.until("off");
  expect(missing.desk.view().problem).toMatchObject({
    code: "tower-not-found",
    fix: expect.stringContaining("Switch the tower on"),
  });

  const { mock, desk, until, steps } = start();
  await desk.connect();
  await until("ready");
  mock.dropConnection();
  await until("off");
  expect(desk.view().problem?.code).toBe("unexpected-disconnect");
  await new Promise((done) => setTimeout(done, 60));
  expect(steps().at(-1)).toBe("off");
});

it("goes on saying a Tower it could not let go of is still held (#1507)", async () => {
  const { mock, desk, until } = start();
  await desk.connect();
  await until("ready");
  mock.adapter.disconnect = () => new Promise<void>(() => {});
  mock.adapter.cleanup = () => new Promise<void>(() => {});
  await desk.disconnect();
  expect(desk.view()).toMatchObject({
    step: "off",
    problem: {
      code: "connect-failed",
      message: "The tower did not let go of the last connection.",
      fix: expect.stringContaining("restart"),
    },
  });
}, 15_000);

it("names the program that has the Tower", async () => {
  const { desk, until } = start({ held: "Bloodtower" });
  await desk.connect();
  await until("off");
  expect(desk.view().problem).toMatchObject({
    code: "tower-held",
    message: "Bloodtower has the Tower.",
  });
});

it("tells why the Bluetooth library did not load, and may be asked again", async () => {
  const { desk, open, until } = start({ broken: true });
  await desk.connect();
  await until("off");
  expect(desk.view().problem?.message).toContain("no native file");
  await desk.connect();
  await until("off");
  expect(open).toHaveBeenCalledTimes(2);
});

it("does not calibrate after a Disconnect during the wait", async () => {
  const { desk, steps } = start();
  await desk.connect();
  await desk.disconnect();
  await new Promise((done) => setTimeout(done, 80));
  expect(desk.view().step).toBe("off");
  expect(steps()).not.toContain("calibrating");
});

it("keeps the delay and the volume on this computer", async () => {
  const { desk, seen } = start();
  await desk.set({ delayMs: 120 });
  await Promise.all([desk.set({ volume: 1 }), desk.set({ delayMs: 130 })]);
  expect(seen.at(-1)?.settings).toEqual({ delayMs: 130, volume: 1 });
  expect(await readTowerSettings(root)).toEqual({ delayMs: 130, volume: 1 });
  for (const wrong of [{ delayMs: 501 }, { delayMs: -10 }, { volume: 4 }, { volume: 1.5 }])
    await expect(desk.set(wrong)).rejects.toMatchObject({ code: "GF_BAD_REQUEST" });
  expect(JSON.parse(await readFile(join(root, "tower.json"), "utf8"))).toEqual({
    delayMs: 130,
    volume: 1,
  });
});

it("starts settings it cannot read again, and logs it", async () => {
  expect(await readTowerSettings(root)).toEqual(TOWER_SETTINGS);
  expect(console.error).not.toHaveBeenCalled();
  for (const text of ["{", "null", '{"delayMs":9000,"volume":1}']) {
    await writeFile(join(root, "tower.json"), text);
    expect(await readTowerSettings(root)).toEqual(TOWER_SETTINGS);
  }
  expect(console.error).toHaveBeenCalledTimes(3);
});

it("lets go of the Tower before it ends the windows' streams", async () => {
  const { mock, desk, end, until } = start();
  await desk.connect();
  await until("ready");
  end.mockImplementation(() => expect(mock.adapter.isConnected()).toBe(false));
  await desk.close();
  expect(end).toHaveBeenCalledTimes(1);
  await expect(desk.connect()).rejects.toMatchObject({ code: "GF_TOWER" });
  // An open window connects again by itself. Kept, its stream would stop ArtDesign from closing.
  const again = vi.fn();
  desk.watch("one", () => {}, again);
  expect(again).toHaveBeenCalledTimes(1);
});

it("lets the program exit only once the Tower is let go, with or without a window", async () => {
  const exit = vi.fn();
  const program = { exit: exit as unknown as NodeJS.Process["exit"] };
  let closed = () => {};
  holdExit(new Promise<void>((done) => (closed = done)), program);
  program.exit(130);
  await new Promise((done) => setTimeout(done, 20));
  expect(exit).not.toHaveBeenCalled();
  closed();
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(130));
  // Closed before Next asks: nothing is in the way any more.
  holdExit(Promise.resolve(), program);
  await new Promise((done) => setTimeout(done, 0));
  program.exit(143);
  expect(exit).toHaveBeenLastCalledWith(143);
  expect(exit).toHaveBeenCalledTimes(2);
});

it("puts the state in words", () => {
  const view: TowerView = {
    step: "connecting",
    since: 1000,
    settings: TOWER_SETTINGS,
    practice: false,
    playing: null,
  };
  expect(towerWords(view, 5400)).toBe("Connecting, 4 s");
  expect(towerWords({ ...view, step: "ready" }, 5400)).toBe("Connected");
  expect(towerWords({ ...view, step: "ready", practice: true }, 5400)).toBe("Practice Tower");
});

it("gives `pnpm dev` longer than the Tower needs, where Next would stop it after 100 ms", async () => {
  const { scripts } = JSON.parse(await readFile("package.json", "utf8"));
  const [, wait] = /^NEXT_EXIT_TIMEOUT_MS=(\d+) next dev/.exec(scripts.dev) ?? [];
  expect(Number(wait)).toBeGreaterThan(CLOSE_MS);
});
