import { describe, expect, it } from "vitest";
import { TOMB_TUNING as TUNING } from "./fixtures.ts";
import { buildTomb, lastFork, shortestDepth, type TombLayout } from "./layout.ts";

const seeds = (count: number): string[] => Array.from({ length: count }, (_, i) => `seed-${i}`);

const onEdge = ({ x, y }: { x: number; y: number }): boolean =>
  x === 0 || y === 0 || x === 3 || y === 3;

const check = (tomb: TombLayout, sizes: number[]): void => {
  expect(sizes).toContain(tomb.rooms.length);
  const cells = [...tomb.rooms, tomb.exit].map((c) => `${c.x},${c.y}`);
  expect(new Set(cells).size).toBe(cells.length);
  for (const c of [...tomb.rooms, tomb.exit]) {
    expect(c.x >= 0 && c.x <= 3 && c.y >= 0 && c.y <= 3).toBe(true);
  }
  const entrance = tomb.rooms[0];
  expect(entrance && onEdge(entrance)).toBe(true);
  expect(entrance?.kind).toBe("nothing");
  const guardians = tomb.rooms.filter((r) => r.kind === "guardian");
  expect(guardians).toHaveLength(1);
  const depth = shortestDepth(tomb, guardians[0]?.id ?? -1);
  expect(depth).toBeGreaterThanOrEqual(2);
  expect(depth).toBeLessThanOrEqual(5);
  expect(tomb.rooms.some((r) => r.kind === "battle")).toBe(true);
  expect(tomb.rooms.some((r) => r.kind === "trap")).toBe(true);
  for (const room of tomb.rooms) {
    expect(["nothing", "battle", "trap", "guardian"]).toContain(room.kind);
    expect(Object.keys(room.doors).length).toBeLessThanOrEqual(3);
    expect(room.trap === null).toBe(room.kind !== "trap");
  }
  // Every room can be reached, and so can the Exit.
  for (const room of tomb.rooms) expect(shortestDepth(tomb, room.id)).toBeGreaterThanOrEqual(0);
  const exits = tomb.rooms.flatMap((r) => Object.values(r.doors)).filter((d) => d === "exit");
  expect(exits).toHaveLength(1);
};

describe("buildTomb", () => {
  it("builds 6 or 7 rooms at Standard, and when no length is set (C4/06 EV-01)", () => {
    const found = new Set<number>();
    for (const seed of seeds(100)) {
      const standard = buildTomb({ seed, tuning: TUNING, length: "standard" });
      check(standard, [6, 7]);
      expect(buildTomb({ seed, tuning: TUNING })).toEqual(standard);
      found.add(standard.rooms.length);
    }
    expect([...found].sort()).toEqual([6, 7]);
  });

  it("builds 4 or 5 rooms at Short (C4/06 EV-10)", () => {
    for (const seed of seeds(100)) {
      check(buildTomb({ seed, tuning: TUNING, length: "short" }), [4, 5]);
    }
  });

  it("deals the non-guardian rooms 40/30/30 (C4/06 EV-11)", () => {
    const counts = { nothing: 0, battle: 0, trap: 0 };
    let total = 0;
    const without: string[] = [];
    for (const seed of seeds(10_000)) {
      const { rooms } = buildTomb({ seed, tuning: TUNING });
      if (!["battle", "trap"].every((kind) => rooms.some((r) => r.kind === kind))) {
        without.push(seed);
      }
      for (const room of rooms) {
        if (room.kind === "guardian") continue;
        counts[room.kind] += 1;
        total += 1;
      }
    }
    // Every tomb holds at least one battle and one trap.
    expect(without).toEqual([]);
    expect(Math.abs(counts.nothing / total - 0.4)).toBeLessThan(0.02);
    expect(Math.abs(counts.battle / total - 0.3)).toBeLessThan(0.02);
    expect(Math.abs(counts.trap / total - 0.3)).toBeLessThan(0.02);
  });

  it("gets a door's hint wrong 1 time in 5, and a hint is a room kind only (C4/06 EV-03)", () => {
    let wrong = 0;
    let doors = 0;
    for (const seed of seeds(2_000)) {
      for (const room of buildTomb({ seed, tuning: TUNING }).rooms) {
        if (room.id === 0) continue;
        expect(["nothing", "battle", "trap"]).toContain(room.hint);
        const truth = room.kind === "guardian" ? "battle" : room.kind;
        if (room.hint !== truth) wrong += 1;
        doors += 1;
      }
    }
    expect(doors).toBeGreaterThanOrEqual(10_000);
    expect(Math.abs(wrong / doors - 0.2)).toBeLessThan(0.01);
  });

  it("deals both traps, each fixed at the build (C4/06 EV-22)", () => {
    const traps = new Set<string>();
    for (const seed of seeds(50)) {
      const tomb = buildTomb({ seed, tuning: TUNING });
      expect(buildTomb({ seed, tuning: TUNING })).toEqual(tomb);
      for (const room of tomb.rooms) if (room.trap) traps.add(room.trap);
    }
    expect([...traps].sort()).toEqual(["falling-rocks", "pit"]);
  });
});

describe("lastFork (#1434)", () => {
  const layout: TombLayout = {
    rooms: [
      {
        id: 0,
        x: 0,
        y: 0,
        doors: { left: 1, right: 2 },
        kind: "nothing",
        trap: null,
        hint: "nothing",
      },
      { id: 1, x: 1, y: 0, doors: { ahead: 3 }, kind: "nothing", trap: null, hint: "nothing" },
      {
        id: 2,
        x: 0,
        y: 1,
        doors: { left: 4, right: 5 },
        kind: "nothing",
        trap: null,
        hint: "nothing",
      },
      { id: 3, x: 2, y: 0, doors: {}, kind: "guardian", trap: null, hint: "battle" },
      { id: 4, x: 1, y: 1, doors: { ahead: 6 }, kind: "trap", trap: "pit", hint: "trap" },
      { id: 5, x: 0, y: 2, doors: {}, kind: "nothing", trap: null, hint: "nothing" },
      { id: 6, x: 2, y: 1, doors: {}, kind: "nothing", trap: null, hint: "nothing" },
    ],
    exit: { x: 3, y: 3 },
  };

  it("returns null for rooms with doors and for the guardian room", () => {
    const state = { found: [0, 1, 2, 3, 4], cleared: [0, 1, 2], exitFound: false };
    expect(lastFork(layout, 0, state)).toBeNull();
    expect(lastFork(layout, 1, state)).toBeNull();
    expect(lastFork(layout, 2, state)).toBeNull();
    expect(lastFork(layout, 4, state)).toBeNull();
    expect(lastFork(layout, 3, state)).toBeNull();
  });

  it("returns the nearest fork above a dead end, not the entrance", () => {
    const state = { found: [0, 2, 4, 6], cleared: [0, 2, 4, 6], exitFound: false };
    expect(lastFork(layout, 6, state)).toBe(2);
  });

  it("skips a fork whose other branches are exhausted and walks up to an open fork", () => {
    const state = { found: [0, 2, 4, 5, 6], cleared: [0, 2, 4, 5, 6], exitFound: false };
    expect(lastFork(layout, 5, state)).toBe(0);
    expect(lastFork(layout, 6, state)).toBe(0);
  });

  it("stops at a fork whose other branch still has an uncleared room", () => {
    const state = { found: [0, 2, 4, 5, 6], cleared: [0, 2, 5, 6], exitFound: false };
    expect(lastFork(layout, 5, state)).toBe(2);
  });

  it("finds a fork for every non-guardian dead end across generated tombs", () => {
    let deadEnds = 0;
    for (const seed of seeds(100)) {
      const tomb = buildTomb({ seed, tuning: TUNING });
      for (const room of tomb.rooms) {
        if (room.kind === "guardian" || Object.keys(room.doors).length > 0) continue;
        deadEnds += 1;
        const fork = lastFork(tomb, room.id, {
          found: [0, room.id],
          cleared: [0, room.id],
          exitFound: false,
        });
        expect(fork).not.toBeNull();
        expect(fork).not.toBe(room.id);
      }
    }
    expect(deadEnds).toBeGreaterThan(0);
  });
});
