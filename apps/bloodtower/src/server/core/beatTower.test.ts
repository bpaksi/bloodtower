import { join } from "node:path";
import type { RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";
import { type LightName, type LightStyle, namedLights } from "@dark-tower/tower/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { type CompiledPack, readCompiledPack } from "../pack/runtime.ts";
import { stepClock } from "../timing/clock.ts";
import type { BloodtowerTower } from "../tower/host.ts";
import type { CoreSession } from "./session.ts";
import { boardOf, type Seat, startDayOne, table } from "./tableKit.ts";

// The whole table with beats that play the Tower (#1325): a refresh, Stop for tonight, Continue,
// Done for tonight, a lost Tower and a Reconnect, each with a clip still to come.

const clip = (id: string, ref: string, startMs: number) => ({
  id,
  track: "tower",
  ref,
  startMs,
  durationMs: 4_000,
});

const packWith = (beats: string[]): CompiledPack => {
  const { pack } = readCompiledPack(join(FIXTURE_PACKS_DIR, "test"), "test");
  if (!pack) throw new Error("The fixture did not compile.");
  const assets = {
    ...pack.manifest.assets,
    "t.bell": { type: "atomic", kind: "tower_cue", tower: { kind: "sound", sound: 7 } },
    "t.lit": {
      type: "atomic",
      kind: "tower_cue",
      tower: {
        kind: "lights",
        lights: { doorway: [{ position: "north", level: "top", style: "on" }] },
      },
    },
    "t.beat": {
      type: "timeline",
      durationMs: 10_000,
      clips: [clip("lit", "t.lit", 1_000), clip("bell", "t.bell", 3_000)],
    },
  } as unknown as Record<string, RuntimeAsset>;
  const story = beats.map((beat) => ({
    id: `t-${beat.replaceAll(".", "-")}`,
    beat,
    scope: {},
    pool: { refs: ["t.beat"] },
  }));
  const manifest = {
    ...pack.manifest,
    assets,
    beats: { story, base: [] },
  } as unknown as RuntimePack;
  return { ...pack, manifest };
};

let clock: ReturnType<typeof stepClock>;
let timers: { at: number; fire: () => void }[];
let commands: string[];
let lights: Map<LightName, LightStyle>;
/** A beat's clip is with the Tower until this is let go. */
let hold: Promise<void> | undefined;

const recorded = (base: BloodtowerTower): BloodtowerTower => {
  const note = (id: string, params: Record<string, unknown>) => {
    commands.push(id === "sound.play-stateful" ? `sound ${params.soundIndex}` : id);
    if (id === "lighting.set") {
      for (const [name, style] of namedLights(params)) lights.set(name, style);
    }
    if (id === "lighting.all-off") lights.clear();
  };
  const now = () =>
    new Map<LightName, LightStyle>([
      ["doorway/top/north", lights.get("doorway/top/north") ?? "off"],
    ]);
  return {
    ...base,
    lights: now,
    runCapability: (id, params, log) => {
      note(id, params);
      return base.runCapability(id, params, log);
    },
    playClip: async (id, params, gate, log) => {
      const why = gate(now());
      if (why !== undefined) return why;
      note(id, params);
      await hold;
      return base.runCapability(id, params, log);
    },
  };
};

const open = (beats = ["space.arrive"]) => {
  const pack = packWith(beats);
  return table(
    {
      clock,
      packs: () => [pack],
      stageTimer: (fire, ms) => {
        const row = { at: clock.monoMs() + ms, fire };
        timers.push(row);
        return () => {
          const at = timers.indexOf(row);
          if (at >= 0) timers.splice(at, 1);
        };
      },
    },
    recorded,
  );
};

const settle = async (session: CoreSession) => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
  await session.whenIdle();
};
const pass = async (session: CoreSession, ms: number) => {
  const until = clock.monoMs() + ms;
  for (;;) {
    await settle(session);
    const next = timers.filter((row) => row.at <= until).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers.splice(timers.indexOf(next), 1);
    clock.advance(Math.max(0, next.at - clock.monoMs()));
    next.fire();
  }
  clock.advance(until - clock.monoMs());
  await settle(session);
};

const press = async (session: CoreSession, seat: Seat, actionId: string) => {
  const row = session.state().offered.find((offer) => offer.open && offer.actionId === actionId);
  if (!row)
    throw new Error(`${actionId} is not on offer: ${JSON.stringify(session.state().offered)}`);
  await seat.act(row.promptId, row.actionId);
};

/** In play on day 1. The first group has walked, so its beat is on the TV with nothing of it sent. */
const atBeat = async (own = open(), tower = true) => {
  const session = await own.boot();
  const seat = await startDayOne(session, tower);
  while (await own.endWait(session));
  await press(session, seat, "walk");
  const stage = boardOf(session).stage;
  if (!stage) throw new Error("No beat is on the TV.");
  session.stageMoment("started", stage.seq);
  commands.length = 0;
  return { session, seat, stage, own };
};

const toDayTwo = async (own: ReturnType<typeof open>, session: CoreSession, seat: Seat) => {
  for (let guard = 0; guard < 60 && (session.state().play?.dayNumber ?? 0) < 2; guard += 1) {
    if (await own.endWait(session)) continue;
    const row = session.state().offered.find((offer) => offer.open);
    if (!row) throw new Error("Nothing is on offer at night.");
    await seat.act(row.promptId, row.actionId);
  }
};

beforeEach(() => {
  clock = stepClock();
  timers = [];
  commands = [];
  hold = undefined;
  lights = new Map();
});

describe("a beat with Tower clips, at the table (#1325)", () => {
  it("plays once, whatever pages open or say, and tells a new page how long ago it began", async () => {
    const { session, stage } = await atBeat();
    expect(boardOf(session).stage?.clock).toEqual({ elapsedMs: 0 });
    await pass(session, 2_000);
    expect(boardOf(session).stage?.clock).toEqual({ elapsedMs: 2_000 });
    session.stageMoment("started", stage.seq);
    await pass(session, 20_000);
    expect(commands).toEqual(["lighting.set", "sound 7", "lighting.set"]);
    expect(lights.get("doorway/top/north")).toBe("off");
  });

  it("Stop for tonight puts the lights back; the restart and Continue play nothing", async () => {
    const own = open();
    const { session, seat } = await atBeat(own);
    await pass(session, 1_500);
    expect(lights.get("doorway/top/north")).toBe("on");
    await seat.act("menu-quit", "quit-story");
    expect(session.state().screen).toBe("session");
    await pass(session, 20_000);
    expect(commands).toEqual(["lighting.set", "lighting.set"]);
    commands.length = 0;
    await press(session, seat, "continue");
    await pass(session, 20_000);
    expect(commands.filter((id) => id.startsWith("lighting.set") || id === "sound 7")).toEqual([]);
  });

  it("a lost Tower ends the list, and a Reconnect does not pick it up", async () => {
    const { session, seat, own } = await atBeat();
    await pass(session, 1_500);
    commands.length = 0;
    own.towers.at(-1)?.loseConnection();
    await settle(session);
    expect(session.state().pause?.cause).toBe("tower-lost");
    await pass(session, 500);
    await press(session, seat, "reconnect");
    await seat.act("tower-calibrate", "tower-calibrate");
    await seat.act("tower-facing-light", "tower-light-side");
    await seat.act("tower-facing-N", "tower-facing");
    await pass(session, 20_000);
    expect(commands).not.toContain("sound 7");
  });

  it("with no Tower the beat goes on and nothing is sent", async () => {
    const { session } = await atBeat(open(), false);
    await pass(session, 5_000);
    expect(commands).toEqual([]);
    expect(boardOf(session).stage?.clock).toEqual({ elapsedMs: 5_000 });
  });

  it("the day's own cue waits for the beat's clip that is with the Tower", async () => {
    const { session, seat, own } = await atBeat();
    let free = () => {};
    hold = new Promise((resolve) => {
      free = resolve;
    });
    await pass(session, 1_000);
    expect(commands).toEqual(["lighting.set"]);
    const night = (async () => {
      await own.dropTonight(session, seat);
      await toDayTwo(own, session, seat);
    })();
    await vi.waitFor(() => expect(session.state().play?.dayNumber).toBe(2));
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    expect(commands).toEqual(["lighting.set"]);
    free();
    await night;
    expect(commands).toContain("sound 1");
  });

  it("the end of the night leaves nothing to come (Done for tonight, a closing host)", async () => {
    const { session } = await atBeat();
    await session.cancelDisconnects();
    await pass(session, 20_000);
    expect(commands).toEqual([]);
  });

  it("a dawn with its own clip leaves the day's cue out, and one without plays it", async () => {
    for (const beats of [["space.arrive"], ["day.dawn"]]) {
      const own = open(beats);
      const session = await own.boot();
      const seat = await startDayOne(session, true);
      await own.dropTonight(session, seat);
      commands.length = 0;
      await toDayTwo(own, session, seat);
      expect(session.state().play?.dayNumber).toBe(2);
      expect(boardOf(session).stage?.beat).toBe("day.dawn");
      expect(commands.filter((id) => id === "sound 1")).toHaveLength(
        beats[0] === "day.dawn" ? 0 : 1,
      );
    }
  });

  it("a flag names the beat, how far in it was, and that it had ended (#1344)", async () => {
    const { session } = await atBeat();
    await pass(session, 4_200);
    expect(session.flagged()).toEqual({
      story: { id: "test", version: expect.any(String) },
      beat: { name: "space.arrive", ref: "t.beat", ms: 4_200, elapsedMs: 4_200, ended: false },
    });
    await pass(session, 20_000);
    expect(session.flagged().beat).toMatchObject({ ended: true });
  });
});
