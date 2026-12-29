import { describe, expect, it } from "vitest";
import { config, hero, pickAndStrike as pick, tuning } from "./fixtures.ts";
import { wardenInput } from "./foes.ts";
import {
  type Action,
  type BattleConfig,
  type BattleState,
  choose,
  continueBattle,
  coverRetreat,
  revealedCard,
  saveBattle,
  startBattle,
} from "./index.ts";
import { LAST_STAND_TRIAL, lastStandOf, type OpeningSoftening } from "./lastStand.ts";

/** #1146, DEC-969: the Last Stand softens The Warden's opening attack, once. */

const SOFT: OpeningSoftening = { hitPointsOff: 3, harmlessOpener: "carry" };
const SPENT: OpeningSoftening = { hitPointsOff: 3, harmlessOpener: "spent" };
const HP = 1000;

type Over = Partial<Omit<BattleConfig, "foe">> & {
  opening?: OpeningSoftening | null;
  cards: string[];
  rolls?: boolean[];
};

/** The Warden at level 5: Claw 6, Rend 11, Sweep 4, Melee and Humanoid 7, Howl 0. */
const warden = ({ opening = SOFT, cards, rolls = [false, false, false], ...over }: Over) => {
  const numbers = tuning();
  return startBattle(
    config({
      tuning: numbers,
      foe: wardenInput(5, 5, numbers, {}, opening),
      heroes: [hero("a", { fight: 2, hp: HP, max: HP })],
      script: { rolls, cardOrder: cards },
      ...over,
    }),
  );
};

const attack: Action = { kind: "attack" };

const round = (s: BattleState, action: Action = attack): BattleState => {
  let next = s.node === "choice" ? choose(s, "pad-a", "fight") : s;
  for (const h of next.heroes.filter((row) => !row.out)) next = pick(next, h.id, action);
  return next;
};

/** The hit points each round's blow took, in order. */
const amounts = (s: BattleState) =>
  s.log.filter((row) => row.kind === "round.result").map((row) => row.data.amount);
const softened = (s: BattleState) =>
  s.log.filter((row) => row.kind === "round.result").map((row) => row.data.softened === true);

describe("#1146 the softened opening attack", () => {
  it("is the trial setting Bob tunes: 3 hit points, and a harmless opener carries it", () => {
    expect(LAST_STAND_TRIAL).toEqual({ hitPointsOff: 3, harmlessOpener: "carry" });
  });

  it.each([
    ["claw-1", 6],
    ["rend-1", 11],
    ["sweep", 4],
    ["trait-melee", 7],
    ["trait-humanoid", 7],
  ])("takes 3 off an opening %s, and nothing off the next round", (card, full) => {
    const s = round(round(warden({ cards: [card, "claw-2"] })));
    expect(amounts(s)).toEqual([full - 3, 6]);
    expect(softened(s)).toEqual([true, false]);
    expect(s.opening).toBeUndefined();
  });

  it("leaves a battle without the reward at full strength", () => {
    const s = round(round(warden({ cards: ["rend-1", "claw-2"], opening: null })));
    expect(amounts(s)).toEqual([11, 6]);
    expect(softened(s)).toEqual([false, false]);
  });

  it("never takes a hit below 1", () => {
    const s = round(warden({ cards: ["claw-1"], opening: { ...SOFT, hitPointsOff: 99 } }));
    expect(amounts(s)).toEqual([1]);
    expect(s.heroes[0]?.hp).toBe(HP - 1);
  });

  it("shows the lighter number on the face-up card before the round is fought", () => {
    const s = warden({ cards: ["claw-1"] });
    const fighting = choose(s, "pad-a", "fight");
    expect(revealedCard(fighting)?.hit).toBe(3);
    expect(lastStandOf(s)).toEqual({ lastStand: { hitPointsOff: 3, opener: "coming" } });
    expect(lastStandOf(fighting)).toEqual({ lastStand: { hitPointsOff: 3, opener: "softened" } });
  });

  it("is used by a won opening round: the next blow is full", () => {
    const s = round(round(warden({ cards: ["claw-1", "claw-2"], rolls: [true, false] })));
    expect(s.opening).toBeUndefined();
    expect(amounts(s)).toEqual([undefined, 6]);
  });

  it("softens a guarded blow from the softened number", () => {
    const guarded = (opening: OpeningSoftening | null) =>
      round(
        warden({
          cards: ["rend-1"],
          opening,
          heroes: [hero("a", { canGuard: true, hp: HP, max: HP })],
        }),
        { kind: "guard" },
      );
    const [plain] = amounts(guarded(null)) as number[];
    const [soft] = amounts(guarded(SOFT)) as number[];
    // Rend 11 guards to a quarter or half of 11; the softened 8 to the same share of 8.
    expect([3, 6]).toContain(plain);
    expect([2, 4]).toContain(soft);
  });
});

describe("#1146 a harmless opening card (Howl)", () => {
  it("carry: waits through the Howl for the first blow, and no further", () => {
    let s = choose(warden({ cards: ["howl", "rend-1", "rend-2"] }), "pad-a", "fight");
    expect(lastStandOf(s)).toEqual({ lastStand: { hitPointsOff: 3, opener: "held" } });
    s = round(round(round(s)));
    expect(amounts(s)).toEqual([0, 8, 11]);
    expect(softened(s)).toEqual([false, true, false]);
    expect(s.opening).toBeUndefined();
  });

  it("carry: a Howl the heroes beat leaves it waiting too", () => {
    const s = round(round(warden({ cards: ["howl", "rend-1"], rolls: [true, false] })));
    expect(amounts(s)).toEqual([undefined, 8]);
  });

  it("spent: the Howl uses it up and the next blow is full", () => {
    const start = warden({ cards: ["howl", "rend-1"], opening: SPENT });
    const fighting = choose(start, "pad-a", "fight");
    expect(lastStandOf(fighting)).toEqual({ lastStand: { hitPointsOff: 3, opener: "wasted" } });
    const s = round(round(fighting));
    expect(amounts(s)).toEqual([0, 11]);
    expect(softened(s)).toEqual([false, false]);
  });
});

describe("#1146 retreat and Continue", () => {
  const lastBlows = (s: BattleState) =>
    s.log.filter((row) => row.kind === "battle.last-attack").map((row) => row.data.amount);

  it("a retreat gives it up: the parting blow is full strength", () => {
    const s = choose(warden({ cards: ["rend-1"] }), "pad-a", "retreat");
    expect(s.result?.kind).toBe("retreated");
    expect(lastBlows(s)).toEqual([11]);
    expect(s.opening).toBeUndefined();
  });

  it("a retreat after a Howl, still waiting, gives it up", () => {
    const s = choose(round(warden({ cards: ["howl", "rend-1"] })), "pad-a", "retreat");
    expect(lastBlows(s)).toEqual([11]);
    expect(s.opening).toBeUndefined();
  });

  it("a guard asked to cover the retreat takes a full-strength share", () => {
    const asked = choose(
      warden({ cards: ["rend-1"], heroes: [hero("a", { canGuard: true, hp: HP, max: HP })] }),
      "pad-a",
      "retreat",
    );
    expect(asked.node).toBe("retreat-guard");
    expect(lastStandOf(asked)).toEqual({});
    expect([3, 6]).toContain(lastBlows(coverRetreat(asked, "a", true))[0]);
  });

  it("a Continue keeps it waiting, and a Continue after it is spent brings none back", () => {
    const before = choose(warden({ cards: ["claw-1", "claw-2"] }), "pad-a", "fight");
    const resumed = continueBattle(saveBattle(before));
    expect(resumed.opening).toEqual(SOFT);
    const spent = continueBattle(saveBattle(round(resumed)));
    expect(spent.opening).toBeUndefined();
    expect(amounts(round(spent))).toEqual([3, 6]);
  });
});
