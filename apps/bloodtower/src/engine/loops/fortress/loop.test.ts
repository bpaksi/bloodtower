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
import { fortressLayout, fortressPaths, reachableOuter } from "./graph.ts";
import type { FortressLocal } from "./loop.ts";
import { benefitsAt, type FortressConfig, fortressRecordOf, keptWounds } from "./record.ts";

type Positions = FortressConfig["positions"];

/** tower(0) and yard(1) on the gate, stores(2) behind the yard, the Keep(3) behind both. */
const POSITIONS: Positions = [
  { id: "tower", role: "watchtower", joins: ["gate"] },
  { id: "yard", role: "barracks", joins: ["gate"], key: { flag: "yard-key" } },
  { id: "stores", role: "armory", joins: ["yard"], key: { item: "tomas-map" } },
  { id: "keep", role: "keep", joins: ["tower", "stores"] },
];

/** A gatehouse shuts the gate's way to the hall. */
const SHUT: Positions = [
  { id: "door", role: "gatehouse", joins: ["gate"], shuts: { from: "gate", to: "hall" } },
  { id: "hall", role: "infirmary", joins: ["gate"] },
  { id: "keep", role: "keep", joins: ["hall", "door"] },
];

const fortress = (
  positions: Positions = POSITIONS,
  extra: { commander?: string } = {},
  item: string | null = null,
): DungeonDef => ({
  id: "fort",
  chapter: 2,
  item,
  type: "fortress",
  config: { type: "fortress", positions, ...extra },
});

const config = (positions: Positions): FortressConfig => ({ type: "fortress", positions });

const effects = (play: PlayState) => {
  ensureQuests(play).dungeonEffects = {
    fort: {
      done: [{ kind: "set-flag", flag: "fort-done" }],
      left: [{ kind: "set-flag", flag: "fort-left" }],
      failed: [{ kind: "set-flag", flag: "fort-failed" }],
    },
  };
};

const at = (setup: Setup = {}, def = fortress()): Table =>
  enter(
    atQuest(def, {
      ...setup,
      set: (play) => {
        effects(play);
        setup.set?.(play);
      },
    }),
  );

const local = (table: Table) => localOf<FortressLocal>(table, "fortress")!;
const record = (table: Table) => fortressRecordOf(playOf(table), "fort")!;
const scene = (table: Table) => viewOf(table)!.fortress!;
const position = (table: Table, id: string) => scene(table).positions.find((p) => p.id === id)!;
const flags = (table: Table) => questsOf(table).flags.filter((f) => f.startsWith("fort-"));
const foe = (table: Table) => battleOf(table)!.battle.foe;
const flashes = (table: Table) =>
  commandsOf(table).filter((c) => c.capabilityId === "lighting.sequence").length;
/** Takes a position by assault, in one won round. */
const take = (table: Table, index: number) =>
  fight(nextBattle(press(table, `--assault--${index}`), 1, [true]));
const giveKeys = (play: PlayState) => {
  ensureQuests(play).flags.push("yard-key");
  ensureQuests(play).items["hero-a"] = ["tomas-map"];
};

describe("the fortress graph (MEC-029)", () => {
  it("reaches only what is joined to the gate or to a fallen position", () => {
    const fort = config(POSITIONS);
    expect(reachableOuter(fort, new Set())).toEqual(["tower", "yard"]);
    expect(reachableOuter(fort, new Set(["yard"]))).toEqual(["tower", "stores"]);
  });

  it("keeps a gatehouse's path shut until it falls", () => {
    const fort = config(SHUT);
    expect(reachableOuter(fort, new Set())).toEqual(["door"]);
    expect(fortressPaths(fort, new Set()).filter((p) => p.shut)).toEqual([
      { from: "gate", to: "hall", shut: true },
    ]);
    expect(reachableOuter(fort, new Set(["door"]))).toEqual(["hall"]);
  });

  it("stacks the standing benefits and leaves a position's own out, but for the Armory", () => {
    const fort = config([
      { id: "a", role: "barracks", joins: ["gate"] },
      { id: "b", role: "barracks", joins: ["gate"] },
      { id: "c", role: "armory", joins: ["gate"] },
      { id: "d", role: "watchtower", joins: ["gate"] },
      { id: "keep", role: "keep", joins: ["gate"] },
    ]);
    expect(benefitsAt(fort, {}, "keep")).toEqual({
      firstStrike: true,
      bonusWounds: 2,
      spellCutLess: 1,
    });
    expect(benefitsAt(fort, {}, "a").bonusWounds).toBe(1);
    expect(benefitsAt(fort, {}, "c").spellCutLess).toBe(1);
    expect(benefitsAt(fort, {}, "d").firstStrike).toBe(false);
    expect(benefitsAt(fort, { a: "key", c: "assault" }, "keep")).toEqual({
      firstStrike: true,
      bonusWounds: 1,
      spellCutLess: 0,
    });
  });

  it("takes from a kept foe only the Barracks bonus that has since fallen", () => {
    const kept = { level: 2, wounds: 1, bonus: 1 };
    expect(keptWounds(kept, 1)).toBe(1);
    expect(keptWounds(kept, 0)).toBe(1);
    expect(keptWounds({ level: 2, wounds: 5, bonus: 2 }, 0)).toBe(3);
    expect(keptWounds({ level: 2 }, 0)).toBeUndefined();
    expect(keptWounds(undefined, 1)).toBeUndefined();
  });

  it("draws the Keep past every other position, one place each", () => {
    const layout = fortressLayout(config(SHUT));
    expect(layout.spots.gate!.column).toBe(0);
    expect(layout.spots.keep!.column).toBe(layout.columns - 1);
    const places = Object.values(layout.spots).map((s) => `${s.column}:${s.row}`);
    expect(new Set(places).size).toBe(places.length);
  });
});

describe("the assault (MEC-029)", () => {
  it("shows the whole graph and its benefits from entry", () => {
    const table = at();
    expect(scene(table).positions.map((p) => [p.id, p.state])).toEqual([
      ["tower", "standing"],
      ["yard", "standing"],
      ["stores", "standing"],
      ["keep", "standing"],
    ]);
    expect(position(table, "yard").benefit).toMatch(/1 more head/);
    expect(position(table, "keep").benefit).toBeNull();
    expect(position(table, "tower").assault).not.toBeNull();
    expect(position(table, "stores").assault).toBeNull();
    expect(scene(table).rush).not.toBeNull();
  });

  it("puts every standing benefit on the commander", () => {
    const table = press(at(), "--rush");
    const battle = battleOf(table)!;
    expect(battle.place).toBe("The Fortress");
    // The quest's foe is level 1 here: the commander is one up.
    expect(foe(table).level).toBe(2);
    expect(battle.battle.stance).toBe("on-guard");
    expect(foe(table).wounds).toBe(battle.foeStart);
  });

  it("removes a benefit as its position falls", () => {
    const all = press(at(), "--rush");
    let table = at({ set: giveKeys });
    table = endWait(press(table, "--key--1"));
    table = endWait(press(table, "--key--2"));
    table = press(table, "--rush");
    expect(battleOf(table)!.foeStart).toBe(battleOf(all)!.foeStart - 1);
    expect(battleOf(table)!.battle.tuning.spellCut.lightning).toBe(
      battleOf(all)!.battle.tuning.spellCut.lightning + 1,
    );
  });

  it("takes a position by assault, and it stays fallen on the next visit", () => {
    let table = take(at(), 0);
    expect(local(table).step).toMatchObject({ kind: "banner", position: "tower" });
    expect(scene(table)).toMatchObject({ view: "banner", fallen: "tower" });
    table = reload(table);
    expect(commandsOf(table)).toEqual([]);
    table = endWait(table);
    expect(local(table).step).toMatchObject({ kind: "fortress" });
    expect(position(table, "tower")).toMatchObject({ state: "assault", benefit: null });
    table = press(table, "--leave");
    expect(flags(table)).toEqual(["fort-left"]);
    const next = enter(again(table, fortress()));
    expect(position(next, "tower").state).toBe("assault");
    expect(battleOf(press(next, "--rush"))!.battle.stance).toBe("none");
  });

  it("opens with a flag or an item it keeps, and shows which", () => {
    let table = at({ set: giveKeys });
    table = press(table, "--key--2");
    expect(position(table, "stores").state).toBe("key");
    expect(questsOf(table).items["hero-a"]).toContain("tomas-map");
    expect(at().state.offered.some((o) => o.promptId.includes("--key--"))).toBe(false);
  });

  it("breaches one reachable position a visit with a Melee Advantage, with no fight", () => {
    let table = at({ set: giveAdvantage });
    expect(position(table, "stores").breach).toBeNull();
    table = press(table, "--breach--1");
    expect(battleOf(table)).toBeUndefined();
    expect(position(table, "yard").state).toBe("breach");
    table = endWait(table);
    expect(scene(table).positions.every((p) => p.breach === null)).toBe(true);
    const next = enter(again(press(table, "--leave"), fortress(), { set: giveAdvantage }));
    expect(position(next, "stores").breach).not.toBeNull();
    expect(heroSheet(ensureClock(playOf(next)), "hero-a").advantages).toHaveLength(1);
  });

  it("flashes once for each way a banner falls, and only with a Tower", () => {
    const towered = { tower: true };
    const entry = at(towered);
    expect(commandsOf(entry)).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ soundIndex: 61 }) }),
    ]);
    expect(flashes(press(at({ ...towered, set: giveKeys }), "--key--1"))).toBe(1);
    expect(flashes(press(at({ ...towered, set: giveAdvantage }), "--breach--0"))).toBe(1);
    expect(commandsOf(press(at({ set: giveKeys }), "--key--1"))).toEqual([]);
  });

  it("flashes once as a won assault takes the banner down, and not on Continue", () => {
    // The step that reads the won battle is the last one of the fight.
    const table = take(at({ tower: true }), 0);
    expect(record(table).fallen.tower).toBe("assault");
    expect(flashes(table)).toBe(1);
    expect(flashes(reload(table))).toBe(0);
    expect(flashes(endWait(table))).toBe(0);
  });

  it("wins on the commander, names them, and a hero takes the prize", () => {
    const def = fortress(POSITIONS, { commander: "iron-captain" }, "signet");
    let table = press(at({}, def), "--rush");
    expect(battleOf(table)!.foeName).toBe("Iron captain");
    table = fight(nextBattle(table, 1, [true]));
    // The first round won: the Keep's banner comes down, then the prize.
    if (battleOf(table)) table = fight(table);
    table = endWait(table);
    expect(scene(table).view).toBe("pick");
    table = reload(table);
    table = press(table, "--pick--hero-a");
    expect(local(table)).toBeUndefined();
    expect(questsOf(table).done).toContain("fort");
    expect(flags(table)).toEqual(["fort-done"]);
  });
});

describe("leaving and falling (MEC-029, DEC-151)", () => {
  it("keeps a foe's count on a retreat, with and without the Barracks after", () => {
    const table = retreat(press(nextBattle(at(), 1, []), "--assault--0"));
    expect(local(table)).toBeUndefined();
    expect(flags(table)).toEqual(["fort-left"]);
    const standing = record(table).standing.tower!;
    expect(standing.bonus).toBe(1);

    const up = press(enter(again(table, fortress())), "--assault--0");
    expect(foe(up).wounds).toBe(standing.wounds);

    giveKeys(playOf(table));
    const down = enter(again(table, fortress()));
    const fight2 = press(endWait(press(down, "--key--1")), "--assault--0");
    expect(foe(fight2).wounds).toBe(Math.max(1, standing.wounds! - 1));
    expect(battleOf(fight2)).toBeDefined();
  });

  it("heals the commander between visits while the Infirmary stands, and not after", () => {
    const def = fortress(SHUT);
    const left = retreat(press(at({}, def), "--rush"));
    const kept = record(left).standing.keep!;
    expect(kept.wounds).toBeDefined();
    const next = enter(again(left, def));
    expect(record(next).standing.keep).toEqual({ level: kept.level });

    record(left).fallen.hall = "assault";
    const fallen = enter(again(left, def));
    expect(record(fallen).standing.keep).toEqual(kept);
  });

  it("is failed when every hero falls", () => {
    const table = fight(
      nextBattle(press(at({ set: (play) => setHp(play, 1) }), "--rush"), 30, [false, false]),
    );
    expect(local(table)).toBeUndefined();
    expect(flags(table)).toEqual(["fort-failed"]);
  });

  it("offers no fight while hit points are unknown, and keeps the rest", () => {
    const table = at({
      set: (play) => {
        giveKeys(play);
        const { hp: _, ...rest } = heroSheet(ensureClock(play), "hero-a");
        setHeroSheet(play, "hero-a", rest);
      },
    });
    expect(scene(table)).toMatchObject({ hpUnknown: true, rush: null });
    expect(scene(table).positions.every((p) => p.assault === null)).toBe(true);
    expect(position(table, "yard").key).not.toBeNull();
    expect(local(press(table, "--leave"))).toBeUndefined();
  });

  it("refuses a press it did not offer", () => {
    const table = at();
    const refused = send(table, `fortress--${local(table).groupId}--0--assault--2`, "fortress");
    expect(local(refused).step).toMatchObject({ kind: "fortress" });
    expect(battleOf(refused)).toBeUndefined();
  });
});

describe("the fortress's presses are kept and refused aloud", () => {
  const saved = (table: Table) =>
    table.effects.filter((effect) => effect.kind === "checkpoint-write");

  it("writes a checkpoint for a key and for Leave", () => {
    const table = at({ set: giveKeys });
    table.state.activeGameId = "game-1";
    const next = press(table, "--key--1");
    expect(saved(next)).toHaveLength(1);
    expect(saved(press(endWait(next), "--leave"))).toHaveLength(1);
  });

  it("reports a press the loop refuses", () => {
    const table = at();
    const sheet = heroSheet(ensureClock(playOf(table)), "hero-a");
    const { hp: _, ...rest } = sheet;
    setHeroSheet(playOf(table), "hero-a", rest);
    const refused = press(table, "--rush");
    expect(refused.effects).toContainEqual(
      expect.objectContaining({ kind: "press-error", code: "invalid-state" }),
    );
    expect(battleOf(refused)).toBeUndefined();
  });
});

describe("the planned corners (MEC-029)", () => {
  it("keeps Rush and the first gate's ways open with two gatehouses", () => {
    const def = fortress([
      { id: "one", role: "gatehouse", joins: ["gate"], shuts: { from: "gate", to: "far" } },
      { id: "two", role: "gatehouse", joins: ["gate"], shuts: { from: "one", to: "far" } },
      { id: "far", role: "infirmary", joins: ["gate", "one"] },
      { id: "keep", role: "keep", joins: ["far"] },
    ]);
    const table = at({}, def);
    expect(scene(table).rush).not.toBeNull();
    expect(position(table, "one").assault).not.toBeNull();
    expect(position(table, "far").assault).toBeNull();
  });

  it("stops at once when a third corruption loses the game in the battle", () => {
    const table = fight(
      nextBattle(
        press(
          at({
            set: (play) => {
              setHp(play, 1);
              const sheet = heroSheet(ensureClock(play), "hero-a");
              setHeroSheet(play, "hero-a", { ...sheet, corruptions: 2 });
            },
          }),
          "--rush",
        ),
        30,
        [false, false],
      ),
    );
    expect(ensureClock(playOf(table)).outcome).toMatchObject({ lost: true, reason: "corruption" });
    expect(flags(table)).toEqual([]);
  });
});
