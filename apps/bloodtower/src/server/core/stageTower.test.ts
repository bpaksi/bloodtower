import type { RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";
import { type LightName, type LightStyle, namedLights } from "@dark-tower/tower/runtime";
import { beforeEach, describe, expect, it } from "vitest";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { TOWER_DISCONNECTED, TOWER_READY } from "../../engine/loops/session/tower.ts";
import type { HostLogger } from "../log/hostLog.ts";
import { createStageTower, START_WAIT_MS, type StageTower } from "./stageTower.ts";

// The list of a beat's Tower clips, with a clock the test moves and a Tower that only remembers.

const north = (style: LightStyle) => ({
  doorway: [{ position: "north" as const, level: "top" as const, style }],
});
const east = (style: LightStyle) => ({
  doorway: [{ position: "east" as const, level: "top" as const, style }],
});
const cue = (tower: object): RuntimeAsset =>
  ({ type: "atomic", kind: "tower_cue", tower }) as never;
const clip = (id: string, ref: string, startMs: number, durationMs = 1_000) => ({
  id,
  track: "tower",
  ref,
  startMs,
  durationMs,
});
const beat = (durationMs: number, clips: object[], ending?: object): RuntimeAsset =>
  ({ type: "timeline", durationMs, clips, ...(ending ? { ending } : {}) }) as never;

const assets: Record<string, RuntimeAsset> = {
  bell: cue({ kind: "sound", sound: 7 }),
  "north-on": cue({ kind: "lights", lights: north("on") }),
  "north-off": cue({ kind: "lights", lights: north("off") }),
  "east-on": cue({ kind: "lights", lights: east("on") }),
  drums: cue({ kind: "drums", top: "north" }),
  turn: cue({ kind: "lights", sequence: "rotationAllDrums" }),
  "some-bell": { type: "pool", refs: ["bell"], mode: "shuffle-bag", replace: false } as never,
  still: beat(6_000, [clip("s", "some-bell", 2_000), clip("l", "north-on", 2_000, 1_500)]),
  silent: beat(6_000, []),
};

let clock: number;
let timers: { at: number; fire: () => void }[];
let state: ShellState;
let snapshot = TOWER_READY;
let game: string | null;
let lights: Map<LightName, LightStyle> | undefined;
let sent: string[];
let logged: string[];
/** The lane is held by another command until this is let go. */
let hold: Promise<void> | undefined;
let stage: StageTower;
let tvDelay: number;

const log = {
  debug: (code: string) => logged.push(`debug ${code}`),
  info: (code: string) => logged.push(`info ${code}`),
  warn: (code: string) => logged.push(`warn ${code}`),
  error: (code: string, message: string) => logged.push(`error ${code} ${message}`),
} as unknown as HostLogger;

const idle = async () => {
  for (let turn = 0; turn < 40; turn += 1) await Promise.resolve();
};
/** Moves the clock, firing each timer at its own time. */
const pass = async (ms: number) => {
  const until = clock + ms;
  for (;;) {
    await idle();
    const next = timers.filter((row) => row.at <= until).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers.splice(timers.indexOf(next), 1);
    clock = Math.max(clock, next.at);
    next.fire();
  }
  clock = until;
  await idle();
};

const says = (capabilityId: string, params: Record<string, unknown>): string => {
  if (capabilityId === "lighting.set") {
    return [...namedLights(params)].map(([name, style]) => `${name}=${style}`).join(" ");
  }
  if (capabilityId === "sound.play-stateful") return `sound ${params.soundIndex}@${params.volume}`;
  return capabilityId === "lighting.sequence" ? String(params.sequence) : capabilityId;
};

let failNext = false;
beforeEach(() => {
  clock = 0;
  timers = [];
  sent = [];
  logged = [];
  hold = undefined;
  failNext = false;
  tvDelay = 0;
  snapshot = TOWER_READY;
  game = "game-1";
  lights = new Map(
    ["north", "east", "south", "west"].map((side) => [`doorway/top/${side}`, "off"] as const),
  );
  state = {
    towerLinked: true,
    towerWithout: false,
    towerChoice: "with",
    enter: null,
    reconnect: null,
    pause: null,
    facing: { kingdom: "N", confirmed: true },
    tower: TOWER_READY,
    keptVolume: 1,
    screen: "play",
    sessionEnded: false,
  } as unknown as ShellState;
  stage = createStageTower({
    tower: {
      snapshot: () => snapshot,
      lights: () => lights && new Map(lights),
      playClip: async (capabilityId, params, gate) => {
        await hold;
        const why = gate(lights && new Map(lights));
        if (why !== undefined) return why;
        sent.push(`${clock} ${says(capabilityId, params)}`);
        if (failNext) {
          failNext = false;
          return "failed";
        }
        if (capabilityId === "lighting.set") {
          for (const [name, style] of namedLights(params)) lights?.set(name, style);
        }
        if (capabilityId === "lighting.all-off") {
          for (const name of lights?.keys() ?? []) lights?.set(name, "off");
        }
        return "ok";
      },
    },
    state: () => state,
    gameId: () => game,
    delayMs: () => tvDelay,
    now: () => clock,
    log,
    timer: (fire, ms) => {
      const row = { at: clock + ms, fire };
      timers.push(row);
      return () => {
        const at = timers.indexOf(row);
        if (at >= 0) timers.splice(at, 1);
      };
    },
  });
});

let seq = 0;
const begin = (timeline: string | null, name = "travel.enter", made: string[] = [name]) => {
  seq += 1;
  stage.begin(
    {
      seq,
      beat: name,
      timeline,
      manifest: { id: "test", assets } as unknown as RuntimePack,
      picks: { "some-bell": "bell" },
    },
    made,
  );
  return seq;
};
const play = (timeline: string, name?: string, made?: string[]) =>
  stage.started(begin(timeline, name, made));

const step = (change: Partial<ShellState>, calls = false) => {
  const before = state;
  state = { ...state, ...change };
  stage.afterStep(before, state, calls);
};

describe("a beat's Tower clips (#1325)", () => {
  it("sends each once at its time, at the kept volume, and puts the lights back", async () => {
    play("still");
    await pass(1_999);
    expect(sent).toEqual([]);
    await pass(20_000);
    expect(sent).toEqual([
      "2000 sound 7@1",
      "2000 doorway/top/north=on",
      "3500 doorway/top/north=off",
    ]);
    expect(logged.filter((line) => !line.startsWith("debug"))).toEqual([]);
  });

  it("takes only the TV's first word for the beat that is on", async () => {
    const own = begin("still");
    stage.started(own + 1);
    await pass(1_000);
    stage.started(own);
    await pass(1_000);
    stage.started(own);
    await pass(10_000);
    expect(sent[0]).toBe("3000 sound 7@1");
    expect(sent).toHaveLength(3);
  });

  it("starts by itself when no TV says a word", async () => {
    begin("still");
    await pass(START_WAIT_MS + 1_999);
    expect(sent).toEqual([]);
    await pass(1);
    expect(sent).toHaveLength(2);
  });

  it("holds every clip back by the TV delay, and counts a late one from there", async () => {
    tvDelay = 500;
    play("still");
    await pass(10_000);
    expect(sent.map((line) => line.split(" ")[0])).toEqual(["2500", "2500", "4000"]);
  });

  it.each([
    ["1.1 s after its own time is 0.6 s after the delayed one: sent", 3_100, 2],
    ["1.1 s after the delayed time: left out", 3_600, 0],
  ])("with a TV delay, %s", async (_name, freeAt, count) => {
    tvDelay = 500;
    play("still");
    await pass(2_490);
    let free = () => {};
    hold = new Promise((resolve) => {
      free = resolve;
    });
    await pass(freeAt - 2_490);
    expect(sent).toEqual([]);
    hold = undefined;
    free();
    await pass(300);
    expect(sent).toHaveLength(count);
    expect(logged.includes("warn stage-tower-late")).toBe(count === 0);
  });

  it("leaves a clip out when the lane was held for more than a second, and says so", async () => {
    play("still");
    await pass(1_990);
    let free = () => {};
    hold = new Promise((resolve) => {
      free = resolve;
    });
    await pass(1_200);
    hold = undefined;
    free();
    await pass(10_000);
    expect(sent).toEqual([]);
    expect(logged).toContain("warn stage-tower-late");
  });

  it("sends no command that changes no light: the Tower would answer it only after 30 s", async () => {
    assets.same = beat(5_000, [clip("a", "north-off", 500), clip("b", "north-on", 1_600)]);
    lights?.set("doorway/top/north", "on");
    assets.twice = beat(5_000, [clip("b", "north-on", 500)]);
    play("twice");
    await pass(6_000);
    expect(sent).toEqual([]);
    lights?.set("doorway/top/north", "off");
    play("same");
    await pass(6_000);
    expect(sent.map((line) => line.split(" ")[1])).toEqual([
      "doorway/top/north=on",
      "doorway/top/north=off",
    ]);
  });

  it("gives the lights of one clip back in the command of the next", async () => {
    lights?.set("doorway/top/north", "breathe");
    assets.two = beat(5_000, [clip("a", "north-on", 0, 1_000), clip("b", "east-on", 1_000, 1_000)]);
    play("two");
    await pass(6_000);
    expect(sent).toEqual([
      "0 doorway/top/north=on",
      "1000 doorway/top/north=breathe doorway/top/east=on",
      "2000 doorway/top/east=off",
    ]);
  });

  it("puts back only what still shows what the beat set", async () => {
    play("still");
    await pass(2_500);
    lights?.set("doorway/top/north", "flicker");
    await pass(10_000);
    expect(sent).toHaveLength(2);
  });

  it("with the lights unknown it sends, and turns off only what it lit", async () => {
    lights = undefined;
    play("still");
    await pass(10_000);
    expect(sent.slice(1)).toEqual(["2000 doorway/top/north=on", "3500 doorway/top/north=off"]);
  });

  it("puts a sequence that stays lit out, then lights what was on", async () => {
    lights?.set("doorway/top/west", "on");
    assets.turning = beat(5_000, [clip("a", "turn", 100, 900)]);
    play("turning");
    await pass(6_000);
    expect(sent).toEqual([
      "100 rotationAllDrums",
      "1000 lighting.all-off",
      "1000 doorway/top/west=on",
    ]);
  });

  it("moves no drum, and says at debug level that it did not", async () => {
    assets.moving = beat(5_000, [clip("a", "drums", 100)]);
    play("moving");
    await pass(6_000);
    expect(sent).toEqual([]);
    expect(logged).toEqual(["debug stage-tower-drums"]);
  });

  it("plays each beat an ending leads to once, also round a loop", async () => {
    assets.first = beat(1_000, [clip("a", "bell", 500)], { kind: "go-to", beat: "second" });
    assets.second = beat(1_000, [clip("a", "bell", 200)], { kind: "loop" });
    play("first");
    await pass(30_000);
    expect(sent).toEqual(["500 sound 7@1", "1200 sound 7@1"]);
    expect(stage.now()).toMatchObject({ ref: "second", ended: false });
  });

  it("tries nothing again after a failure, and still puts the lights back", async () => {
    play("still");
    await pass(1_990);
    failNext = true;
    await pass(10_000);
    expect(sent.filter((line) => line.includes("sound"))).toHaveLength(1);
  });
});

describe("what ends the list", () => {
  const lit = async () => {
    play("still");
    await pass(2_100);
    sent.length = 0;
  };
  const back = ["2100 doorway/top/north=off"];

  it("a new beat: the lights come back before anything of it", async () => {
    await lit();
    play("still");
    await stage.settled();
    expect(sent).toEqual(back);
  });

  it("leaving the game: quit, or a game that finished by itself and went to the stats", async () => {
    await lit();
    step({ screen: "session" });
    await pass(10_000);
    expect(sent).toEqual(back);
  });

  it("another game", async () => {
    await lit();
    game = "game-2";
    step({});
    await pass(10_000);
    expect(sent).toEqual(back);
  });

  it("other stories", async () => {
    await lit();
    stage.clear();
    await pass(10_000);
    expect(sent).toEqual(back);
    expect(stage.now()).toBeNull();
  });

  it("a lost Tower, and going on without it: nothing is sent, also when it is back", async () => {
    await lit();
    snapshot = TOWER_DISCONNECTED;
    step({ tower: TOWER_DISCONNECTED, pause: { cause: "tower-lost" } });
    await pass(100);
    snapshot = TOWER_READY;
    step({ tower: TOWER_READY, pause: null });
    await pass(10_000);
    expect(sent).toEqual([]);
  });

  it("a connect or a calibration: the lights come back first, by the state before the step", async () => {
    await lit();
    step({ reconnect: { step: "calibrating" } as never }, true);
    await stage.settled();
    expect(sent).toEqual(back);
    await pass(10_000);
    expect(sent).toEqual(back);
  });

  it("Done for tonight and a closing host: not one command more", async () => {
    await lit();
    step({ sessionEnded: true, screen: "session-over" });
    await pass(10_000);
    play("still");
    await pass(10_000);
    expect(sent).toEqual([]);
  });

  it("a clip that falls due while the Tower is asked for something is left out", async () => {
    play("still");
    await pass(1_000);
    state = { ...state, reconnect: { step: "facing" } as never };
    await pass(10_000);
    expect(sent).toEqual([]);
    expect(logged).toContain("debug stage-tower-skip");
  });

  it("the clock runs on without the Tower, for a page that opens late and for a flag", async () => {
    play("still");
    step({ towerWithout: true });
    await pass(4_000);
    expect(stage.now()).toMatchObject({ elapsedMs: 4_000, ms: 4_000, ended: false });
    await pass(4_000);
    expect(stage.now()).toMatchObject({ ended: true });
  });
});

describe("one moment has one voice", () => {
  const horn = { capabilityId: "sound.play-stateful", beats: ["battle.start"] };
  const show = { capabilityId: "lighting.sequence", beats: ["boss.reveal", "battle.start"] };

  it("a cue is left out once for the beat with a clip, and plays for the next one", () => {
    play("still", "battle.start");
    expect(stage.leavesOut(horn)).toBe(true);
    expect(stage.leavesOut(show)).toBe(true);
    expect(stage.leavesOut(horn)).toBe(false);
    begin("silent", "battle.start");
    expect(stage.leavesOut(horn)).toBe(false);
  });

  it("only the beat that went to the TV counts", () => {
    begin("silent", "battle.start", ["boss.reveal", "battle.start"]);
    expect(stage.leavesOut(show)).toBe(false);
  });

  it("holds for a cue that comes some beats later, once a clip was heard", async () => {
    const late = { capabilityId: "lighting.sequence", beats: ["boss.phase_change"] };
    play("still", "boss.phase_change");
    await pass(3_000);
    play("silent", "battle.round");
    expect(stage.leavesOut(late)).toBe(true);
  });

  it("is given back when the next beat comes before any clip was sent", async () => {
    const late = { capabilityId: "lighting.sequence", beats: ["boss.phase_change"] };
    play("still", "boss.phase_change");
    await pass(1_000);
    play("silent", "battle.round");
    expect(stage.leavesOut(late)).toBe(false);
  });

  it("does not count drums, old words, a missing Tower, or a cue that names no beat", () => {
    assets.moving = beat(5_000, [clip("a", "drums", 100)]);
    play("moving", "battle.start");
    expect(stage.leavesOut(horn)).toBe(false);
    play("still", "battle.start");
    expect(stage.leavesOut({ capabilityId: "lighting.sequence" })).toBe(false);
    snapshot = TOWER_DISCONNECTED;
    expect(stage.leavesOut(horn)).toBe(false);
  });
});
