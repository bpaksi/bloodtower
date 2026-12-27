import { join } from "node:path";
import type { RuntimeAsset, RuntimePack } from "@dark-tower/pack-core";
import type { StageBeatView } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import type { ShellState } from "../../engine/loops/session/state.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { readCompiledPack } from "../pack/runtime.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { hasPictures, type MadeBeat, roomAfter, roomView, stageKeeps } from "./stageRoom.ts";
import { boardOf, goOn, startDayOne, table } from "./tableKit.ts";

/* The room the heroes stand in, kept on the TV while a Listen or a battle has the stage (#1409). */

const picture = { id: "p", track: "picture", ref: "bd", startMs: 0, durationMs: 900 };
const bed = { id: "b", track: "ambience", ref: "wind", startMs: 0, durationMs: 900 };
const manifest = {
  id: "test",
  assets: {
    seen: { type: "timeline", durationMs: 900, clips: [picture, bed] },
    heard: { type: "timeline", durationMs: 900, clips: [bed] },
    leads: {
      type: "timeline",
      durationMs: 900,
      clips: [bed],
      ending: { kind: "go-to", beat: "seen" },
    },
  },
} as unknown as RuntimePack;

const stateIn = (...loops: string[]) =>
  ({ loops: { stack: loops.map((loopId) => ({ loopId, local: {} })) } }) as unknown as ShellState;
const inFight = (state: ShellState) => state.loops.stack.some((row) => row.loopId === "battle");
const TOMB = stateIn("game", "tomb");
const TOMB_FIGHT = stateIn("game", "tomb", "battle");
const TOWER = stateIn("game", "tower");
const TOWER_FIGHT = stateIn("game", "tower", "battle");
const ROAD_FIGHT = stateIn("game", "battle");
const ROAD = stateIn("game");

let seq = 0;
const made = (beat: string, timeline: string | null = "seen", phase?: string): MadeBeat => {
  seq += 1;
  const view = {
    seq,
    packId: "test",
    beat,
    ref: timeline,
    context: phase ? { phase } : {},
    picks: { assets: {}, characters: {} },
  } as unknown as StageBeatView;
  return { view, timeline };
};
const unbound = (beat: string): MadeBeat => made(beat, null);

const walk = (...steps: [ShellState, ...MadeBeat[]][]) =>
  steps.reduce<ReturnType<typeof roomAfter>>(
    (room, [state, ...beats]) => roomAfter(room, beats, manifest, state, 0),
    null,
  );

describe("the room a crawl stands in", () => {
  it("is the last room beat with a picture, its own or one its ending leads to", () => {
    expect(hasPictures(manifest, "seen")).toBe(true);
    expect(hasPictures(manifest, "leads")).toBe(true);
    expect(hasPictures(manifest, "heard")).toBe(false);
    expect(walk([TOMB, made("dungeon.trap", "seen", "pit")])).toMatchObject({
      beat: "dungeon.trap",
      ref: "seen",
      phase: "pit",
    });
  });

  it("stays through a Listen and a battle, and through a boss's arrival with no picture", () => {
    const room = walk(
      [TOMB, made("dungeon.corridor")],
      [TOMB, made("dungeon.listen.danger", "heard")],
      [TOMB_FIGHT, unbound("boss.reveal"), made("battle.start")],
      [TOMB, unbound("battle.victory")],
    );
    expect(room?.beat).toBe("dungeon.corridor");
  });

  it("stays the Warden's arrival when he comes back wounded, in a phase with no beat", () => {
    const back = made("boss.reveal", null, "2");
    expect(
      walk([TOWER, made("tower.warden.arrive")], [TOWER_FIGHT, back, made("battle.start")])?.beat,
    ).toBe("tower.warden.arrive");
  });

  it("goes when the next room has no picture, so no room wears another's", () => {
    const corridor = made("dungeon.corridor");
    expect(walk([TOMB, corridor], [TOMB, unbound("dungeon.threshold")])).toBeNull();
    expect(walk([TOMB, corridor], [TOMB, made("dungeon.threshold", "heard")])).toBeNull();
    expect(walk([TOWER, made("tower.door")], [TOWER, unbound("tower.stairs")])).toBeNull();
    expect(
      walk([TOWER_FIGHT, made("boss.reveal")], [TOWER_FIGHT, unbound("boss.phase_change")]),
    ).toBeNull();
  });

  it("goes when the party leaves, also in a step that makes no beat", () => {
    expect(walk([TOMB, made("dungeon.corridor")], [ROAD])).toBeNull();
    expect(walk([ROAD_FIGHT, made("battle.start")], [ROAD])).toBeNull();
  });

  it("is a battle's own beat on the road, and never in a crawl", () => {
    expect(walk([ROAD_FIGHT, made("battle.start")])?.beat).toBe("battle.start");
    expect(walk([TOMB_FIGHT, made("battle.start")])).toBeNull();
  });

  it("at the Tower's first door is the level's, or the approach when the level has none", () => {
    const approach = made("finale.approach");
    expect(walk([TOWER, approach, made("tower.door", "seen", "basement")])).toMatchObject({
      beat: "tower.door",
      phase: "basement",
    });
    expect(walk([TOWER, approach, unbound("tower.door")])?.beat).toBe("finale.approach");
    // The next door is not the approach any more.
    expect(walk([TOWER, approach], [TOWER, unbound("tower.door")])).toBeNull();
  });

  it("tells a page how long ago it began", () => {
    const room = roomAfter(null, [made("tower.shrine")], manifest, TOWER, 1_000);
    if (!room) throw new Error("There is no room.");
    expect(roomView(room, 3_500)).toMatchObject({ clock: { elapsedMs: 2_500 } });
    expect(roomView(room, 3_500)).not.toHaveProperty("atMs");
  });
});

describe("which beat of a step has the stage", () => {
  const lastOf = (...beats: MadeBeat[]) =>
    beats.reduce<MadeBeat | null>((on, next) => (stageKeeps(on, next) ? on : next), null)?.view
      .beat;

  it("is the last one, but never one that plays nothing over one that plays", () => {
    expect(lastOf(made("day.dawn"), made("space.arrive"))).toBe("space.arrive");
    expect(lastOf(made("battle.victory"), unbound("boss.defeat"))).toBe("battle.victory");
    expect(lastOf(unbound("finale.approach"), unbound("tower.door"))).toBe("tower.door");
  });

  it("keeps the approach over the first door, and a boss's timeline over the battle's beat", () => {
    expect(lastOf(made("finale.approach"), made("tower.door"))).toBe("finale.approach");
    expect(lastOf(unbound("finale.approach"), made("tower.door"))).toBe("tower.door");
    expect(lastOf(made("finale.approach"), made("tower.stairs"))).toBe("tower.stairs");
    expect(lastOf(made("boss.reveal"), made("battle.start"))).toBe("boss.reveal");
    const spoken = { ...made("boss.reveal"), timeline: null };
    expect(lastOf(spoken, made("battle.start"))).toBe("battle.start");
  });
});

const catalog = loadStoryCatalog(FIXTURE_PACKS_DIR);

/** A table that fights on the road on day 1, in a story with a picture for it. */
const roadFight = () => {
  const { pack } = readCompiledPack(join(FIXTURE_PACKS_DIR, "test"), "test");
  if (!pack) throw new Error("The fixture did not compile.");
  const clip = { id: "p", track: "picture", ref: "foe.level-1", startMs: 0, durationMs: 900 };
  const assets = {
    ...pack.manifest.assets,
    "t.fight": { type: "timeline", durationMs: 900, clips: [clip] },
  } as unknown as Record<string, RuntimeAsset>;
  const story = [{ id: "t-fight", beat: "battle.start", scope: {}, pool: { refs: ["t.fight"] } }];
  const manifest = {
    ...pack.manifest,
    assets,
    beats: { story, base: [] },
  } as unknown as RuntimePack;
  return table({
    allowTestSeed: true,
    playContent: catalog.defaultPlay as NonNullable<typeof catalog.defaultPlay>,
    packs: () => [{ ...pack, manifest }],
  });
};

describe("the room at the table", () => {
  it("is on the TV in the fight, and gone after a quit and a Continue into the same fight", async () => {
    const own = roadFight();
    const session = await own.boot(catalog.stories);
    const seat = await startDayOne(session);
    await session.applyTestSeed("~test-event:foes~test-at:N-the-tundra");
    const fighting = () => inFight(session.state());
    for (let guard = 0; guard < 20 && !fighting(); guard += 1) {
      // The chapter card and the day's moves each have a wait of their own.
      const [wait] = own.timers;
      if (wait) {
        own.timers.delete(wait);
        wait.fire();
        await session.whenIdle();
        continue;
      }
      const open = session.state().offered.filter((offer) => offer.open);
      const row =
        open.find((offer) => offer.promptId.endsWith("--fight")) ??
        open.find((offer) => offer.actionId === "end-turn");
      if (!row) throw new Error("Nothing is on offer before the fight.");
      await seat.act(row.promptId, row.actionId);
    }
    expect(boardOf(session).stageRoom).toMatchObject({ beat: "battle.start", ref: "t.fight" });

    await seat.act("menu-quit", "quit-story");
    expect(session.state().screen).toBe("session");
    expect(boardOf(session).stageRoom).toBeUndefined();

    const again = await own.boot(catalog.stories);
    await goOn(again);
    expect(inFight(again.state())).toBe(true);
    expect(boardOf(again).stageRoom).toBeUndefined();
  });
});
