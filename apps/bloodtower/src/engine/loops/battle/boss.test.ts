import { describe, expect, it } from "vitest";
import type { BattleTuning } from "../../rules/battle/index.ts";
import { VIRTUES } from "../../rules/virtues/index.ts";
import { closeBattle } from "./close.ts";
import {
  config,
  hero,
  pickAndStrike as pick,
  pickForAndStrike as pickFor,
  tuning,
} from "./fixtures.ts";
import { type BossKept, wardenInput } from "./foes.ts";
import {
  type Action,
  type BattleConfig,
  type BattleState,
  changePick,
  choose,
  continueBattle,
  coverRetreat,
  deckPiles,
  saveBattle,
  startBattle,
  tick,
} from "./index.ts";

/**
 * C5 / 02: the Warden's battle (DEC-567, DEC-688, DEC-557, DEC-658; Bob 2026-12-05). The eval
 * counts phase 1 as the opening state; the state's `phases` counts the changes, so it reads one less.
 */

type Over = Omit<Partial<BattleConfig>, "foe"> & {
  kept?: BossKept;
  wounds?: number;
  level?: number;
};

/** A solo hero with fight 12: a won round cuts 6. Hit points far above any blow. */
const strong = (id = "a", over: Parameters<typeof hero>[1] = {}) =>
  hero(id, { fight: 12, hp: 1000, max: 1000, ...over });

const make = ({ kept, wounds, level = 5, ...over }: Over = {}) => {
  const numbers = over.tuning ?? tuning();
  return startBattle(
    config({
      foe: {
        ...wardenInput(level, 5, numbers, kept),
        ...(wounds === undefined ? {} : { wounds }),
      },
      heroes: [strong()],
      ...over,
    }),
  );
};

const attack: Action = { kind: "attack" };

/** One round: Fight, then each standing hero takes their action (attack unless named). */
const round = (s: BattleState, picks: Record<string, Action> = {}): BattleState => {
  let next = s.node === "choice" ? choose(s, s.heroes[0]?.deviceId ?? "", "fight") : s;
  for (const h of next.heroes.filter((row) => !row.out)) {
    next = pick(next, h.id, picks[h.id] ?? attack);
  }
  return next;
};

const rends = (s: BattleState) => s.cards.filter((card) => card.rend).length;
const phaseRows = (s: BattleState) => s.log.filter((row) => row.kind === "boss.phase");
const lastOf = (s: BattleState, kind: string) => {
  const row = s.log.findLast((entry) => entry.kind === kind);
  if (!row) throw new Error(`No ${kind} row.`);
  return row.data;
};
const lastResult = (s: BattleState) => lastOf(s, "round.result");

describe("C5/02 EV-01 his foe entry", () => {
  it("is level 5 in the base tuning's battle, with Ward and the 8-card deck", () => {
    const s = make();
    expect(s.foe).toMatchObject({ id: "warden", level: 5, ward: true });
    expect(s.cards).toHaveLength(8);
    expect(rends(s)).toBe(2);
  });
});

describe("C5/02 EV-06 20 wounds for 1 hero and 21 for 2, whatever the difficulty", () => {
  it.each([
    [1, 5, 20],
    [2, 5, 21],
    [1, 4, 20],
    [2, 6, 21],
  ])("%i heroes at level %i: %i wounds", (count, level, wounds) => {
    const heroes = ["a", "b"].slice(0, count).map((id) => hero(id));
    const s = make({ heroes, level });
    expect(s.foe).toMatchObject({ level, wounds, boss: { start: wounds } });
  });
});

describe("C5/02 EV-02 one wound at a time", () => {
  const oneByOne: BattleTuning = { ...tuning(), wonRoundMinimum: 1 };

  it.each([
    [1, 20, 13, 6],
    [2, 21, 14, 7],
  ])("%i heroes from %i: changes at exactly %i and %i", (count, start, first, second) => {
    const heroes = ["a", "b"].slice(0, count).map((id) => hero(id, { fight: count === 1 ? 1 : 0 }));
    // With two heroes one of them brings the single point of strength.
    if (count === 2) heroes[0] = hero("a", { fight: 1 });
    let s = make({
      tuning: oneByOne,
      heroes,
      script: { rolls: Array(start).fill(true) },
    });
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([start, 0, 2]);
    const changes: [number, number][] = [];
    while (!s.result) {
      const before = s.phases;
      s = round(s);
      if (s.phases !== before) changes.push([s.foe.wounds, rends(s)]);
    }
    expect(changes).toEqual([
      [first, 3],
      [second, 4],
    ]);
    expect(phaseRows(s)).toHaveLength(2);
  });
});

describe("C5/02 EV-03 nothing but wounds ends him", () => {
  const atTwo = (heroes: BattleConfig["heroes"], rolls: boolean[], cardOrder: string[] = []) =>
    make({
      heroes,
      kept: { start: 20, phases: 2 },
      wounds: 2,
      script: { rolls, cardOrder },
    });

  it("(a) lost rounds of attack, guard, spend, change of pick and Pick for leave his wounds", () => {
    const heroes = [
      strong("a", { canGuard: true, spendable: [{ id: "map", wild: 5 }] }),
      strong("b", { spells: ["magic_missile"], spendable: [{ id: "map-b", wild: 5 }] }),
    ];
    // The Claws and the trait cards: nothing here regrows him.
    let s = atTwo(heroes, [false, false, false], ["claw-1", "claw-2", "trait-melee"]);
    s = round(s, { a: { kind: "guard" } });
    s = round(s, { a: { kind: "spend", item: "map" } });
    s = choose(s, "pad-a", "fight");
    s = pick(s, "a", attack);
    s = changePick(s, "a");
    s = pick(s, "a", attack);
    s = pickFor(tick(s, 30), { deviceId: "pad-a", heroId: "b" });
    expect(s.round).toBe(3);
    expect(s.node).toBe("choice");
    expect(s.foe.wounds).toBe(2);
    expect(s.result).toBeNull();
  });

  it("(a) only a cut takes the last wounds, and 0 wins", () => {
    // His Ward takes the Missile; the Lightning cuts the last 2.
    const casters = [
      hero("a", { spells: ["lightning"] }),
      hero("b", { spells: ["magic_missile"] }),
    ];
    const s = round(atTwo(casters, []), {
      a: { kind: "spell", spell: "lightning" },
      b: { kind: "spell", spell: "magic_missile" },
    });
    expect([s.foe.wounds, s.result?.kind]).toEqual([0, "won"]);
  });

  it("(a) a fall of every hero ends the battle with his wounds as they were", () => {
    const s = round(atTwo([hero("a", { hp: 1 })], [false], ["claw-1"]));
    expect([s.foe.wounds, s.result?.kind]).toEqual([2, "fallen"]);
  });

  it("(a) the 1.0 pool holds no Inventive card (DEC-581)", () => {
    expect([...VIRTUES.keys()].filter((id) => /inventive/i.test(id))).toEqual([]);
  });

  it("(b) a retreat with a move left ends the battle and keeps the wounds cut", () => {
    let s = make({ script: { rolls: [true], cardOrder: ["claw-1", "claw-2"] } });
    s = round(s);
    expect(s.canRetreat).toBe(true);
    s = choose(s, "pad-a", "retreat");
    // The retreat draws from the pile the phase has not reached: still above the line.
    expect([s.result?.kind, s.foe.wounds]).toEqual(["retreated", 14]);
  });

  it("(b) a guard's covered retreat keeps them too", () => {
    let s = round(
      make({
        heroes: [strong("a", { canGuard: true })],
        script: { rolls: [true], cardOrder: ["claw-1", "claw-2"] },
      }),
    );
    s = coverRetreat(choose(s, "pad-a", "retreat"), "a", true);
    expect([s.result?.kind, s.foe.wounds]).toEqual(["retreated", 14]);
  });
});

describe("C5/02 EV-05 Crushing blow adds to every hit and grows with the phase", () => {
  const at = (phases: number, card: string, over: Over = {}) =>
    make({
      kept: { start: 20, phases },
      script: { rolls: [false], cardOrder: [card] },
      ...over,
    });

  it("a lost Claw round hits 6, 7 and 8", () => {
    expect([0, 1, 2].map((p) => lastResult(round(at(p, "claw-1"))).amount)).toEqual([6, 7, 8]);
  });

  it("a Rend hits 11 in phase 1 and 13 in phase 3", () => {
    expect([0, 2].map((p) => lastResult(round(at(p, "rend-1"))).amount)).toEqual([11, 13]);
  });

  it("a trait card is 1 bigger than a Claw", () => {
    expect(lastResult(round(at(0, "trait-melee"))).amount).toBe(7);
  });

  it("a Sweep hits everyone standing for half the level and the bonus", () => {
    const heroes = [strong("a"), strong("b")];
    const s = round(at(2, "sweep", { heroes }));
    expect(lastResult(s).hits).toEqual([
      { heroId: "a", amount: 6 },
      { heroId: "b", amount: 6 },
    ]);
    expect(s.heroes.map((h) => h.hp)).toEqual([994, 994]);
  });

  it("is added to the retreat's last attack in each phase", () => {
    const last = (p: number) =>
      lastOf(choose(at(p, "claw-1"), "pad-a", "retreat"), "battle.last-attack").amount;
    expect([0, 1, 2].map(last)).toEqual([6, 7, 8]);
  });

  it("is added to the on-guard stance card in each phase", () => {
    const stance = (p: number) =>
      lastOf(at(p, "claw-1", { stance: "on-guard" }), "battle.stance").amount;
    expect([0, 1, 2].map(stance)).toEqual([6, 7, 8]);
  });

  it("is added before a guard's cut: a covered phase-3 Rend is a guarded hit of 13", () => {
    const heroes = [strong("a", { canGuard: true })];
    const guarded = (s: BattleState) => lastResult(round(s, { a: { kind: "guard" } })).amount;
    const seen = new Set<number>();
    for (let n = 0; n < 20; n += 1) {
      const seed = `guard-${n}`;
      const warden = guarded(at(2, "rend-1", { heroes, seed }));
      // The same seeded rule on a plain foe's card of 13.
      const plain = guarded(
        startBattle(
          config({
            seed,
            heroes,
            foe: { id: "plain", level: 5, cards: [{ id: "r", name: "Hit", hit: 13 }] },
            script: { rolls: [false] },
          }),
        ),
      );
      expect(warden).toBe(plain);
      seen.add(Number(warden));
    }
    expect([...seen].sort()).toEqual([4, 7]);
  });
});

describe("C5/02 EV-07 his strength stays 5 in every phase", () => {
  it("keeps level 5 through phases 1, 2 and 3", () => {
    let s = make({ script: { rolls: [true, true, true] } });
    const seen = [s.foe.level];
    for (let i = 0; i < 3; i += 1) {
      s = round(s);
      seen.push(s.foe.level);
    }
    expect(s.phases).toBe(2);
    expect(seen).toEqual([5, 5, 5, 5]);
  });
});

describe("C5/02 EV-10 a phase fires from any wound source", () => {
  const cutOne: BattleTuning = {
    ...tuning(),
    spellCut: { magic_missile: 1, lightning: 4, fireball: 4 },
  };
  // The Ward is spent, so the spell below is not cancelled.
  const spell = (kept: BossKept, wounds: number) => {
    const s = make({
      tuning: cutOne,
      heroes: [strong("a", { spells: ["magic_missile"] })],
      kept,
      wounds,
      script: { rolls: [false], cardOrder: ["claw-1"] },
    });
    s.foe.wardUsed = true;
    return round(s, { a: { kind: "spell", spell: "magic_missile" } });
  };

  it("(a) a spell cut of 1 from 14 enters phase 2 before the card lands", () => {
    const s = spell({ start: 20, phases: 0 }, 14);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([13, 1, 3]);
    // The face-up Claw resolves with the ability he has now: 5 + 2.
    expect(lastResult(s).amount).toBe(7);
  });

  it("(b) a Bold stance cut of 1 does the same at the start", () => {
    const s = make({ kept: { start: 20, phases: 0 }, wounds: 14, stance: "bold" });
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([13, 1, 3]);
    expect(phaseRows(s)).toHaveLength(1);
  });

  it("(c) from phase 2 at 7, a spell cut of 1 enters phase 3", () => {
    const s = spell({ start: 20, phases: 1 }, 7);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([6, 2, 4]);
    expect(phaseRows(s)).toHaveLength(1);
  });
});

describe("C5/02 EV-11 one blow over both lines to 0", () => {
  it("plays phase 2, then phase 3, then the win", () => {
    const huge: BattleTuning = {
      ...tuning(),
      spellCut: { magic_missile: 2, lightning: 4, fireball: 14 },
    };
    const start = make({
      tuning: huge,
      heroes: [strong("a", { spells: ["fireball"] })],
      kept: { start: 20, phases: 0 },
      wounds: 14,
    });
    start.foe.wardUsed = true;
    const s = round(start, { a: { kind: "spell", spell: "fireball" } });
    const order = s.log
      .filter((row) => row.kind === "boss.phase" || row.kind === "battle.close")
      .map((row) => row.data.phase ?? row.data.kind);
    expect(order).toEqual([1, 2, "won"]);
    expect([s.foe.wounds, s.phases, rends(s), s.result?.kind]).toEqual([0, 2, 4, "won"]);
    expect(continueBattle(saveBattle(s)).foe.wounds).toBe(0);
  });
});

describe("C5/02 EV-12 Howl may lift him over a line; phases are one-way", () => {
  it("regrows 2, undoes nothing and fires nothing twice", () => {
    let s = make({
      heroes: [strong("a", { fight: 14, spells: ["magic_missile"] })],
      kept: { start: 20, phases: 1 },
      wounds: 13,
      script: { rolls: [false, false, true], cardOrder: ["howl", "claw-1", "claw-2"] },
    });
    s.foe.wardUsed = true;
    s = round(s);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([15, 1, 3]);
    expect(lastResult(s)).toMatchObject({ regrown: 2, hits: [] });
    expect(s.heroes[0]?.hp).toBe(1000);
    s = round(s, { a: { kind: "spell", spell: "magic_missile" } });
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([13, 1, 3]);
    s = round(s);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([6, 2, 4]);
    expect(phaseRows(s)).toHaveLength(1);
  });

  it("never regrows him past his starting count", () => {
    const s = round(make({ script: { rolls: [false], cardOrder: ["howl"] } }));
    expect(s.foe.wounds).toBe(20);
    expect(lastResult(s).regrown).toBe(0);
  });

  it("as the retreat's last attack, hits nobody", () => {
    const s = choose(
      make({ wounds: 10, kept: { start: 20, phases: 1 }, script: { cardOrder: ["howl"] } }),
      "pad-a",
      "retreat",
    );
    expect([s.foe.wounds, s.heroes[0]?.hp, s.result?.kind]).toEqual([12, 1000, "retreated"]);
    expect(s.log.filter((row) => row.kind === "battle.last-attack")).toEqual([]);
  });
});

describe("C5/02 EV-13 a retreat and a return keep the phase and the deck", () => {
  it("meets the deck as it lay: cards left, Rends left and discards", () => {
    let s = make({ kept: { start: 20, phases: 1 }, wounds: 12 });
    for (let i = 0; i < 5; i += 1) s = round({ ...s, script: { ...s.script, rolls: [false] } });
    s = choose(s, "pad-a", "retreat");
    const left = deckPiles(s);
    const again = make({
      kept: {
        start: 20,
        phases: s.phases,
        deck: { order: s.deck, pos: s.deckPos, cycle: s.cycle },
      },
      wounds: s.foe.wounds,
      seed: "another-visit",
    });
    expect(deckPiles(again)).toEqual(left);
    expect([left.held, again.phases, rends(again)]).toEqual([9, 1, 3]);
    expect(again.deck).toContain("rend-phase-1");
    expect(phaseRows(again)).toEqual([]);
  });

  it("refuses a kept deck that names a card he does not hold", () => {
    expect(() =>
      make({ kept: { start: 20, phases: 0, deck: { order: ["gone"], pos: 0, cycle: 0 } } }),
    ).toThrow("gone");
  });

  it("keeps the starting count for the lines, whoever comes back", () => {
    // Left by a solo hero at 15 of 20; two heroes return. 13 of 20 is the line, not 14 of 21.
    const heroes = [strong("a"), strong("b", { fight: 0 })];
    const s = round(
      make({ heroes, kept: { start: 20, phases: 0 }, wounds: 20, script: { rolls: [true] } }),
    );
    expect([s.foe.wounds, s.phases]).toEqual([14, 0]);
  });

  it("never steps him up, even when the roll would", () => {
    const s = choose(make({ script: { stepUp: true } }), "pad-a", "retreat");
    expect(s.result?.stepUp).toBe(false);
    const close = closeBattle(s, {
      when: "tower",
      movesLeft: 1,
      spaceId: "x",
      cameFrom: null,
      atBuilding: false,
      heroes: ["a"],
      gold: {},
    });
    expect(close.foe).toMatchObject({ from: 5, to: 5, stepped: false });
  });
});

describe("C5/02 EV-14 the retreat follows DEC-687", () => {
  it("with no move left there is no Retreat", () => {
    const s = make({ canRetreat: false });
    expect(s.node).toBe("actions");
    expect(choose(s, "pad-a", "retreat")).toEqual(s);
  });
});

describe("C5/02 EV-16 a Rend is twice the level for every foe", () => {
  it("hits 6 from a level-3 foe", () => {
    const foe = {
      id: "oreks",
      level: 3,
      wounds: 99,
      cards: [{ id: "r", name: "Rend", hit: null, rend: true }],
    };
    const s = round(
      startBattle(
        config({ foe, heroes: [hero("a", { hp: 12, max: 12 })], script: { rolls: [false] } }),
      ),
    );
    expect(lastResult(s).amount).toBe(6);
    expect(s.heroes[0]?.hp).toBe(6);
  });
});

describe("C5/02 the battle's numbers come from the tuning", () => {
  it("reads the trait card's extra hit point and the Warden's numbers", () => {
    expect(tuning().traitExtraHitPoints).toBe(1);
    expect(tuning().warden.howlRegrow).toBe(2);
  });
});
