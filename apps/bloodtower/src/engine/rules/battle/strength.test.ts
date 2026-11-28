import { describe, expect, it } from "vitest";
import { CURSED_ADVANTAGE_LIMIT, countedAdvantages } from "../corruption/cursed.ts";
import { type Advantage, roundStrength } from "./strength.ts";

/** C4 / 05-cursed EV-01, EV-02, EV-06 (DEC-466): at most 4 Advantages count, the 4 that help most. */

const six: Advantage[] = [
  { id: "adv-a", value: 1 },
  { id: "adv-b", value: 1 },
  { id: "adv-c", value: 1 },
  { id: "adv-d", value: 2 },
  { id: "adv-e", value: 2 },
  { id: "adv-f", value: 3 },
];

describe("C4-05 EV-01 only 4 count", () => {
  it("a Cursed hero at fight 2 with six Advantages makes 2 + (3 + 2 + 2 + 1) = 10", () => {
    expect(roundStrength({ fight: 2, advantages: six, cursed: true }).strength).toBe(10);
  });
  it("a hero who is not Cursed counts all six: 12", () => {
    const round = roundStrength({ fight: 2, advantages: six, cursed: false });
    expect(round.strength).toBe(12);
    expect(round.counted).toHaveLength(6);
  });
  it("the limit is 4", () => {
    expect(CURSED_ADVANTAGE_LIMIT).toBe(4);
  });
});

describe("C4-05 EV-02 below 4 is untouched", () => {
  it("three Advantages all count for a Cursed hero", () => {
    const three = six.slice(3);
    const round = roundStrength({ fight: 2, advantages: three, cursed: true });
    expect(round.strength).toBe(2 + 2 + 2 + 3);
    expect(round.counted.map((a) => a.id).sort()).toEqual(["adv-d", "adv-e", "adv-f"]);
    expect(round.ignored).toEqual([]);
  });
  it("exactly four all count", () => {
    const round = roundStrength({ fight: 1, advantages: six.slice(2), cursed: true });
    expect(round.counted).toHaveLength(4);
    expect(round.ignored).toEqual([]);
  });
});

describe("C4-05 EV-06 the engine names the 4 that counted", () => {
  it("names the +3, the +2, the other +2 and one +1; the other two +1s are not named", () => {
    const round = roundStrength({ fight: 2, advantages: six, cursed: true });
    expect(round.counted.map((a) => a.id)).toEqual(["adv-f", "adv-d", "adv-e", "adv-a"]);
    expect(round.ignored.map((a) => a.id)).toEqual(["adv-b", "adv-c"]);
    expect(round.strength).toBe(10);
  });
  it("is the same for the same hand in any order of the list among equals (first listed wins a tie)", () => {
    const shuffled = [six[5], six[2], six[4], six[0], six[3], six[1]] as Advantage[];
    const round = roundStrength({ fight: 2, advantages: shuffled, cursed: true });
    expect(round.counted.map((a) => a.id)).toEqual(["adv-f", "adv-e", "adv-d", "adv-c"]);
  });
  it("countedAdvantages is the same choice on its own", () => {
    expect(countedAdvantages(six).counted).toHaveLength(4);
  });
});
