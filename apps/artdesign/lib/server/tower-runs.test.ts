// A beat on the Tower (#1339): the practice Tower, the real library and the real command lane. What
// may still be sent, and that the lights come back however a beat ends.
import {
  createBeatLights,
  createClipLane,
  createMockTower,
  createStateStore,
  createTowerRecords,
  createTowerSession,
} from "@dark-tower/tower/runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TOWER_SETTINGS } from "../tower-view.ts";
import { createTowerDesk, type TowerDesk } from "./tower.ts";
import { BACK_MS, SILENT_MS } from "./tower-runs.ts";

let mock: ReturnType<typeof createMockTower>;
let desk: TowerDesk;
let leave: () => void;
/** What the lane was given and did not leave out, with when. */
let sent: { at: number; id: string }[];
let from: number;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mock = createMockTower();
  sent = [];
  desk = createTowerDesk({
    root: "/nowhere",
    practice: true,
    settings: TOWER_SETTINGS,
    open: async (log) => {
      const session = createTowerSession({ createAdapter: () => mock.adapter });
      const lane = createClipLane({
        session,
        records: createTowerRecords(createStateStore()),
        clientId: "test",
      });
      const tower: Pick<typeof lane, "lights" | "playClip"> = {
        lights: lane.lights,
        playClip: (id, params, gate, to) =>
          lane.playClip(
            id,
            params,
            (lights) => {
              const why = gate(lights);
              if (why === undefined) sent.push({ at: Date.now() - from, id });
              return why;
            },
            to,
          ),
      };
      return { session, lights: createBeatLights({ tower, log }) };
    },
  });
  leave = desk.watch("one", () => {});
  desk.watch("two", () => {});
  await desk.connect();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(desk.view().step).toBe("ready");
  from = Date.now();
});
afterEach(async () => {
  const closing = desk.close();
  await vi.advanceTimersByTimeAsync(5_000);
  await closing;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const LIT = {
  capabilityId: "lighting.set",
  params: { doorway: [{ level: "top", position: "north", style: "flicker" }] },
};
const LEDGE = {
  capabilityId: "lighting.set",
  params: { ledge: [{ position: "northeast", style: "on" }] },
};
const SOUND = { capabilityId: "sound.play-stateful", params: { soundIndex: 74, volume: 2 } };
/** The bytes of the lights as the Tower holds them. */
const lights = () => [...mock.heldState().slice(3, 15)].reduce((sum, byte) => sum + byte, 0);
const ids = () => sent.map(({ id }) => id);
const say = () =>
  vi.mocked(console.warn).mock.calls.length + vi.mocked(console.error).mock.calls.length;

const light = async (window = "one", run = 1) => {
  desk.runs.play(window, run);
  desk.runs.send(window, run, "lights", LIT, Date.now());
  await wait(500);
  expect(lights()).toBeGreaterThan(0);
};

it("sends each clip once, and puts the lights back at the end", async () => {
  await light();
  desk.runs.send("one", 1, "wolves", SOUND, Date.now());
  await wait(600);
  desk.runs.restore("one", 1);
  await wait(600);
  expect(lights()).toBe(0);
  desk.runs.rest("one", 1);
  await wait(3000);
  expect(ids()).toEqual(["lighting.set", "sound.play-stateful", "lighting.set"]);
  expect(desk.view().playing).toBeNull();
  expect(say()).toBe(0);
});

it("sends a last sound that waits for the Tower before the beat's end rests it", async () => {
  await light();
  desk.runs.restore("one", 1);
  desk.runs.send("one", 1, "wolves", SOUND, Date.now());
  desk.runs.finish("one", 1);
  await wait(3000);
  expect(ids()).toEqual(["lighting.set", "lighting.set", "sound.play-stateful"]);
  expect(desk.view().playing).toBeNull();
  // An old end leaves a newer Play alone.
  desk.runs.play("one", 2);
  desk.runs.finish("one", 1);
  await wait(100);
  expect(desk.view().playing).toEqual({ window: "one", run: 2, kind: "beat" });
});

it("puts the lights back on a pause, a new Play, another window, a closed one and a Disconnect", async () => {
  const ways: [string, (run: number) => void, number][] = [
    ["rest", (run) => desk.runs.rest("one", run), 600],
    ["a new Play", (run) => desk.runs.play("one", run + 1), 600],
    ["another window", () => desk.runs.play("two", 1), 600],
    ["silence", () => {}, SILENT_MS + 600],
    ["a closed window", () => leave(), BACK_MS + 600],
  ];
  for (const [index, [name, stop, ms]] of ways.entries()) {
    const run = index * 2 + 1;
    await light("one", run);
    stop(run);
    await wait(ms);
    expect(lights(), name).toBe(0);
  }
});

it("lets the lights go back before a Disconnect", async () => {
  await light();
  const gone = desk.disconnect();
  expect(desk.view().step).toBe("disconnecting");
  // Nothing begins any more.
  desk.runs.play("two", 1);
  await wait(3000);
  await gone;
  expect(ids()).toEqual(["lighting.set", "lighting.set"]);
  expect(lights()).toBe(0);
  expect(desk.view()).toMatchObject({ step: "off", playing: null });
});

it("sends nothing of a run that is over, however the words arrive", async () => {
  // Its rest came before its Play.
  desk.runs.rest("one", 1);
  desk.runs.play("one", 1);
  desk.runs.send("one", 1, "lights", LIT, Date.now());
  // Its rest came while the clip waited for another.
  desk.runs.play("one", 2);
  desk.runs.send("one", 2, "wolves", SOUND, Date.now());
  desk.runs.send("one", 2, "lights", LIT, Date.now());
  desk.runs.rest("one", 2);
  desk.runs.send("one", 2, "late", LIT, Date.now());
  await wait(3000);
  expect(ids().filter((id) => id === "lighting.set")).toEqual([]);
  expect(lights()).toBe(0);
  expect(say()).toBe(0);
});

it("puts back a light whose writing was under way when the run ended", async () => {
  desk.runs.play("one", 1);
  desk.runs.send("one", 1, "lights", LIT, Date.now());
  await wait(10);
  desk.runs.rest("one", 1);
  await wait(3000);
  expect(ids()).toEqual(["lighting.set", "lighting.set"]);
  expect(lights()).toBe(0);
});

it("leaves the newer run alone when a rest for an older one comes late", async () => {
  desk.runs.play("one", 1);
  await light("one", 2);
  desk.runs.rest("one", 1);
  await wait(1000);
  expect(lights()).toBeGreaterThan(0);
  expect(desk.view().playing).toEqual({ window: "one", run: 2, kind: "beat" });
  expect(() => desk.runs.play("one", 2)).toThrow("old one");
});

it("keeps a window that says it is there, and one whose stream comes back", async () => {
  await light();
  for (let second = 0; second < 8; second += 1) {
    await wait(1000);
    desk.runs.alive("one", 1);
  }
  leave();
  await wait(BACK_MS - 500);
  desk.runs.alive("one", 1);
  desk.watch("one", () => {});
  await wait(1000);
  desk.runs.alive("one", 1);
  await wait(1000);
  expect(lights()).toBeGreaterThan(0);
  expect(desk.view().playing?.run).toBe(1);
});

it("leaves out a clip that is a second late, and says so until the next Play", async () => {
  desk.runs.play("one", 1);
  desk.runs.send("one", 1, "wolves", SOUND, Date.now() - 1_100);
  desk.runs.send("one", 1, "nearly", SOUND, Date.now() - 900);
  await wait(500);
  expect(ids()).toEqual(["sound.play-stateful"]);
  expect(desk.view().trouble).toMatchObject({ code: "tower-late" });
  desk.runs.missed("one", 1, "crows");
  expect(desk.view().trouble?.message).toContain("crows");
  desk.runs.rest("one", 1);
  expect(desk.view().trouble).toBeDefined();
  desk.runs.play("one", 2);
  expect(desk.view().trouble).toBeUndefined();
});

it("takes nothing but lights and sounds the Tower knows", () => {
  desk.runs.play("one", 1);
  for (const command of [
    { capabilityId: "lighting.all-off", params: {} },
    { capabilityId: "mechanics.rotate-drum", params: { drumIndex: 0, position: "north" } },
    { capabilityId: "seals.break", params: {} },
    { capabilityId: "sound.play-stateful", params: { soundIndex: 999, volume: 2 } },
    { capabilityId: "lighting.set", params: { bytes: [1, 2] } },
    null,
  ])
    expect(() => desk.runs.send("one", 1, "x", command, Date.now())).toThrow();
  expect(sent).toEqual([]);
});

it("ends the beat of a lost Tower, and a new connection starts dark and quiet", async () => {
  await light();
  mock.dropConnection();
  await wait(3000);
  expect(desk.view()).toMatchObject({ step: "off", playing: null });
  desk.runs.send("one", 1, "ledge", LEDGE, Date.now());
  sent = [];
  await desk.connect();
  await wait(10_000);
  expect(desk.view().step).toBe("ready");
  expect(sent).toEqual([]);
});

it("flashes for the delay test and goes dark again each time", async () => {
  desk.runs.play("one", 1);
  desk.runs.flash("one", 1, Date.now());
  await wait(200);
  expect(lights()).toBeGreaterThan(0);
  await wait(1500);
  expect(lights()).toBe(0);
  desk.runs.flash("one", 1, Date.now());
  await wait(100);
  desk.runs.rest("one", 1);
  await wait(2000);
  expect(lights()).toBe(0);
});

it("logs the full-screen window's problem and tells the desk", () => {
  desk.stage("one", "GF_STAGE", "A picture is gone.");
  expect(desk.view().stage).toMatchObject({ window: "one", message: "A picture is gone." });
  expect(console.error).toHaveBeenCalledTimes(1);
});

const tries = async (run: number, command: unknown = LIT, window = "one") => {
  const asked = desk.runs.tryOut(window, run, "a light", command).catch((error: Error) => error);
  await wait(700);
  const end = await asked;
  return end instanceof Error ? end.message : end;
};
const ROTATION = { capabilityId: "lighting.sequence", params: { sequence: "rotationAllDrums" } };

it("tries one light or sound with one command each, and says when the Tower took it", async () => {
  expect(await tries(1)).toBe("sent");
  expect(desk.view().playing).toEqual({ window: "one", run: 1, kind: "try" });
  // The old light goes back in the same command, and a sound leaves the light alone.
  expect(await tries(1, LEDGE)).toBe("sent");
  const lit = lights();
  expect(await tries(1, SOUND)).toBe("sent");
  expect(lights()).toBe(lit);
  expect(ids()).toEqual(["lighting.set", "lighting.set", "sound.play-stateful"]);
  expect(await tries(1, ROTATION)).toBe("sent");
  expect(await tries(1)).toBe("sent");
  expect(sent).toHaveLength(5);
  // It stays lit for as long as its window says that it is there.
  for (let second = 0; second < 8; second += 1) {
    desk.runs.alive("one", 1);
    await wait(1000);
  }
  expect(sent).toHaveLength(5);
  desk.runs.rest("one", 1);
  await wait(3000);
  expect(lights()).toBe(0);
  expect(desk.view().playing).toBeNull();
});

it("sends nothing for a Try with no Tower, and says why", async () => {
  await desk.disconnect().catch(() => {});
  await wait(3000);
  sent = [];
  expect(await tries(1)).toBe("No Tower is connected.");
  expect(sent).toEqual([]);
  await expect(desk.runs.tryOut("one", 2, "x", { capabilityId: "seals.break" })).rejects.toThrow(
    "cannot ask that",
  );
});

it("says so when the Tower goes while a Try waits its turn", async () => {
  await tries(1);
  const asked = desk.runs.tryOut("one", 1, "a light", LEDGE).catch((error: Error) => error.message);
  mock.dropConnection();
  await wait(3000);
  expect(await asked).toBe("The Tower is no longer connected.");
  expect(ids()).toEqual(["lighting.set"]);
});

it("leaves a playing beat alone, here and in another window", async () => {
  await light();
  expect(await tries(2)).toBe("A beat is playing.");
  expect(await tries(1, LIT, "two")).toBe("A beat is playing.");
  expect(desk.view().playing).toEqual({ window: "one", run: 1, kind: "beat" });
  expect(sent).toHaveLength(1);
  // And a beat takes the Tower from a Try.
  desk.runs.rest("one", 1);
  await wait(1000);
  expect(await tries(2, LEDGE)).toBe("sent");
  desk.runs.play("two", 1);
  await wait(1000);
  expect(lights()).toBe(0);
  expect(desk.view().playing).toEqual({ window: "two", run: 1, kind: "beat" });
});

it("lets the newest window try, and the first one again after it", async () => {
  expect(await tries(1)).toBe("sent");
  const first = lights();
  expect(await tries(1, LEDGE, "two")).toBe("sent");
  // The first window's light went back, and its run is over: it says so and sends nothing.
  expect(ids()).toEqual(["lighting.set", "lighting.set", "lighting.set"]);
  expect(await tries(1)).toBe("ended");
  expect(sent).toHaveLength(3);
  expect(desk.view().playing?.window).toBe("two");
  expect(await tries(2)).toBe("sent");
  expect(lights()).toBe(first);
  expect(desk.view().playing).toEqual({ window: "one", run: 2, kind: "try" });
});
