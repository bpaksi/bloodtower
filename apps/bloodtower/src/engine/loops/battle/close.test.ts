import { describe, expect, it } from "vitest";
import { LETHAL_FOE_LEVEL } from "../../rules/battle/reward.ts";
import { type CloseContext, closeBattle, retreatOffered } from "./close.ts";
import { cards, config, hero, pickAndStrike as pick } from "./fixtures.ts";
import { type BattleState, choose, coverRetreat, startBattle } from "./index.ts";

/** C4 / 03-retreat-fall-reward: EV-01 to EV-10, EV-12, EV-13 and EV-15 (the battle's end). */

const ctx = (over: Partial<CloseContext> = {}): CloseContext => ({
  when: "group-turn",
  movesLeft: 1,
  spaceId: "B",
  cameFrom: "A",
  atBuilding: false,
  heroes: ["a", "b"],
  gold: { a: 0, b: 0 },
  ...over,
});

const heroOf = (s: BattleState, id: string) => {
  const found = s.heroes.find((h) => h.id === id);
  if (!found) throw new Error(`no hero ${id}`);
  return found;
};

/** Fight one round in which every standing hero attacks. */
const round = (s: BattleState): BattleState => {
  let next = choose(s, s.heroes[0]?.deviceId ?? "", "fight");
  for (const h of next.heroes) if (!h.out) next = pick(next, h.id, { kind: "attack" });
  return next;
};

const won = (level: number, disaster = false, heroes = [hero("a"), hero("b")]) =>
  round(
    startBattle(
      config({
        heroes,
        foe: { id: "foe", level, wounds: 1, cards: cards(), disaster },
        script: { rolls: [true] },
      }),
    ),
  );

const retreatFrom = (s: BattleState): BattleState =>
  choose(s, s.heroes[0]?.deviceId ?? "", "retreat");

describe("EV-01 a level-3 win pays 6 gold, split 3 and 3, and draws no card", () => {
  it("gives gold 2 × 3 and no card", () => {
    const end = closeBattle(won(3), ctx());
    expect(end.kind).toBe("won");
    expect(end.gained).toBe(6);
    expect(end.gold).toEqual({ a: 3, b: 3 });
    expect(end.card).toBeNull();
  });

  it("a win at every other 1.0 level is gold only too (DEC-120, Bob 2026-11-30)", () => {
    for (const level of [1, 2, 4]) expect(closeBattle(won(level), ctx()).card).toBeNull();
  });

  it("a test card is drawn in place of the level's none", () => {
    const testCard = { id: "potion", name: "Healing potion", placeholder: true };
    expect(closeBattle(won(2), ctx({ testCard })).card).toEqual(testCard);
  });

  it("the uneven remainder goes to the poorest; a tie to the first in seat order (DEC-646)", () => {
    // Level 1 pays 2; three heroes get 0 each, and the 2 left go to the first of them.
    const three = [hero("a"), hero("b"), hero("c")];
    const end = closeBattle(won(1, false, three), ctx({ heroes: ["a", "b", "c"], gold: {} }));
    expect(end.gold).toEqual({ a: 2, b: 0, c: 0 });
  });
});

describe("EV-02 a foe steps up 1 in 3, +1 level, stopping at lethal", () => {
  it("10,000 seeded retreats and falls from a level-2 foe step at 0.333 ± 0.01", () => {
    let steps = 0;
    const runs = 10_000;
    for (let i = 0; i < runs; i++) {
      const s = retreatFrom(
        startBattle(config({ seed: `step-${i}`, foe: { id: "foe", level: 2, cards: cards() } })),
      );
      const end = closeBattle(s, ctx({ when: "day-close" }));
      if (end.foe?.stepped) {
        steps += 1;
        expect(end.foe.to - end.foe.from).toBe(1);
      } else {
        expect(end.foe?.to).toBe(2);
      }
    }
    expect(Math.abs(steps / runs - 1 / 3)).toBeLessThanOrEqual(0.01);
  });

  it("a lethal foe never steps, even on a hit roll", () => {
    const s = retreatFrom(
      startBattle(
        config({
          foe: { id: "foe", level: LETHAL_FOE_LEVEL, cards: cards() },
          script: { stepUp: true },
        }),
      ),
    );
    const end = closeBattle(s, ctx({ when: "day-close" }));
    expect(end.foe).toMatchObject({ from: LETHAL_FOE_LEVEL, to: LETHAL_FOE_LEVEL, stepped: false });
  });
});

describe("EV-03 a fall costs 2 × the foe's level, split and capped", () => {
  it("two heroes at 25 and 2 gold fall to a level-3 foe: 22 and 0, a corruption each, back at 1 HP", () => {
    const s = round(
      startBattle(
        config({
          heroes: [hero("a", { hp: 3 }), hero("b", { hp: 3 })],
          foe: { id: "foe", level: 3, wounds: 99, cards: cards() },
          // The lost round's 3 fells a, then the Spines-free next lost round fells b.
          script: { rolls: [false, false], targets: ["a", "b"] },
        }),
      ),
    );
    const fell = round(s);
    expect(fell.result?.kind).toBe("fallen");
    const end = closeBattle(fell, ctx({ gold: { a: 25, b: 2 } }));
    expect(end.kind).toBe("fallen");
    expect(end.owed).toBe(6);
    expect(end.lost).toBe(5);
    expect(end.gold).toEqual({ a: 22, b: 0 });
    expect(end.fallen).toEqual(["a", "b"]);
    for (const id of ["a", "b"]) {
      expect(heroOf(fell, id).hp).toBe(1);
      expect(heroOf(fell, id).corruptions).toBe(1);
    }
  });
});

describe("EV-04 a retreat that fells everyone is a fall", () => {
  it("the last attack takes the last hero to 0: the result is fallen", () => {
    const s = retreatFrom(
      startBattle(
        config({
          heroes: [hero("a", { hp: 1 })],
          foe: { id: "foe", level: 2, cards: cards() },
        }),
      ),
    );
    const end = closeBattle(s, ctx({ heroes: ["a"], gold: { a: 10 } }));
    expect(end.kind).toBe("fallen");
    expect(end.lost).toBe(4);
  });
});

describe("EV-05 a retreat at day close needs no move", () => {
  it("with 0 moves left the retreat is offered and spends nothing", () => {
    const at = ctx({ when: "day-close", movesLeft: 0 });
    expect(retreatOffered(at)).toBe(true);
    const s = retreatFrom(startBattle(config({ canRetreat: retreatOffered(at) })));
    const end = closeBattle(s, at);
    expect(end.kind).toBe("retreated");
    expect(end.movesLeft).toBe(0);
    expect(end.log.map((row) => row.kind)).not.toContain("move.spent");
  });
});

describe("EV-06 a retreat in a group's turn needs and spends a move", () => {
  it("with 1 move: the retreat spends it and logs move.spent", () => {
    const at = ctx({ movesLeft: 1 });
    const s = retreatFrom(startBattle(config({ canRetreat: retreatOffered(at) })));
    const end = closeBattle(s, at);
    expect(end.kind).toBe("retreated");
    expect(end.movesLeft).toBe(0);
    expect(end.log.map((row) => row.kind)).toContain("move.spent");
  });

  it("with 0 moves: Retreat is not offered, and a press for it changes nothing", () => {
    const at = ctx({ movesLeft: 0 });
    expect(retreatOffered(at)).toBe(false);
    const s = startBattle(config({ canRetreat: retreatOffered(at) }));
    // No Retreat on offer: the round opens on the picks at once (DEC-313, C4/10 EV-22).
    expect(s.node).toBe("actions");
    expect(choose(s, "pad-a", "retreat")).toEqual(s);
  });
});

describe("EV-07 a retreat gives the foe its last attack", () => {
  it("a level-3 foe's last attack takes 3 from the one hero at 10", () => {
    const s = retreatFrom(
      startBattle(
        config({ heroes: [hero("a", { hp: 10 })], foe: { id: "foe", level: 3, cards: cards() } }),
      ),
    );
    expect(heroOf(s, "a").hp).toBe(7);
    expect(closeBattle(s, ctx({ heroes: ["a"] })).lastHit).toEqual({ heroId: "a", amount: 3 });
  });
});

describe("EV-08 a retreat falls back a space, or stays at a building", () => {
  it("entered from A into B: the group is on A", () => {
    const end = closeBattle(
      retreatFrom(startBattle(config())),
      ctx({ spaceId: "B", cameFrom: "A" }),
    );
    expect(end.spaceId).toBe("A");
  });

  it("at a Tavern: the group is still at the Tavern", () => {
    const end = closeBattle(
      retreatFrom(startBattle(config())),
      ctx({ spaceId: "tavern", cameFrom: "A", atBuilding: true }),
    );
    expect(end.spaceId).toBe("tavern");
  });
});

describe("EV-09 a disaster win pays double", () => {
  it("a level-3 disaster foe pays 12", () => {
    expect(closeBattle(won(3, true), ctx()).gained).toBe(12);
  });
});

describe("EV-10 a foe nobody fights does not grow", () => {
  it("a standing foe keeps its level however many days pass without a battle", () => {
    const left = closeBattle(
      retreatFrom(
        startBattle(
          config({ foe: { id: "foe", level: 2, cards: cards() }, script: { stepUp: false } }),
        ),
      ),
      ctx({ when: "day-close" }),
    ).foe;
    // The foe is plain data: five days of saves and loads, and nothing else touches it.
    let kept = left;
    for (let day = 0; day < 5; day++) kept = JSON.parse(JSON.stringify(kept));
    expect(kept?.to).toBe(2);
  });
});

describe("EV-12 a retreat keeps the Tomb room uncleared (moved from F1)", () => {
  it("count 7, no step, a last attack that changes nothing: room uncleared, count 7, no move, same space", () => {
    const s = retreatFrom(
      startBattle(
        config({
          tombRoom: true,
          heroes: [hero("a")],
          foe: { id: "foe", level: 2, wounds: 7, cards: cards(0) },
          script: { stepUp: false },
        }),
      ),
    );
    const end = closeBattle(
      s,
      ctx({ when: "tomb", movesLeft: 0, spaceId: "tomb", cameFrom: "A", heroes: ["a"] }),
    );
    expect(end.kind).toBe("retreated");
    expect(end.room).toEqual({ cleared: false, count: 7 });
    expect(end.foe?.wounds).toBe(7);
    // The room holds the foe: no foe is left on the board outside it.
    expect(end.boardFoe).toBe(false);
    expect(end.spaceId).toBe("tomb");
    expect(end.movesLeft).toBe(0);
    expect(end.log.map((row) => row.kind)).not.toContain("move.spent");
  });
});

describe("EV-13 a retreat's last attack fells everyone in the Tomb (moved from F1)", () => {
  it("fallen, outside the Tomb, the room uncleared, the penalty once", () => {
    const s = retreatFrom(
      startBattle(
        config({
          tombRoom: true,
          heroes: [hero("a", { hp: 1 })],
          foe: { id: "foe", level: 2, wounds: 7, cards: cards() },
          script: { stepUp: false },
        }),
      ),
    );
    const at = ctx({
      when: "tomb",
      movesLeft: 0,
      spaceId: "tomb",
      heroes: ["a"],
      gold: { a: 10 },
    });
    const end = closeBattle(s, at);
    expect(end.kind).toBe("fallen");
    expect(end.spaceId).toBe("tomb");
    expect(end.room).toEqual({ cleared: false, count: 7 });
    expect(end.log.filter((row) => row.kind === "battle.fall-penalty")).toHaveLength(1);
    // One last attack only, and a second look at the closed battle adds none.
    expect(s.log.filter((row) => row.kind === "battle.last-attack")).toHaveLength(1);
    expect(retreatFrom(s)).toEqual(s);
  });
});

describe("EV-15 a retreat asks the guard prompt once, before the last attack (DEC-680)", () => {
  const retreating = (guard: boolean) =>
    retreatFrom(
      startBattle(
        config({
          heroes: [hero("a", { canGuard: guard }), hero("b")],
          foe: { id: "foe", level: 3, cards: cards() },
        }),
      ),
    );

  it("(a) with a guard the prompt is asked once, before any last attack; covering is a guarded hit", () => {
    const asked = retreating(true);
    expect(asked.node).toBe("retreat-guard");
    expect(asked.log.filter((row) => row.kind === "battle.last-attack")).toHaveLength(0);
    const covered = coverRetreat(asked, "a", true);
    const attack = covered.log.filter((row) => row.kind === "battle.last-attack");
    expect(attack).toHaveLength(1);
    expect(attack[0]?.data).toMatchObject({ heroId: "a", guarded: true });
    // DEC-556: a quarter to half of 3, rounded up: 1 or 2, never the full 3.
    expect([1, 2]).toContain(attack[0]?.data.amount);
    expect(covered.node).toBe("closed");
    // Asked once: the closed battle asks no more.
    expect(coverRetreat(covered, "a", true)).toBe(covered);
  });

  it("(b) with no guard the prompt is not asked and the last attack is a normal retreat hit", () => {
    const s = retreating(false);
    expect(s.log.some((row) => row.kind === "round.cover")).toBe(false);
    const attack = s.log.filter((row) => row.kind === "battle.last-attack");
    expect(attack).toHaveLength(1);
    expect(attack[0]?.data).toMatchObject({ amount: 3, guarded: false });
  });
});

describe("a battle lost to the game ends with no reward and no penalty (C4/03 EV-14)", () => {
  it("game-lost closes with nothing paid, nothing lost and no foe left", () => {
    const s = retreatFrom(
      startBattle(
        config({
          heroes: [hero("a", { hp: 1, corruptions: 2 })],
          foe: { id: "foe", level: 2, cards: cards() },
        }),
      ),
    );
    expect(s.result?.kind).toBe("game-lost");
    const end = closeBattle(s, ctx({ heroes: ["a"], gold: { a: 10 } }));
    expect(end.gained).toBe(0);
    expect(end.lost).toBe(0);
    expect(end.gold).toEqual({ a: 10 });
    expect(end.foe).toBeNull();
    const kinds = end.log.map((row) => row.kind);
    expect(kinds).not.toContain("battle.reward");
    expect(kinds).not.toContain("battle.fall-penalty");
  });

  it("an open battle cannot be closed", () => {
    expect(() => closeBattle(startBattle(config()), ctx())).toThrow(/not over/);
  });
});
