import { describe, expect, it } from "vitest";
import { dealTower, TOWER_LEVELS } from "./deal.ts";
import { TOWER_TUNING } from "./fixtures.ts";

const deal = (seed: string) => dealTower(seed, TOWER_TUNING);

describe("the Tower's deal (C5 / 01)", () => {
  it("EV-03: the same seed deals the same Tower", () => {
    expect(deal("c501")).toEqual(deal("c501"));
    const others = new Set(
      Array.from({ length: 20 }, (_, i) => JSON.stringify(deal(`other-${i}`))),
    );
    expect(others.size).toBeGreaterThan(1);
  });

  it("EV-06: each level is a guard, trap or shrine twice, then a stair guard; The Warden at the top", () => {
    expect(TOWER_LEVELS).toEqual(["basement", "main", "tower"]);
    for (let i = 0; i < 100; i++) {
      const { levels } = deal(`c501-${i}`);
      expect(levels).toHaveLength(3);
      for (const [at, rooms] of levels.entries()) {
        expect(rooms).toHaveLength(3);
        for (const kind of rooms.slice(0, 2)) expect(["guard", "trap", "shrine"]).toContain(kind);
        expect(rooms[2]).toBe(at === 2 ? "warden" : "stair_guard");
      }
    }
  });

  it("EV-07: under The Warden (level 5) the guards and stair guards are level 3", () => {
    for (let i = 0; i < 100; i++) expect(deal(`c501-${i}`).guardLevel).toBe(3);
  });

  it("EV-08: rooms 1 and 2 are each kind one time in three", () => {
    const counts: Record<string, number> = { guard: 0, trap: 0, shrine: 0 };
    let rooms = 0;
    // 10,000 levels: 3,334 Towers of three.
    for (let i = 0; i < 3334; i++) {
      for (const level of deal(`rate-${i}`).levels) {
        for (const kind of level.slice(0, 2)) {
          counts[kind] = (counts[kind] ?? 0) + 1;
          rooms += 1;
        }
      }
    }
    for (const kind of ["guard", "trap", "shrine"]) {
      expect((counts[kind] ?? 0) / rooms).toBeGreaterThan(1 / 3 - 0.02);
      expect((counts[kind] ?? 0) / rooms).toBeLessThan(1 / 3 + 0.02);
    }
  });
});
