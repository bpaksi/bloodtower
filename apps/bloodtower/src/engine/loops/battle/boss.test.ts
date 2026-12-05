import { describe, expect, it } from "vitest";
import type { PackAdversary } from "../../../protocols/pack-v2/index.ts";
import { VIRTUES } from "../../rules/virtues/index.ts";
import { closeBattle } from "./close.ts";
import { config, hero, tuning } from "./fixtures.ts";
import { type BossKept, bossInput } from "./foes.ts";
import {
  type Action,
  type BattleConfig,
  type BattleState,
  changePick,
  choose,
  continueBattle,
  coverRetreat,
  deckPiles,
  pick,
  pickFor,
  saveBattle,
  startBattle,
  tick,
} from "./index.ts";

/** C5 / 02: the Warden's battle (DEC-567, DEC-688, DEC-360, DEC-557). */

const WARDEN: PackAdversary = {
  id: "warden",
  name: "The Warden",
  traits: ["Melee", "Humanoid"],
  ability: { kind: "crushing-blow", amount: 1 },
};

const warden = (kept: BossKept = {}, wounds?: number) => ({
  ...bossInput(WARDEN, 5, 1, kept),
  ...(wounds === undefined ? {} : { wounds }),
});

type Over = Omit<Partial<BattleConfig>, "foe"> & { kept?: BossKept; wounds?: number };

/** A solo hero with fight 12: a won round cuts 6. Hit points far above any blow. */
const strong = (id = "a") => hero(id, { fight: 12, hp: 100, max: 100 });

const make = ({ kept, wounds, ...over }: Over = {}) =>
  startBattle(config({ foe: warden(kept, wounds), heroes: [strong()], ...over }));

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
const lastResult = (s: BattleState) => {
  const row = s.log.findLast((entry) => entry.kind === "round.result");
  if (!row) throw new Error("No round has a result.");
  return row.data;
};

describe("C5/02 EV-06 level 5, 20 wounds for 1 hero and 21 for 2", () => {
  it.each([
    [1, 20],
    [2, 21],
  ])("%i heroes: %i wounds", (count, wounds) => {
    const heroes = ["a", "b"].slice(0, count).map((id) => hero(id));
    const s = make({ heroes });
    expect(s.foe.level).toBe(5);
    expect(s.foe.wounds).toBe(wounds);
    expect(s.cards).toHaveLength(8);
  });
});

describe("C5/02 EV-02 a phase at two thirds and one third, one more Rend each", () => {
  it("changes at 13 or less and at 6 or less of 20", () => {
    let s = make({ script: { rolls: [true, true, true] } });
    s = round(s);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([14, 0, 2]);
    s = round(s);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([8, 1, 3]);
    s = round(s);
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([2, 2, 4]);
    expect(phaseRows(s)).toHaveLength(2);
  });

  it("a spell cut that crosses a line fires it before the round's card lands", () => {
    const caster = hero("a", { hp: 100, max: 100, spells: ["lightning"] });
    let s = make({
      heroes: [caster],
      wounds: 16,
      script: { rolls: [false], cardOrder: ["claw-1"] },
    });
    s = round(s, { a: { kind: "spell", spell: "lightning" } });
    expect([s.foe.wounds, s.phases]).toEqual([12, 1]);
    // The face-up Claw resolves with the ability he has now: 5 + 2.
    expect(lastResult(s).amount).toBe(7);
  });

  it("a blow that crosses both lines fires both, one Rend each", () => {
    const s = round(make({ wounds: 9, script: { rolls: [true] } }));
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([3, 2, 4]);
  });
});

describe("C5/02 EV-04 he falls at 0", () => {
  it("is won at once, with no phase and no revival", () => {
    const s = round(make({ wounds: 6, script: { rolls: [true] } }));
    expect(s.result?.kind).toBe("won");
    expect(s.foe.wounds).toBe(0);
    expect(s.phases).toBe(0);
    expect(round(s).result?.kind).toBe("won");
    expect(continueBattle(saveBattle(s)).foe.wounds).toBe(0);
  });
});

describe("C5/02 EV-05 Crushing blow grows at each phase", () => {
  const lost = (phases: number, card: string) =>
    lastResult(
      round(make({ kept: { start: 20, phases }, script: { rolls: [false], cardOrder: [card] } })),
    ).amount;

  it("a lost Claw round hits 6, 7 and 8", () => {
    expect([0, 1, 2].map((phases) => lost(phases, "claw-1"))).toEqual([6, 7, 8]);
  });

  it("a phase-3 Rend hits 2 x 5 + 3 = 13", () => {
    expect(lost(2, "rend-1")).toBe(13);
  });

  it("a trait card is 1 bigger than a Claw", () => {
    expect(lost(0, "trait-melee")).toBe(7);
  });

  it("is added before a guard's cut", () => {
    const guard = hero("a", { hp: 100, max: 100, canGuard: true });
    const s = round(
      make({
        heroes: [guard],
        kept: { start: 20, phases: 2 },
        script: { rolls: [false], cardOrder: ["rend-1"] },
      }),
      { a: { kind: "guard" } },
    );
    // A quarter or a half of 13, rounded up.
    expect([4, 7]).toContain(lastResult(s).amount);
  });

  it("is not added to a retreat's last attack", () => {
    const s = choose(
      make({ kept: { start: 20, phases: 2 }, script: { cardOrder: ["claw-1"] } }),
      "pad-a",
      "retreat",
    );
    expect(s.log.find((row) => row.kind === "battle.last-attack")?.data.amount).toBe(5);
  });
});

describe("DEC-557 a Rend hits twice the level for every foe", () => {
  it("hits 4 from a level-2 foe's Rend", () => {
    const foe = {
      id: "oreks",
      level: 2,
      wounds: 99,
      cards: [{ id: "r", name: "Rend", hit: null, rend: true }],
    };
    const s = round(startBattle(config({ foe, heroes: [strong()], script: { rolls: [false] } })));
    expect(lastResult(s).amount).toBe(4);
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

describe("C5/02 EV-03 nothing but wounds ends him", () => {
  const atTwo = (heroes: BattleConfig["heroes"], rolls: boolean[], item?: boolean) =>
    make({
      heroes: heroes.map((h) => (item ? { ...h, spendable: [{ id: "map", wild: 5 }] } : h)),
      kept: { start: 20, phases: 2 },
      wounds: 2,
      script: { rolls },
    });

  it("(a) lost rounds of attack, guard, spend, change of pick and Pick for leave his wounds", () => {
    const heroes = [
      hero("a", { hp: 100, max: 100, canGuard: true }),
      hero("b", { hp: 100, max: 100, spells: ["magic_missile"] }),
    ];
    let s = atTwo(heroes, [false, false, false], true);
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

  it("(a) only a Fight cut takes the last wounds, and 0 wins", () => {
    const caster = hero("a", { spells: ["magic_missile"] });
    const s = round(atTwo([caster], []), { a: { kind: "spell", spell: "magic_missile" } });
    expect([s.foe.wounds, s.result?.kind]).toEqual([0, "won"]);
  });

  it("(a) a fall of every hero ends the battle with his wounds as they were", () => {
    const s = round(atTwo([hero("a", { hp: 1 })], [false]));
    expect([s.foe.wounds, s.result?.kind]).toEqual([2, "fallen"]);
  });

  it("(a) the 1.0 pool holds no Inventive card (DEC-581)", () => {
    expect([...VIRTUES.keys()].filter((id) => /inventive/i.test(id))).toEqual([]);
  });

  it("(b) a retreat with a move left ends the battle and keeps the wounds cut", () => {
    let s = make({ script: { rolls: [true] } });
    s = round(s);
    expect(s.canRetreat).toBe(true);
    s = choose(s, "pad-a", "retreat");
    expect([s.result?.kind, s.foe.wounds]).toEqual(["retreated", 14]);
  });

  it("(b) a guard's covered retreat keeps them too", () => {
    const guard = hero("a", { fight: 12, hp: 100, max: 100, canGuard: true });
    let s = round(make({ heroes: [guard], script: { rolls: [true] } }));
    s = coverRetreat(choose(s, "pad-a", "retreat"), "a", true);
    expect([s.result?.kind, s.foe.wounds]).toEqual(["retreated", 14]);
  });

  it("with no move left there is no Retreat", () => {
    const s = make({ canRetreat: false });
    expect(s.node).toBe("actions");
    expect(choose(s, "pad-a", "retreat")).toEqual(s);
  });
});

describe("C5/02 retreat and return (DEC-567)", () => {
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
    expect(close.foe).toMatchObject({ from: 5, to: 5, stepped: false, wounds: 20 });
  });

  it("starts again in the phase he was left in, with its Rends in the deck", () => {
    const s = make({ kept: { start: 21, phases: 1 }, wounds: 12 });
    expect([s.foe.wounds, s.phases, rends(s), deckPiles(s).held]).toEqual([12, 1, 3, 9]);
    expect(phaseRows(s)).toEqual([]);
  });

  it("keeps the starting count for the lines, whoever comes back", () => {
    // Left by a solo hero at 15 of 20; two heroes return. 13 of 20 is the line, not 14 of 21.
    const heroes = [strong("a"), hero("b", { fight: 0, hp: 100, max: 100 })];
    const s = round(
      make({ heroes, kept: { start: 20, phases: 0 }, wounds: 20, script: { rolls: [true] } }),
    );
    expect([s.foe.wounds, s.phases]).toEqual([14, 0]);
  });

  it("never fires a phase a second time", () => {
    const s = round(
      make({ kept: { start: 20, phases: 1 }, wounds: 12, script: { rolls: [true] } }),
    );
    expect([s.foe.wounds, s.phases, rends(s)]).toEqual([6, 2, 4]);
  });
});

describe("C5/02 the battle's numbers come from the tuning", () => {
  it("reads the trait card's extra hit point", () => {
    expect(tuning().traitExtraHitPoints).toBe(1);
  });
});
