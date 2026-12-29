import { createRng } from "@dark-tower/rng";
import { describe, expect, it } from "vitest";
import type { PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import {
  again,
  atQuest,
  battleOf,
  commandsOf,
  endWait,
  enter,
  fight,
  giveAdvantage,
  localOf,
  nextBattle,
  offered,
  playOf,
  press,
  questsOf,
  reload,
  retreat,
  type Setup,
  send,
  setHp,
  type Table,
  viewOf,
} from "../quest/dungeonTestKit.ts";
import { type DungeonDef, ensureQuests } from "../quest/store.ts";
import type { CaveLocal } from "./loop.ts";
import { buildCave, CAVE_CHAMBERS, type CaveMap, distancesFrom } from "./map.ts";
import { type CaveRecord, caveRecordOf, territoryOf } from "./record.ts";

const cave = (
  extra: { behavior?: "predator" | "territorial"; foe?: string } = {},
  item: string | null = null,
): DungeonDef => ({
  id: "den",
  chapter: 2,
  item,
  type: "cave",
  config: {
    type: "cave",
    behavior: extra.behavior ?? "predator",
    ...(extra.foe ? { foe: extra.foe } : {}),
  },
});

/** A ring of six: chamber 3 is across from the entrance. */
const RING: CaveMap = {
  chambers: Array.from({ length: 6 }, (_, at) => ({
    x: 10 + at * 15,
    y: 30,
    links: [(at + 1) % 6, (at + 5) % 6].sort((a, b) => a - b),
  })),
  lair: 3,
};

const kept =
  (change: Partial<CaveRecord> = {}) =>
  (play: PlayState): void => {
    const state: CaveRecord = {
      seed: "den",
      map: structuredClone(RING),
      level: 2,
      creature: 3,
      trail: [],
      seen: [0],
      standing: null,
      moves: 0,
      battles: 0,
      ...change,
    };
    ensureQuests(play).dungeons = { den: { type: "cave", state } };
  };

const effects = (play: PlayState) => {
  ensureQuests(play).dungeonEffects = {
    den: {
      done: [{ kind: "set-flag", flag: "den-done" }],
      left: [{ kind: "set-flag", flag: "den-left" }],
      failed: [{ kind: "set-flag", flag: "den-failed" }],
    },
  };
};

const at = (change: Partial<CaveRecord> = {}, setup: Setup = {}, def = cave()): Table =>
  enter(
    atQuest(def, {
      ...setup,
      set: (play) => {
        kept(change)(play);
        effects(play);
        setup.set?.(play);
      },
    }),
  );

const local = (table: Table) => localOf<CaveLocal>(table, "cave")!;
const record = (table: Table) => caveRecordOf(playOf(table), "den")!;
const scene = (table: Table) => viewOf(table)!.cave!;
const stance = (table: Table) => battleOf(table)?.battle.stance;
/** The TV's beat passes and the battle begins. */
const meet = (table: Table) => endWait(table);
const flags = (table: Table) => questsOf(table).flags;

describe("cave passages (MEC-027, DEC-603, DEC-605)", () => {
  it.each(["short", "standard", "long"] as const)("holds its rules for every %s seed", (length) => {
    const [low, high] = CAVE_CHAMBERS[length];
    for (let seed = 0; seed < 300; seed += 1) {
      const map = buildCave(createRng(`map-${length}-${seed}`), length);
      expect(map.chambers.length).toBeGreaterThanOrEqual(low);
      expect(map.chambers.length).toBeLessThanOrEqual(high);
      const passages = map.chambers.reduce((sum, c) => sum + c.links.length, 0) / 2;
      // One loop: as many passages as chambers.
      expect(passages).toBe(map.chambers.length);
      expect(map.chambers[0]!.links.length).toBeLessThanOrEqual(2);
      for (const chamber of map.chambers) expect(chamber.links.length).toBeLessThanOrEqual(3);
      const far = distancesFrom(map, 0);
      expect(far.every(Number.isFinite)).toBe(true);
      expect(far[map.lair]).toBeGreaterThanOrEqual(2);
    }
  });

  it("leaves room for every chamber's label on the TV's longest caves", () => {
    for (let seed = 0; seed < 2000; seed += 1) {
      const { chambers } = buildCave(createRng(`room-${seed}`), "long");
      // A label is about 16 by 12 of the drawing's 100 by 64.
      const crowded = chambers.some((a, i) =>
        chambers.some((b, j) => j > i && Math.abs(a.x - b.x) < 15 && Math.abs(a.y - b.y) < 12),
      );
      expect(crowded, `room-${seed}`).toBe(false);
    }
  });

  it("does not always give the lair the same number", () => {
    const lairs = new Set(
      Array.from(
        { length: 40 },
        (_, seed) => buildCave(createRng(`lair-${seed}`), "standard").lair,
      ),
    );
    expect(lairs.size).toBeGreaterThan(2);
  });

  it("builds the same cave from the same seed, once", () => {
    const first = enter(atQuest(cave()));
    const second = enter(atQuest(cave()));
    expect(record(second).map).toEqual(record(first).map);
    expect(record(first).creature).toBe(record(first).map.lair);
  });
});

describe("the hunt (MEC-027)", () => {
  it("opens at the entrance with no Scent and the three choices and Leave", () => {
    const table = at();
    expect(local(table)).toMatchObject({ at: 0, scent: 0 });
    expect(scene(table)).toMatchObject({ view: "cave", scent: 0, sign: null, near: false });
    expect(scene(table).advance.map((way) => way.number)).toEqual([2, 6]);
    expect(scene(table).chambers.some((chamber) => chamber.creature)).toBe(false);
  });

  it("brings a predator one chamber closer each round, and it strikes first", () => {
    let table = press(at(), "--track");
    expect(record(table).creature).toBe(2);
    expect(local(table).scent).toBe(1);
    table = press(table, "--track");
    expect(record(table).creature).toBe(1);
    expect(record(table).trail).toEqual([3, 2]);
    expect(scene(table).near).toBe(true);
    table = press(table, "--track");
    expect(local(table).step).toMatchObject({ kind: "found", strike: "on-guard" });
    expect(scene(table).strike).toBe("on-guard");
    table = meet(table);
    expect(stance(table)).toBe("on-guard");
    expect(battleOf(table)?.place).toBe("The Cave");
    expect(battleOf(table)?.battle.foe.level).toBe(3);
  });

  it("is an even fight when the party walks into it", () => {
    const table = meet(press(at({ creature: 1 }), "--advance--1"));
    expect(stance(table)).toBe("none");
  });

  it("lets the party strike first on a creature that came to the bait, full Scent or not", () => {
    let table = press(at(), "--lure");
    expect(local(table).scent).toBe(2);
    table = press(press(table, "--lure"), "--lure");
    expect(local(table).scent).toBe(6);
    expect(local(table).step).toMatchObject({ kind: "found", strike: "bold" });
    expect(stance(meet(table))).toBe("bold");
  });

  it("finds the party when the Scent is full, so no chase goes on for ever", () => {
    let table = at({}, {}, cave({ behavior: "territorial" }));
    for (let round = 0; round < 5; round += 1) {
      table = press(table, "--track");
      expect(territoryOf(RING)).toContain(record(table).creature);
    }
    table = press(table, "--track");
    expect(local(table).scent).toBe(6);
    expect(record(table).creature).toBe(0);
    expect(local(table).step).toMatchObject({ kind: "found", strike: "on-guard" });
  });

  it("comes for the party on a territorial creature's ground, and goes home when lured off it", () => {
    const def = cave({ behavior: "territorial" });
    let table = at({ creature: 2, seen: [0] }, {}, def);
    // Lured off its ground, then it heads back toward the lair.
    table = press(table, "--lure");
    expect(record(table).creature).toBe(1);
    table = press(table, "--track");
    expect(record(table).creature).toBe(2);
  });

  it("Track names the passage, and a Beast Advantage the chamber and the next move", () => {
    const plain = press(at(), "--track");
    expect(scene(plain).sign).toEqual({ toward: 2, creature: null, next: null });
    expect(scene(plain).chambers.some((chamber) => chamber.creature || chamber.next)).toBe(false);

    const beast = press(at({}, { set: giveAdvantage }), "--track");
    expect(scene(beast).sign).toEqual({ toward: 2, creature: 3, next: 2 });
    const marked = scene(beast).chambers.filter((chamber) => chamber.creature || chamber.next);
    // Both are drawn though neither was stood in or beside one that was.
    expect(marked.map((chamber) => [chamber.number, chamber.known])).toEqual([
      [2, "opening"],
      [3, "marked"],
    ]);
    expect(sheetAdvantages(beast)).toHaveLength(1);
    expect(scene(press(beast, "--advance--5")).sign).toBeNull();
  });
});

describe("the Beast's next move (MEC-027)", () => {
  const habit = cave({ behavior: "territorial" });

  it("is where a territorial creature then goes, round after round, for many seeds", () => {
    for (let seed = 0; seed < 20; seed += 1) {
      let table = at({ seed: `den-${seed}`, creature: 2 }, { set: giveAdvantage }, habit);
      table = press(table, "--track");
      // Three more rounds stay short of a full Scent; the party never moves.
      for (let round = 0; round < 3 && local(table).step.kind === "cave"; round += 1) {
        const shown = scene(table).sign!.next;
        table = press(table, "--track");
        expect(record(table).creature + 1).toBe(shown);
      }
    }
  });

  it("is the party's chamber once the Scent is one short of full", () => {
    let table = at({ creature: 3 }, { set: giveAdvantage }, habit);
    for (let round = 0; round < 5; round += 1) table = press(table, "--track");
    expect(local(table).scent).toBe(5);
    expect(scene(table).sign!.next).toBe(1);
    expect(record(press(table, "--track")).creature).toBe(0);
  });
});

describe("the cave's presses are kept and refused aloud", () => {
  const saved = (table: Table) =>
    table.effects.filter((effect) => effect.kind === "checkpoint-write");

  it("writes a checkpoint for a press", () => {
    const table = at();
    table.state.activeGameId = "game-1";
    const next = press(table, "--track");
    expect(saved(next)).toHaveLength(1);
    expect(saved(press(next, "--leave"))).toHaveLength(1);
  });

  it("reports a press the loop refuses", () => {
    const table = at();
    // The offer stands while the hit points it needs are lost.
    const sheet = heroSheet(ensureClock(playOf(table)), "hero-a");
    const { hp: _, ...rest } = sheet;
    setHeroSheet(playOf(table), "hero-a", rest);
    const refused = press(table, "--track");
    expect(refused.effects).toContainEqual(
      expect.objectContaining({ kind: "press-error", code: "invalid-state" }),
    );
    expect(local(refused).scent).toBe(0);
  });
});

const sheetAdvantages = (table: Table) =>
  heroSheet(ensureClock(playOf(table)), "hero-a").advantages ?? [];

describe("how a hunt ends (MEC-027, DEC-151)", () => {
  const meetIt = (change: Partial<CaveRecord> = {}, setup: Setup = {}, def = cave()) =>
    press(at({ creature: 1, ...change }, setup, def), "--advance--1");

  it("is done when the creature falls, and a hero takes the prize", () => {
    let table = meet(nextBattle(meetIt({}, {}, cave({}, "signet")), 1, [true]));
    table = fight(table);
    expect(scene(table)).toMatchObject({ view: "pick", item: expect.any(String) });
    table = reload(table);
    table = press(table, "--pick--hero-a");
    expect(local(table)).toBeUndefined();
    expect(questsOf(table).done).toContain("den");
    expect(questsOf(table).items["hero-a"]).toContain("signet");
    expect(flags(table)).toEqual(["den-done"]);
  });

  it("is left on a retreat: the creature goes back to its lair and keeps its count", () => {
    const table = retreat(meet(meetIt()));
    expect(local(table)).toBeUndefined();
    expect(flags(table)).toEqual(["den-left"]);
    expect(record(table)).toMatchObject({ creature: 3, trail: [] });
    const standing = record(table).standing!;
    expect(standing.wounds).toBeGreaterThan(0);

    const next = again(table, cave(), {});
    const visit = enter(next);
    expect(local(visit)).toMatchObject({ scent: 0, at: 0 });
    const found = meet(press(press(press(visit, "--lure"), "--lure"), "--lure"));
    // The bait gives the party first strike, which takes one more.
    expect(battleOf(found)?.battle.foe.wounds).toBe(standing.wounds - 1);
    expect(battleOf(found)?.battle.foe.level).toBe(standing.level);
  });

  it("is failed when every hero falls", () => {
    const table = fight(
      meet(nextBattle(meetIt({}, { set: (play) => setHp(play, 1) }), 30, [false, false])),
    );
    expect(local(table)).toBeUndefined();
    expect(flags(table)).toEqual(["den-failed"]);
    expect(record(table).creature).toBe(3);
  });

  it("stops at once when a third corruption loses the game in the battle", () => {
    const table = fight(
      meet(
        nextBattle(
          meetIt(
            {},
            {
              set: (play) => {
                setHp(play, 1);
                const sheet = heroSheet(ensureClock(play), "hero-a");
                setHeroSheet(play, "hero-a", { ...sheet, corruptions: 2 });
              },
            },
          ),
          30,
          [false, false],
        ),
      ),
    );
    expect(ensureClock(playOf(table)).outcome).toMatchObject({ lost: true, reason: "corruption" });
    expect(flags(table)).toEqual([]);
  });

  it("is left by choice, with the cave kept, and never starts with it at the mouth", () => {
    const table = press(at({ creature: 3 }), "--leave");
    expect(flags(table)).toEqual(["den-left"]);
    ensureQuests(playOf(table)).dungeons!.den = {
      type: "cave",
      state: { ...record(table), creature: 0 },
    };
    const next = enter(again(table, cave()));
    expect(record(next).creature).toBe(3);
  });

  it("names a story's Beast as the foe", () => {
    const table = meet(meetIt({}, {}, cave({ foe: "old-mother" })));
    expect(battleOf(table)).toMatchObject({ foeName: "Old mother" });
    expect(battleOf(table)?.traits[0]).toBe("Beast");
  });
});

describe("the cave's presses, Continue and the Tower", () => {
  const unknownHp = (play: PlayState) => {
    const sheet = heroSheet(ensureClock(play), "hero-a");
    const { hp: _, ...rest } = sheet;
    setHeroSheet(play, "hero-a", rest);
  };

  it("offers only Leave while hit points are unknown", () => {
    const table = at({}, { set: unknownHp });
    expect(scene(table)).toMatchObject({ hpUnknown: true, track: null, lure: null, advance: [] });
    expect(scene(table).leave).not.toBeNull();
    expect(local(press(table, "--leave"))).toBeUndefined();
  });

  it("refuses a press it did not offer", () => {
    const table = at();
    const refused = send(table, `cave--${local(table).groupId}--0--advance--3`, "cave");
    expect(local(refused)).toMatchObject({ at: 0, scent: 0 });
    expect(record(refused).creature).toBe(3);
  });

  it("goes on from the found beat after Continue", () => {
    let table = press(at({ creature: 1 }), "--advance--1");
    table = reload(table);
    expect(local(table).step).toMatchObject({ kind: "found", waitDone: false });
    table = endWait(table);
    expect(stance(table)).toBe("none");
  });

  it("sends entry, footsteps and the Scent pulse, only with a Tower and never on Continue", () => {
    let table = enter(atQuest(cave({ behavior: "territorial" }), { tower: true, set: kept() }));
    expect(commandsOf(table)).toEqual([
      expect.objectContaining({ capabilityId: "sound.play-stateful" }),
    ]);
    expect(commandsOf(table)[0]!.params).toMatchObject({ soundIndex: 57 });
    expect(commandsOf(reload(table))).toEqual([]);
    table = press(table, "--lure");
    for (let round = 0; round < 2; round += 1) table = press(table, "--track");
    table = press(table, "--track");
    expect(local(table).scent).toBe(5);
    expect(commandsOf(table).map((c) => c.capabilityId)).toContain("lighting.sequence");

    const dark = enter(atQuest(cave(), { set: kept({ creature: 2 }) }));
    expect(commandsOf(dark)).toEqual([]);
    expect(commandsOf(press(dark, "--track"))).toEqual([]);
  });

  it("offers nothing while the battle runs", () => {
    const table = meet(press(at({ creature: 1 }), "--advance--1"));
    expect(offered(table, "--leave")).toBeUndefined();
    expect(scene(table).view).toBe("battle");
  });
});
