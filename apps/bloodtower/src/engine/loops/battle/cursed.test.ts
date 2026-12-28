import { describe, expect, it } from "vitest";
import { cards, config, hero, pickAndStrike as pick } from "./fixtures.ts";
import { choose, startBattle } from "./index.ts";

/** C4 / 05-cursed EV-01 and EV-06 inside the loop: the round's strength, and the record of the 4. */

const advantages = [
  { id: "adv-a", value: 1 },
  { id: "adv-b", value: 1 },
  { id: "adv-c", value: 1 },
  { id: "adv-d", value: 2 },
  { id: "adv-e", value: 2 },
  { id: "adv-f", value: 3 },
];

const attackOnce = (cursed: boolean) => {
  const s = startBattle(
    config({
      heroes: [hero("a", { fight: 2, advantages, cursed })],
      foe: { id: "o", level: 2, wounds: 30, cards: cards() },
      script: { rolls: [true] },
    }),
  );
  return pick(choose(s, "pad-a", "fight"), "a", { kind: "attack" });
};

describe("C4-05 EV-01 the round's strength counts 4 Advantages for a Cursed hero", () => {
  it("2 + (3 + 2 + 2 + 1) = 10, and a won round cuts half of that (5)", () => {
    const s = attackOnce(true);
    const row = s.log.find((e) => e.kind === "round.result");
    expect(row?.data).toMatchObject({ won: true, strength: 10, cut: 5 });
    expect(s.foe.wounds).toBe(25);
  });
  it("a hero who is not Cursed counts all six: 12", () => {
    const row = attackOnce(false).log.find((e) => e.kind === "round.result");
    expect(row?.data).toMatchObject({ strength: 12, cut: 6 });
  });
});

describe("C4-05 EV-06 the round record names the 4 that counted", () => {
  it("lists the +3, the +2, the other +2 and one +1; the other two +1s are not named", () => {
    const row = attackOnce(true).log.find((e) => e.kind === "round.result");
    expect(row?.data.counted).toEqual({ a: ["adv-f", "adv-d", "adv-e", "adv-a"] });
    expect(row?.data.ignored).toEqual({ a: ["adv-b", "adv-c"] });
    expect(row?.data.strength).toBe(10);
  });
  it("a hero who does not attack counts nothing and is not named", () => {
    const s = startBattle(
      config({
        heroes: [hero("a", { advantages, cursed: true, canGuard: true }), hero("b")],
        script: { rolls: [true] },
      }),
    );
    const done = pick(pick(choose(s, "pad-a", "fight"), "a", { kind: "guard" }), "b", {
      kind: "attack",
    });
    const row = done.log.find((e) => e.kind === "round.result");
    expect(row?.data.counted).toEqual({});
    expect(row?.data.strength).toBe(2);
  });
});
