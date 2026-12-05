import { describe, expect, it } from "vitest";
import { initPlayState } from "../chapter/playState.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { TOMB_TUNING } from "../tomb/fixtures.ts";
import { buildTomb } from "../tomb/layout.ts";
import { HERALD } from "./fixtures.ts";
import { openQuestAt } from "./quest.ts";
import { configureQuests, ensureQuests } from "./store.ts";
import { applyQuestTestSeed } from "./testSeed.ts";

const fresh = () => initPlayState("quest-seed", PROVING_GROUNDS_PLAY);

describe("the test-only quest marker (TEST ONLY)", () => {
  it("EV-09: opens a quest only with the marker, and a wrong name throws", () => {
    // (a) the marker opens `herald` at the space, with the fixture's scene
    const a = fresh();
    applyQuestTestSeed(a, "x~test-quest:N-egans-end=herald~test-at:N-egans-end");
    expect(openQuestAt(a, "N-egans-end")).toBe("herald");
    expect(ensureQuests(a).defs.find((def) => def.id === "herald")?.scene).toEqual(HERALD);

    // (b) a seed with no marker changes nothing
    const b = fresh();
    const before = JSON.stringify(ensureQuests(b));
    applyQuestTestSeed(b, "x~test-at:N-egans-end~test-gold:hero-a=3");
    expect(JSON.stringify(ensureQuests(b))).toBe(before);

    // (c) an unknown quest throws, naming it
    expect(() => applyQuestTestSeed(fresh(), "x~test-quest:N-egans-end=nope")).toThrow(/nope/);
  });

  it("C4/10 EV-27: puts a quest item in a hero's hand, and a hero not at play throws", () => {
    const play = fresh();
    const hero = play.groups[0]?.heroIds[0] ?? "";
    applyQuestTestSeed(play, `x~test-quest-item:${hero}=tomas-map`);
    expect(ensureQuests(play).items[hero]).toEqual(["tomas-map"]);
    expect(() => applyQuestTestSeed(play, "x~test-quest-item:nobody=tomas-map")).toThrow(/nobody/);
  });

  it("C4/12: opens the pack's Tomb, or the test Tomb beside the pack's quests", () => {
    const play = fresh();
    configureQuests(play, {
      defs: [{ id: "herald", chapter: 1, scene: HERALD }],
      tombDefs: [{ id: "barrow", chapter: 2, item: "signet" }],
    });
    applyQuestTestSeed(play, "x~test-quest:N-egans-end=barrow");
    expect(openQuestAt(play, "N-egans-end")).toBe("barrow");

    applyQuestTestSeed(play, "x~test-quest:N-egans-end=crypt");
    expect(openQuestAt(play, "N-egans-end")).toBe("crypt");
    expect(ensureQuests(play).tombDefs?.map((def) => def.id)).toEqual(["barrow", "crypt"]);
  });

  it("C4/12 EV-04: ~test-tomb-reveal puts every room of a built Tomb on the map", () => {
    const play = fresh();
    ensureQuests(play).tombs = {
      barrow: {
        layout: buildTomb({ seed: "reveal", tuning: TOMB_TUNING }),
        level: 1,
        found: [0],
        cleared: [0],
        standing: {},
        exitFound: false,
      },
    };
    applyQuestTestSeed(play, "x~test-tomb-reveal");
    const record = ensureQuests(play).tombs?.barrow;
    expect(record?.found).toEqual(record?.layout.rooms.map((room) => room.id));
  });
});
