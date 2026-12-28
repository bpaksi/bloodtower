import { describe, expect, it } from "vitest";
import { parseAuthoring } from "./authoring.ts";
import {
  addPoint,
  change,
  drawnPoints,
  editingOf,
  isStale,
  MAX_POINTS,
  movePoint,
  removePoint,
  shadowIssues,
  startShadow,
  undo,
} from "./shadow.ts";

const PAINTING = "a".repeat(64);

describe("a shadow", () => {
  it("leaves the other mood's shape alone when one is edited", () => {
    const hungry = startShadow("hungry", PAINTING);
    const furious = startShadow("furious", PAINTING);
    const before = structuredClone(furious);
    movePoint(hungry, 0, { x: 0.9, y: 0.9 });
    expect(furious).toEqual(before);
    expect(hungry).toEqual(startShadow("hungry", PAINTING));
  });

  it("undoes a whole drag as one step", () => {
    const start = startShadow("hungry", PAINTING);
    let editing = editingOf(start);
    editing = change(editing, movePoint(editing.now, 1, { x: 0.4, y: 0.4 }), "point 1");
    editing = change(editing, movePoint(editing.now, 1, { x: 0.5, y: 0.5 }), "point 1");
    editing = change(editing, { ...editing.now, opacity: 0.2 }, "opacity");
    expect(undo(editing).now.points[1]).toEqual({ x: 0.5, y: 0.5 });
    expect(undo(undo(editing)).now).toEqual(start);
    expect(undo(undo(undo(editing))).now).toEqual(start);
  });

  it("adds and removes points within its limits, kept inside the painting", () => {
    let shadow = startShadow("hungry", PAINTING);
    expect(movePoint(shadow, 0, { x: -1, y: 2 }).points[0]).toEqual({ x: 0, y: 1 });
    shadow = removePoint(removePoint(shadow, 0), 0);
    expect(shadow.points).toHaveLength(3);
    for (let at = 0; at < 40; at++) shadow = addPoint(shadow, 0);
    expect(shadow.points).toHaveLength(MAX_POINTS);
    expect(shadowIssues(shadow)).toEqual([]);
  });

  it("draws an edge point outside the frame so a soft edge does not fade there", () => {
    const [first] = drawnPoints(startShadow("hungry", PAINTING), 1000, 500);
    expect(first?.x).toBeLessThan(0);
    expect(first?.y).toBe(225);
  });

  it("is stale over another painting", () => {
    const shadow = startShadow("hungry", PAINTING);
    expect(isStale(shadow, PAINTING)).toBe(false);
    expect(isStale(shadow, "b".repeat(64))).toBe(true);
  });

  it("is refused in a sidecar when it is damaged or badly named", () => {
    const good = startShadow("hungry", PAINTING);
    expect(parseAuthoring({ version: 1, shadows: { "bd.keep/hungry": good } }).ok).toBe(true);
    for (const shadows of [
      { "bd.keep/watching": good },
      { "bd.keep/hungry": { ...good, opacity: 2 } },
      { "bd.keep/hungry": { ...good, points: good.points.slice(0, 2) } },
      { "bd.keep/hungry": { ...good, painting: "" } },
      { "bd.keep/hungry": { ...good, colour: "red" } },
      [good],
    ]) {
      expect(parseAuthoring({ version: 1, shadows }).ok).toBe(false);
    }
  });
});
