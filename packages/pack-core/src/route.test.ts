import { describe, expect, it } from "vitest";
import {
  type PackRoute,
  packRouteSchema,
  RUINED_KEEP_ROUTE,
  routeFromPack,
  routeIssues,
  storyRouteOf,
} from "./route.ts";

const chapter = (index: number, ...ids: string[]) => ({
  index,
  quests: ids.map((id) => ({ id })),
});

describe("the Ruined Keep's route (DEC-967)", () => {
  it("is recognised by its six quests in their three chapters", () => {
    expect(
      storyRouteOf([
        chapter(1, "herald", "ambush"),
        chapter(2, "barrow", "shrine"),
        chapter(3, "lock", "last-stand"),
      ]),
    ).toBe(RUINED_KEEP_ROUTE);
  });

  it("is not given to any other story or a story with a quest moved", () => {
    expect(storyRouteOf([chapter(1, "a"), chapter(2, "b"), chapter(3, "c")])).toBeNull();
    expect(
      storyRouteOf([
        chapter(1, "herald", "ambush"),
        chapter(2, "barrow"),
        chapter(3, "lock", "last-stand", "shrine"),
      ]),
    ).toBeNull();
    expect(storyRouteOf([chapter(1, "herald", "ambush")])).toBeNull();
  });

  it("makes The Barrow and The Lock required and the Shrine and Last Stand detours", () => {
    expect(RUINED_KEEP_ROUTE.required).toEqual({
      1: ["herald", "ambush"],
      2: ["barrow"],
      3: ["lock"],
    });
    expect(RUINED_KEEP_ROUTE.detours.map((d) => d.id)).toEqual(["shrine", "last-stand"]);
    expect(RUINED_KEEP_ROUTE.unlockQuest).toBe("lock");
  });
});

describe("a pack's own route (DEC-1043)", () => {
  const roads = chapter(1, "herald", "ambush");
  const keep = chapter(2, "barrow", "grain-cache");
  const tower = chapter(3, "shrine", "lock", "last-stand");
  const chapters = [roads, keep, tower];
  const route = (over: object = {}): PackRoute =>
    packRouteSchema.parse({
      required: ["herald", "ambush", "barrow", "lock"],
      detours: [
        { id: "grain-cache" },
        { id: "shrine", unlocks_after: "barrow" },
        { id: "last-stand", unlocks_after: "barrow" },
      ],
      unlock_quest: "lock",
      warden_roams_after: "barrow",
      ...over,
    });
  const messages = (over: object, at = chapters) =>
    routeIssues(route(over), at).map((row) => row.message);

  it("reads each quest's chapter from the chapter that lists it", () => {
    expect(routeIssues(route(), chapters)).toEqual([]);
    expect(routeFromPack(route(), chapters)).toEqual({
      required: { 1: ["herald", "ambush"], 2: ["barrow"], 3: ["lock"] },
      detours: [
        { id: "grain-cache", chapter: 2 },
        { id: "shrine", chapter: 3 },
        { id: "last-stand", chapter: 3 },
      ],
      unlockQuest: "lock",
      wardenRoamsAfter: "barrow",
    });
  });

  it("says a route with no roaming trigger has none, which is not the same as an old save", () => {
    const { warden_roams_after: _none, ...rest } = route();
    expect(routeFromPack(packRouteSchema.parse(rest), chapters).wardenRoamsAfter).toBeNull();
  });

  it("goes by the chapters' index, not their order in the file", () => {
    expect(routeIssues(route(), [...chapters].reverse())).toEqual([]);
    expect(
      messages({}, [{ ...roads, index: 3 }, keep, { ...tower, index: 1 }]).length,
    ).toBeGreaterThan(0);
  });

  it("refuses a quest that waits for one of its own chapter: its token would never go down", () => {
    expect(
      messages({}, [
        roads,
        chapter(2, "barrow", "grain-cache", "shrine"),
        chapter(3, "lock", "last-stand"),
      ]),
    ).toEqual([
      "P2-1: shrine unlocks after barrow, which is not a required quest of an earlier chapter.",
    ]);
  });

  it("refuses a detour that waits for another detour", () => {
    expect(
      messages({
        detours: [
          { id: "grain-cache" },
          { id: "shrine", unlocks_after: "grain-cache" },
          { id: "last-stand" },
        ],
      }),
    ).toEqual([expect.stringContaining("shrine unlocks after grain-cache")]);
  });

  it("wants every chapter quest in the route once, and no other", () => {
    expect(messages({}, [...chapters.slice(0, 2), chapter(3, "lock", "last-stand")])).toEqual(
      expect.arrayContaining(["P2-1: the route names shrine, which no chapter lists."]),
    );
    expect(messages({ detours: [{ id: "shrine" }, { id: "last-stand" }] })).toEqual([
      "P2-1: quest grain-cache is neither required nor a detour.",
    ]);
    const twice = [{ id: "grain-cache" }, { id: "shrine" }, { id: "last-stand" }];
    expect(messages({ detours: [...twice, { id: "shrine" }] })).toEqual([
      "P2-1: quest shrine is in the route more than once.",
    ]);
    expect(messages({ required: ["herald", "herald", "ambush", "barrow", "lock"] })).toEqual([
      "P2-1: quest herald is in the route more than once.",
    ]);
    expect(messages({ detours: [...twice, { id: "barrow" }] })).toEqual([
      "P2-1: quest barrow is in the route more than once.",
    ]);
    expect(messages({}, [roads, chapter(2, "barrow", "grain-cache", "ambush"), tower])).toEqual([
      "P2-1: quest ambush is in the chapters more than once.",
    ]);
  });

  it("wants a required quest in every chapter, and the unlock quest alone in the last", () => {
    const detours = ["grain-cache", "shrine", "last-stand", "barrow"].map((id) => ({ id }));
    expect(
      messages({ required: ["herald", "ambush", "lock"], detours, warden_roams_after: "ambush" }),
    ).toEqual(["P2-1: chapter 2 has no required quest, so it could not end."]);
    expect(messages({ unlock_quest: "barrow" })).toEqual([
      expect.stringContaining("the last chapter's one required quest is barrow"),
    ]);
    expect(
      messages({
        required: ["herald", "ambush", "barrow", "lock", "last-stand"],
        detours: [{ id: "grain-cache" }, { id: "shrine" }],
      }),
    ).toEqual([expect.stringContaining("the last chapter's one required quest is lock")]);
  });

  it("wants the Warden to roam after a required quest before the last chapter", () => {
    for (const id of ["lock", "grain-cache", "nobody"]) {
      expect(messages({ warden_roams_after: id }), id).toEqual([
        `P2-1: ${id} is not a required quest of a chapter before the last.`,
      ]);
    }
  });
});
