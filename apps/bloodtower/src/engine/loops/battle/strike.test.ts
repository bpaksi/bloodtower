import { describe, expect, it } from "vitest";
import type { LoopFrame } from "../../loop/types.ts";
import { config, hero } from "./fixtures.ts";
import {
  type BattleState,
  choose,
  continueBattle,
  pick,
  pickFor,
  revealedCard,
  STRIKE_FALLBACK_SECONDS,
  saveBattle,
  startBattle,
  strike,
  strikeHeroes,
  tick,
  waitingFor,
  withAutoResolve,
} from "./loop.ts";
import {
  applyBattleSilence,
  type BattleLocal,
  holdBattleSilence,
  openBattleSilence,
} from "./play.ts";

/* #1402: DEC-331 (a hero taps Strike), DEC-560 (who is shown it), DEC-643 (a spell kill asks none). */

const attack = { kind: "attack" } as const;

const fighting = (over: Parameters<typeof config>[0] = {}): BattleState =>
  choose(startBattle(config(over)), "pad-a", "fight");

/** Both picks in, b's last. */
const ready = (): BattleState => pick(pick(fighting(), "a", attack), "b", attack);

const rounds = (s: BattleState) => s.log.filter((row) => row.kind === "round.result").length;

describe("the round waits for Strike (DEC-331)", () => {
  it("the last pick enters strike and rolls nothing, with the card still face-up", () => {
    const s = ready();
    expect(s.node).toBe("strike");
    expect(rounds(s)).toBe(0);
    expect(waitingFor(s)).toEqual([]);
    expect(revealedCard(s)).not.toBeNull();
    expect(s.lastPicker).toBe("b");
  });

  it("the tap resolves the round once: a second one changes nothing", () => {
    const after = strike(ready(), "pad-b");
    expect(rounds(after)).toBe(1);
    expect(after.node).toBe("choice");
    expect(strike(after, "pad-b")).toBe(after);
    expect(strike(after, "pad-a")).toBe(after);
  });

  it("is the last picker's alone, then every standing hero's after the fallback (DEC-560)", () => {
    const s = ready();
    expect(strikeHeroes(s)).toEqual(["b"]);
    expect(strike(s, "pad-a")).toBe(s);
    const early = tick(s, STRIKE_FALLBACK_SECONDS - 1);
    expect(strikeHeroes(early)).toEqual(["b"]);
    const late = tick(s, STRIKE_FALLBACK_SECONDS);
    expect(strikeHeroes(late)).toEqual(["a", "b"]);
    expect(rounds(strike(late, "pad-a"))).toBe(1);
  });

  it("follows a Pick for to the hero it was made for", () => {
    const silent = tick(pick(fighting(), "a", attack), 30);
    const s = pickFor(silent, { deviceId: "pad-a", heroId: "b" });
    expect(s.node).toBe("strike");
    expect(strikeHeroes(s)).toEqual(["b"]);
  });

  it("is not asked when the picked spells fell the foe (DEC-643)", () => {
    let s = fighting({
      foe: { ...config().foe, wounds: 4 },
      heroes: [hero("a", { spells: ["lightning"] }), hero("b")],
    });
    s = pick(s, "a", { kind: "spell", spell: "lightning" });
    s = pick(s, "b", attack);
    expect(s.node).toBe("closed");
    expect(s.result?.kind).toBe("won");
  });

  it("a Continue restores the step, and the fallback starts again (DEC-675)", () => {
    const s = continueBattle(saveBattle(tick(ready(), STRIKE_FALLBACK_SECONDS)));
    expect(s.node).toBe("strike");
    expect(strikeHeroes(s)).toEqual(["b"]);
    expect(rounds(s)).toBe(0);
    expect(rounds(strike(s, "pad-b"))).toBe(1);
  });
});

/** The play loop's frame around a battle at Strike, as the host's timer reads it. */
const framed = (battle: BattleState): LoopFrame[] => [
  { loopId: "battle", local: { groupId: "g", beats: [], battle } } as unknown as LoopFrame,
];
const inFrame = (stack: LoopFrame[]): BattleState => {
  const local = stack[0]?.local as BattleLocal;
  return local.battle;
};

describe("the host's Strike fallback", () => {
  it("expires even when the silent seat is tuned shorter than the fallback", () => {
    const short = ready();
    short.tuning.silentSeatSeconds = 2;
    const stack = framed(short);
    const key = openBattleSilence(stack)?.key ?? "";
    expect(applyBattleSilence(stack, key)).toBe(true);
    expect(strikeHeroes(inFrame(stack))).toEqual(["a", "b"]);
    expect(openBattleSilence(stack)).toBeNull();
    expect(applyBattleSilence(stack, key)).toBe(false);
  });

  it("is never run out by a held count alone: only the logged expiry does that", () => {
    const stack = framed(ready());
    holdBattleSilence(stack, openBattleSilence(stack)?.key ?? "", 60);
    expect(strikeHeroes(inFrame(stack))).toEqual(["b"]);
    expect(openBattleSilence(stack)?.seconds).toBeGreaterThan(0);
  });

  it("is not asked of a replayed log from before Strike", () => {
    const s = withAutoResolve(ready);
    expect(s.node).toBe("choice");
    expect(rounds(s)).toBe(1);
    expect(ready().node).toBe("strike");
  });

  it.each([
    ["Ward", { ward: true }],
    ["Colossus", { colossus: true }],
  ])("still asks Strike when %s keeps the spell from felling the foe", (_name, foe) => {
    let s = fighting({
      foe: { ...config().foe, wounds: 4, ...foe },
      heroes: [hero("a", { spells: ["lightning"] }), hero("b")],
    });
    s = pick(s, "a", { kind: "spell", spell: "lightning" });
    s = pick(s, "b", attack);
    expect(s.node).toBe("strike");
  });
});
