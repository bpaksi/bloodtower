import type { TombScene, TowerScene } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TombBoard } from "./TombBoard.tsx";
import { TowerBoard } from "./TowerBoard.tsx";

/* The Tomb and the Tower as the TV draws them with no timeline bound (#1409, #1411, #1412). */

const battle = createElement("div", { "data-battle": "" });
const count = (html: string, part: string) => html.split(part).length - 1;

const tomb = (view: TombScene["view"], open: string[] = ["ahead"], over: object = {}) =>
  renderToStaticMarkup(
    createElement(TombBoard, {
      battle,
      tomb: {
        questId: "barrow",
        view,
        roomsFound: 2,
        discovery: null,
        advantage: 0,
        rooms: [
          { number: 1, x: 1, y: 3, doors: ["north"], current: false },
          { number: 2, x: 1, y: 2, doors: ["north"], current: true },
        ],
        exit: { x: 3, y: 0, current: false },
        corridors: ["left", "ahead", "right"].map((direction) => ({
          direction,
          open: open.includes(direction),
        })),
        heard: null,
        trap: view === "trap" ? { kind: "pit", heroes: [], wait: null } : null,
        signet: null,
        ...over,
      } as unknown as TombScene,
    }),
  );

const tower = (view: TowerScene["view"], level: 1 | 2 | 3 = 1) =>
  renderToStaticMarkup(
    createElement(TowerBoard, {
      battle,
      tower: {
        groupId: "g",
        view,
        level,
        levelName: (["basement", "main", "tower"] as const)[level - 1],
        roomsFound: 1,
        discovery: null,
        rooms: [{ key: `${level}-1`, kind: "guard", current: true, cleared: false }],
        heroes: [],
      } as unknown as TowerScene,
    }),
  );

describe("the Tomb beside its floor plan", () => {
  it("keeps the plan, with the way they face, in every view", () => {
    for (const view of ["corridors", "threshold", "trap", "battle", "signet", "exit"] as const) {
      const html = tomb(view);
      expect(count(html, "data-tomb-map="), view).toBe(1);
      expect(html, view).toContain('data-facing="north"');
      expect(html, view).not.toContain("data-live-picture");
    }
    expect(tomb("battle")).toContain("data-battle");
  });

  it("shows three panels, one open for each door that leads on", () => {
    for (const open of [["left"], ["left", "right"], ["left", "ahead", "right"]]) {
      const html = tomb("corridors", open);
      expect(count(html, "data-bay=")).toBe(3);
      expect(count(html, "data-bay-open=")).toBe(open.length);
      expect(count(html, '-corridor" src=')).toBe(open.length);
      expect(count(html, '-wall" src=')).toBe(3 - open.length);
    }
  });
});

describe("the Tower's levels", () => {
  it("are the Tower's own still, graded by level, and never the Tomb's corridor", () => {
    for (const [level, name] of [
      [1, "basement"],
      [2, "main"],
      [3, "tower"],
    ] as const) {
      const html = tower("door", level);
      expect(html).toContain("painting.ch3-the-tower.webp");
      expect(html).toContain(`"${name}"`);
      expect(html).toContain("data-tower-map");
      expect(html).not.toContain("keep-crypt");
    }
  });

  it("give the Warden the whole TV: no floor plan and no parchment", () => {
    const html = tower("warden", 3);
    expect(html).toContain('data-tower-painting="foe.warden~phase-1"');
    expect(html).not.toContain("data-tower-map");
    expect(html).not.toContain("bt-tomb-page");
    expect(tower("battle")).toContain("data-tower-map");
  });
});
