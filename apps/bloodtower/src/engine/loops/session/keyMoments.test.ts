import { describe, expect, it } from "vitest";
import { POTION } from "../../rules/items/index.ts";
import { type ChapterPlan, configureChapters, tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import {
  ensureClock,
  heroSheet,
  markQuestWon,
  setBuildingSkulls,
  setHeroSheet,
} from "../day/clock.ts";
import { questPlay } from "../quest/fixtures.ts";
import {
  ensureQuests,
  type QuestStore,
  restoreQuests,
  snapshotQuests,
  tallyBattle,
} from "../quest/store.ts";
import type { TombRecord } from "../tomb/record.ts";
import { endStats } from "./hub.ts";
import { momentsBetween, snapshotMoments } from "./keyMoments.ts";
import type { ShellState } from "./state.ts";

/*
 * Key moments from a step's before and after (Q-C3-18, Gamewright 2026-11-23): each new moment
 * is one effect with its day and the C3/17 fill-ins.
 */

const PLAN: ChapterPlan = {
  c3EndAfterChapter1: true,
  sealBreakMin: 2,
  foeLevel: { chapter1: 1, perChapter: 1 },
  seals: [{ id: "seal-a", name: "Seal A", glyph: "glyph-a", boon: "boon-a" }],
  chapters: [{ id: "ch-1", index: 1, kingdoms: ["N"], quests: [] }],
};

const shellOf = (play: PlayState, gameId: string | null = "game-1"): ShellState =>
  ({
    play,
    activeGameId: gameId,
    stories: [{ heroes: [{ id: "hero-a", name: "Arisilon" }] }],
  }) as unknown as ShellState;

const setUp = () => {
  const { play } = questPlay(["hero-a", "hero-b"]);
  play.dayNumber = 3;
  ensureClock(play);
  configureChapters(play, PLAN);
  const building = play.content.board.spaces.find((space) => space.building);
  if (!building) throw new Error("The test board needs a building.");
  return { play, shell: shellOf(play), building };
};

describe("key moments from a step (Q-C3-18)", () => {
  it("names each of the five kinds with its day, in the Q-C3-18 order", () => {
    const { play, shell, building } = setUp();
    ensureQuests(play).bySpace[building.id] = "herald";
    const before = snapshotMoments(shell);

    ensureQuests(play).done.push("herald");
    ensureQuests(play).items["hero-a"] = ["tomas-map"];
    setHeroSheet(play, "hero-b", { ...heroSheet(ensureClock(play), "hero-b"), items: [POTION] });
    setBuildingSkulls(play, building.id, 4);
    setHeroSheet(play, "hero-a", {
      ...heroSheet(ensureClock(play), "hero-a"),
      corruptions: 1,
      named: ["cruel"],
    });
    tryChapters(play)?.nodes.push("won");

    const moments = momentsBetween(shell, before, snapshotMoments(shell));
    expect(moments.map((row) => row.moment)).toEqual([
      "quest-done",
      "item-gained",
      "item-gained",
      "building-fallen",
      "corruption-taken",
      "chapter-won",
    ]);
    expect(moments.every((row) => row.day === 3 && row.gameId === "game-1")).toBe(true);
    expect(moments[0]).toMatchObject({ questId: "herald", quest: building.name });
    expect(moments[1]).toMatchObject({ heroId: "hero-a", hero: "Arisilon", item: "tomas-map" });
    expect(moments[2]).toMatchObject({ heroId: "hero-b", hero: "hero-b", item: "Healing potion" });
    expect(moments[3]).toMatchObject({ spaceId: building.id, building: building.name });
    expect(moments[4]).toMatchObject({ heroId: "hero-a", corruptionId: "cruel" });
    expect(moments[5]).toMatchObject({ chapter: 1 });
  });

  it("a step that changes nothing makes no moment", () => {
    const { shell } = setUp();
    const before = snapshotMoments(shell);
    expect(momentsBetween(shell, before, snapshotMoments(shell))).toEqual([]);
  });

  it("counts repeats: a second potion is one more moment, a used one is none", () => {
    const { play, shell } = setUp();
    const sheet = () => heroSheet(ensureClock(play), "hero-a");
    setHeroSheet(play, "hero-a", { ...sheet(), items: [POTION] });
    const before = snapshotMoments(shell);
    setHeroSheet(play, "hero-a", { ...sheet(), items: [POTION, POTION] });
    expect(momentsBetween(shell, before, snapshotMoments(shell))).toHaveLength(1);
    const after = snapshotMoments(shell);
    setHeroSheet(play, "hero-a", { ...sheet(), items: [POTION] });
    expect(momentsBetween(shell, after, snapshotMoments(shell))).toEqual([]);
  });

  it("a cleansed corruption, or a building already fallen, is no moment", () => {
    const { play, shell, building } = setUp();
    const sheet = () => heroSheet(ensureClock(play), "hero-a");
    setHeroSheet(play, "hero-a", { ...sheet(), corruptions: 2 });
    setBuildingSkulls(play, building.id, 4);
    const before = snapshotMoments(shell);
    setHeroSheet(play, "hero-a", { ...sheet(), corruptions: 1 });
    setBuildingSkulls(play, building.id, 5);
    expect(momentsBetween(shell, before, snapshotMoments(shell))).toEqual([]);
  });

  it("a day before day 1 is null, never 0", () => {
    const { play, shell } = setUp();
    play.dayNumber = 0;
    const before = snapshotMoments(shell);
    ensureQuests(play).done.push("ambush");
    const [moment] = momentsBetween(shell, before, snapshotMoments(shell));
    expect(moment).toMatchObject({ moment: "quest-done", day: null, quest: "ambush" });
  });

  it("no game id, no snapshot, or a new play object (Continue) makes no moment", () => {
    const { play, shell } = setUp();
    const before = snapshotMoments(shell);
    ensureQuests(play).done.push("herald");
    const after = snapshotMoments(shell);
    expect(momentsBetween(shellOf(play, null), before, after)).toEqual([]);
    expect(momentsBetween(shell, null, after)).toEqual([]);
    const rebuilt = questPlay(["hero-a", "hero-b"]).play;
    ensureClock(rebuilt);
    expect(momentsBetween(shell, before, snapshotMoments(shellOf(rebuilt)))).toEqual([]);
  });
});

describe("C4/08 EV-04 the battle and Tomb key moments (DEC-955)", () => {
  /** A Tomb the party is in: the entrance, a guard and the guardian (room 2). */
  const tombWith = (found: number[], cleared: number[]): TombRecord => ({
    layout: {
      length: "short",
      rooms: [
        { id: 0, kind: "entrance", doors: [1] },
        { id: 1, kind: "guard", doors: [0, 2] },
        { id: 2, kind: "guardian", doors: [1] },
      ],
    } as unknown as TombRecord["layout"],
    level: 1,
    found,
    cleared,
    standing: {},
    exitFound: false,
  });
  const idsOf = (shell: ShellState, before: ReturnType<typeof snapshotMoments>) =>
    momentsBetween(shell, before, snapshotMoments(shell)).map((row) => row.moment);

  it("the first battle won is km.battle_won; a second win adds nothing", () => {
    const { play, shell } = setUp();
    const before = snapshotMoments(shell);
    ensureQuests(play).battles = { won: 1, retreated: 0, fallen: 0 };
    expect(idsOf(shell, before)).toEqual(["km.battle_won"]);
    const again = snapshotMoments(shell);
    ensureQuests(play).battles = { won: 2, retreated: 0, fallen: 0 };
    expect(idsOf(shell, again)).toEqual([]);
  });

  it("a Tomb whose guardian room is cleared is km.tomb_cleared, once", () => {
    const { play, shell } = setUp();
    ensureQuests(play).tombs = { crypt: tombWith([0, 1], [0, 1]) };
    const before = snapshotMoments(shell);
    ensureQuests(play).tombs = { crypt: tombWith([0, 1, 2], [0, 1, 2]) };
    expect(idsOf(shell, before)).toEqual(["km.tomb_cleared"]);
    const after = snapshotMoments(shell);
    ensureQuests(play).tombs = {
      crypt: tombWith([0, 1, 2], [0, 1, 2]),
      vault: tombWith([0, 1, 2], [0, 1, 2]),
    };
    expect(idsOf(shell, after)).toEqual([]);
  });
});

describe("the stored end stats (C3/10 EV-05)", () => {
  it("C4/08 EV-03: 2 battles won, 1 retreat, 1 fall and 5 Tomb rooms entered", () => {
    const { play } = setUp();
    const quests = ensureQuests(play);
    quests.battles = { won: 2, retreated: 1, fallen: 1 };
    const room = (found: number[]) =>
      ({ layout: { rooms: [] }, found, cleared: [0], standing: {} }) as unknown as TombRecord;
    // The entrance (room 0) is where the party starts: it is not a room entered.
    quests.tombs = { crypt: room([0, 1, 2, 3]), vault: room([0, 4, 5]) };
    expect(endStats(play)).toMatchObject({
      battles_won: 2,
      retreats: 1,
      falls: 1,
      tomb_rooms: 5,
    });
  });

  it("C4/08 EV-03: a new game with no battle yet counts none", () => {
    expect(endStats(setUp().play)).toMatchObject({ battles_won: 0, retreats: 0, falls: 0 });
  });

  it("a game saved before the counts existed leaves them unknown, never zero, even after a battle", () => {
    const { play } = setUp();
    const saved = JSON.parse(snapshotQuests(play)) as QuestStore;
    delete saved.battles;
    restoreQuests(play, JSON.stringify(saved));
    const unknown = () => {
      const stats = endStats(play);
      expect(stats).not.toBeNull();
      for (const key of ["battles_won", "retreats", "falls"]) expect(stats).not.toHaveProperty(key);
    };
    unknown();
    tallyBattle(play, "won");
    unknown();
    // The key moment still knows a battle was won since.
    expect(ensureQuests(play).battles?.won).toBe(1);
  });

  it("counts every quest of the game, not only today's: a day-2 quest in a day-4 loss is 1", () => {
    const { play } = setUp();
    play.dayNumber = 2;
    ensureQuests(play).done.push("herald");
    markQuestWon(play);
    // A new day resets the day's quest counter (day loop enter); the game's quests stay.
    ensureClock(play).questsWon = 0;
    play.dayNumber = 4;
    expect(endStats(play)?.questsDone).toBe(1);
  });
});
