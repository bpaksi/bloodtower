import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUINED_KEEP_ROUTE } from "@dark-tower/pack-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BattleLocal } from "../../engine/loops/battle/play.ts";
import {
  ensureChapters,
  restoreChapters,
  snapshotChapters,
} from "../../engine/loops/chapter/chapters.ts";
import { initPlayState, type PlayState } from "../../engine/loops/chapter/playState.ts";
import { availableDetours, requiredQuestIds } from "../../engine/loops/chapter/route.ts";
import {
  ensureClock,
  heroSheet,
  setBuildingSkulls,
  setHeroSheet,
} from "../../engine/loops/day/clock.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import type { EncounterLocal } from "../../engine/loops/encounter/loop.ts";
import { configurePicks, setMoves } from "../../engine/loops/encounter/picks.ts";
import { strikeIfAsked } from "../../engine/loops/event/fightKit.ts";
import type { GroupTurnLocal } from "../../engine/loops/group-turn/loop.ts";
import { completeQuest } from "../../engine/loops/quest/quest.ts";
import { ensureQuests, setQuestChapter } from "../../engine/loops/quest/store.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import {
  initialShellState,
  SHELL_ENGINE_VERSION,
  type ShellState,
  SUPPORTED_CHECKPOINT_VERSIONS,
} from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../../engine/loops/session/stepShell.ts";
import { configureStoryPlay, type StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { DIRECTIONS, type Direction } from "../../engine/loops/tomb/layout.ts";
import type { TombLocal } from "../../engine/loops/tomb/loop.ts";
import { tombRecordOf } from "../../engine/loops/tomb/record.ts";
import { OPENING_SKIP_ACTION, OPENING_SKIP_PROMPT } from "../../protocols/opening.ts";
import {
  compileEditedFixture,
  FIXTURE_PACKS_DIR,
  ROUTED_WORDS,
  routeStory,
  type SourceJson,
} from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { deserializeShellState, serializeShellState } from "./serialize.ts";
import { enter, goOn, sit, table, toOpening } from "./tableKit.ts";

/*
 * #1383 (DEC-1040, DEC-1043, DEC-1050): The Ruined Keep's route, its two Tombs, their lengths, words
 * and rewards come from the pack. The stories here are compiled packs, loaded as the host loads them,
 * and played through the shell by presses and waits.
 */

const KEEP = "E-inner-kinghills";
const BARROWS = "E-utars-barrows";
const TOMBSTONES = "E-greater-tombstones";
const SEED = "c1383~test-event:none";

let routed: { packsDir: string; remove: () => void };
beforeAll(async () => {
  routed = await compileEditedFixture(({ test }) => routeStory(test));
});
afterAll(() => routed.remove());

const storyIn = (packsDir: string) => {
  const catalog = loadStoryCatalog(packsDir);
  return { catalog, story: catalog.stories.find((item) => item.card.id === "test") };
};
const playIn = (packsDir: string): StoryPlayData => {
  const { catalog, story } = storyIn(packsDir);
  if (!story?.play) throw new Error(`No story: ${JSON.stringify(catalog.issues)}`);
  return story.play;
};

describe("a story pack that names its route", () => {
  it("is loaded with no issue, and its route, Tombs and reward reach the game", () => {
    const { catalog } = storyIn(routed.packsDir);
    expect(catalog.issues).toEqual([]);
    const data = playIn(routed.packsDir);
    expect(data.chapters?.route).toEqual({
      required: { 1: ["herald", "ambush"], 2: ["barrow"], 3: ["lock"] },
      detours: [
        { id: "grain-cache", chapter: 2 },
        { id: "shrine", chapter: 3 },
        { id: "last-stand", chapter: 3 },
      ],
      unlockQuest: "lock",
      wardenRoamsAfter: "barrow",
    });
    const [barrow, cache] = data.quests.chapters[1]?.quests ?? [];
    expect(barrow).toMatchObject({ id: "barrow", place: { space: KEEP, type: "citadel" } });
    expect(barrow?.dungeon).toEqual({
      type: "tomb",
      length: "standard",
      // The words, not the ids: the game's save holds them.
      skin: {
        title: "The Keep Below",
        descent: ROUTED_WORDS["barrow.descent.caption"],
        threshold: ROUTED_WORDS["barrow.threshold.caption"],
        exit: ROUTED_WORDS["barrow.exit.caption"],
        item: ROUTED_WORDS["barrow.signet.caption"],
      },
    });
    expect(cache).toMatchObject({
      id: "grain-cache",
      place: { space: BARROWS },
      dungeon: { length: "short", skin: { title: "The Sunken Grain Cache" } },
    });
  });

  it("an older pack with the six quests and no route keeps the route the game knew", () => {
    expect(playIn(FIXTURE_PACKS_DIR).chapters?.route).toEqual(RUINED_KEEP_ROUTE);
  });

  it("a caption with no words is reported, and the Tomb keeps the game's own words there", async () => {
    const edited = await compileEditedFixture(({ test }) => {
      routeStory(test);
      const assets = test.assets as Record<string, { text?: string }>;
      Object.assign(assets["barrow.exit.caption"] ?? {}, { text: "[pause 1]" });
    });
    try {
      const { catalog, story } = storyIn(edited.packsDir);
      expect(catalog.issues).toEqual([
        expect.objectContaining({
          rule: "P2-2",
          message: expect.stringContaining('the exit of Tomb barrow names "barrow.exit.caption"'),
        }),
      ]);
      const dungeon = story?.play?.quests.chapters[1]?.quests[0]?.dungeon;
      expect(dungeon).toMatchObject({ skin: { title: "The Keep Below" } });
      expect((dungeon as { skin?: object } | undefined)?.skin).not.toHaveProperty("exit");
    } finally {
      edited.remove();
    }
  });
});

type Quest = { id: string; place?: object };
type Pack = {
  chapters: Array<{ index: number; quests: Quest[] }>;
  route: {
    required: string[];
    detours: Array<{ id: string; unlocks_after?: string }>;
    unlock_quest: string;
    warden_roams_after?: string;
  };
};

/** Routes the table could not play, each as a pack edit. */
const BROKEN: Array<[string, (pack: Pack) => void]> = [
  [
    "The Shrine back in chapter 2",
    ({ chapters }) => {
      const [, keep, tower] = chapters;
      const shrine = tower?.quests.shift();
      if (keep && shrine) keep.quests.push(shrine);
    },
  ],
  [
    "a second Shrine in chapter 2",
    ({ chapters }) => {
      const [, keep, tower] = chapters;
      const shrine = tower?.quests[0];
      if (keep && shrine)
        keep.quests.push({ ...shrine, place: { space: "E-inner-cap", type: "wild" } });
    },
  ],
  [
    "a second required quest in the last chapter",
    ({ route }) => {
      route.required.push("last-stand");
      route.detours = route.detours.filter((row) => row.id !== "last-stand");
    },
  ],
  [
    "the Warden roaming from the quest that opens the Tower",
    ({ route }) => {
      route.warden_roams_after = route.unlock_quest;
    },
  ],
];

describe("a route the table could not play is refused", () => {
  it.each(BROKEN)("%s does not compile", async (_, breaks) => {
    await expect(
      compileEditedFixture(({ test }) => {
        routeStory(test);
        breaks(test as SourceJson & Pack);
      }),
    ).rejects.toThrow(/P2-1/);
  });

  it.each(BROKEN)("%s in a manifest changed by hand is not loaded, and says why", (_, breaks) => {
    const root = mkdtempSync(join(tmpdir(), "pack-route-"));
    try {
      for (const id of ["base", "test"]) {
        cpSync(join(routed.packsDir, id), join(root, id), { recursive: true });
      }
      const file = join(root, "test", "manifest.json");
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      breaks(manifest);
      writeFileSync(file, JSON.stringify(manifest));
      const { catalog, story } = storyIn(root);
      expect(story).toBeUndefined();
      expect(catalog.issues.some((item) => /P2-1/.test(item.message))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** Chapter 2 of a loaded story: the party stands inside at `space`, with the building menu open. */
const build = (space: string, data = playIn(routed.packsDir), seed = SEED): ShellState => {
  const heroes = ["hero-a", "hero-b"];
  const play = initPlayState(seed, PROVING_GROUNDS_PLAY);
  configureStoryPlay(play, data, seed);
  const store = ensureChapters(play);
  store.current = 2;
  store.entered = [1, 2];
  store.stage = "days";
  setQuestChapter(play, 2);
  ensureQuests(play).done.push("herald", "ambush");
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  group.spaceId = space;
  group.heroIds = [...heroes];
  group.insideBuilding = true;
  configurePicks(play, { chapter: 2 });
  setMoves(play, group.id, 3);
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: 10, max: 10 },
      gold: 15,
    });
  }
  const story = storyIn(routed.packsDir).story;
  const base = initialShellState({ sessionId: "s", seed, stories: story ? [story] : [] });
  const turn: GroupTurnLocal = {
    groupId: group.id,
    movesLeft: 3,
    awaitingPress: false,
    encounterPending: true,
    landedOnBuildingWithNoMoves: false,
  };
  const encounter: EncounterLocal = {
    groupId: group.id,
    movesLeft: 3,
    serial: 0,
    step: { kind: "menu" },
  };
  const state: ShellState = {
    ...base,
    screen: "play",
    stage: "playing",
    play,
    holdings: Object.fromEntries(heroes.map((id, at) => [id, `pad-${at + 1}`])),
    loops: {
      ...base.loops,
      stack: [
        { loopId: "group-turn", phase: "body", local: turn, finishing: false },
        { loopId: "encounter", phase: "body", local: encounter, finishing: false },
      ],
    } as ShellState["loops"],
  };
  refreshOffersAfterRestore(state);
  return state;
};

const playOf = (state: ShellState): PlayState => {
  if (!state.play) throw new Error("no play");
  return state.play;
};
const quests = (state: ShellState) => ensureQuests(playOf(state));
const frame = <T>(state: ShellState, loopId: string): T | undefined =>
  state.loops.stack.find((row) => row.loopId === loopId)?.local as T | undefined;
const offers = (state: ShellState) => state.offered.filter((row) => row.open);
const offered = (state: ShellState, suffix: string) =>
  offers(state).some((row) => row.promptId.endsWith(suffix));
const press = (state: ShellState, suffix: string): ShellState => {
  const offer = offers(state).find((row) => row.promptId.endsWith(suffix));
  if (!offer) throw new Error(`No ${suffix} in ${offers(state).map((row) => row.promptId)}`);
  return strikeIfAsked(
    stepShell(state, {
      kind: "press",
      v: 1,
      deviceId: offer.promptId.includes("hero-b") ? "pad-2" : "pad-1",
      promptId: offer.promptId,
      actionId: offer.actionId,
    }).state,
  );
};
const endWaits = (state: ShellState): ShellState => {
  const wait = openDayWait(state.loops.stack);
  if (!wait) return state;
  return endWaits(
    stepShell(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" }).state,
  );
};
const restored = (state: ShellState): ShellState => {
  const next = deserializeShellState(serializeShellState(state));
  refreshOffersAfterRestore(next);
  return next;
};
const goldOf = (state: ShellState) =>
  ["hero-a", "hero-b"].reduce(
    (sum, id) => sum + (heroSheet(ensureClock(playOf(state)), id).gold ?? 0),
    0,
  );
const sceneOf = (state: ShellState) => projectShellView(state).table?.tomb;

const recordOf = (state: ShellState, questId: string) => {
  const record = tombRecordOf(playOf(state), questId);
  if (!record) throw new Error(`no tomb ${questId}`);
  return record;
};

/**
 * Walks the Tomb to its guardian and goes in Bold, on a battle set to end at once. Every other room is
 * set to empty first, so the walk is the same for every seed.
 */
const beatGuardian = (start: ShellState, questId: string): ShellState => {
  const record = recordOf(start, questId);
  const guardian = record.layout.rooms.find((room) => room.kind === "guardian");
  if (!guardian) throw new Error("no guardian");
  for (const room of record.layout.rooms) {
    if (room.kind !== "guardian") Object.assign(room, { kind: "nothing", trap: null });
  }
  const routes: Array<{ at: number; path: Direction[] }> = [{ at: 0, path: [] }];
  let path: Direction[] | undefined;
  for (const { at, path: way } of routes) {
    for (const direction of DIRECTIONS) {
      const door = record.layout.rooms[at]?.doors[direction];
      if (typeof door !== "number") continue;
      if (door === guardian.id) path ??= [...way, direction];
      else routes.push({ at: door, path: [...way, direction] });
    }
  }
  if (!path) throw new Error("no way to the guardian");
  let state = start;
  for (const direction of path) state = endWaits(press(state, `--bold--${direction}`));
  expect(frame<TombLocal>(state, "tomb")?.step.kind).toBe("threshold");
  playOf(state).testBattle = { wounds: 1, rolls: [] };
  return press(state, `--bold--${path.at(-1)}`);
};

const playBattle = (start: ShellState): ShellState => {
  let state = endWaits(start);
  for (let turn = 0; turn < 60 && frame<BattleLocal>(state, "battle"); turn += 1) {
    const next = ["--fight", "--attack", "--next"].find((suffix) => offered(state, suffix));
    if (!next) throw new Error(`The battle offers ${offers(state).map((row) => row.promptId)}`);
    state = endWaits(press(state, next));
  }
  return state;
};

describe("The Keep Below, under a Citadel (DEC-1050)", () => {
  it("offers Quest first, and Quest goes down into a standard Tomb with the pack's words", () => {
    const state = build(KEEP);
    const menu = offers(state)
      .map((row) => row.promptId.split("--pick--")[1])
      .filter(Boolean);
    expect(menu[0]).toBe("quest");
    expect(menu.length).toBeGreaterThan(1);
    const inside = press(state, "--pick--quest");
    expect([6, 7]).toContain(recordOf(inside, "barrow").layout.rooms.length);
    expect(sceneOf(inside)).toMatchObject({
      questId: "barrow",
      skin: { title: "The Keep Below", item: ROUTED_WORDS["barrow.signet.caption"] },
    });
  });

  it("chapter 2 waits for The Barrow alone", () => {
    expect(requiredQuestIds(ensureChapters(playOf(build(KEEP))), 2)).toEqual(["barrow"]);
  });

  it("no quest or token is at Greater Tombstones before it is done", () => {
    const play = playOf(build(KEEP));
    expect(ensureQuests(play).bySpace).toEqual({ [KEEP]: "barrow", [BARROWS]: "grain-cache" });
    const detours = () => availableDetours(play).map((row) => row.id);
    expect(detours()).toEqual(["grain-cache"]);
    ensureChapters(play).entered.push(3);
    expect(setQuestChapter(play, 3).bySpace[TOMBSTONES]).toBe("shrine");
    expect(detours()).toContain("shrine");
  });
});

describe("The Sunken Grain Cache (DEC-1040)", () => {
  it("is always a short Tomb of 4 or 5 rooms", () => {
    const data = playIn(routed.packsDir);
    const sizes = Array.from({ length: 25 }, (_, at) => {
      const state = press(build(BARROWS, data, `cache-${at}~test-event:none`), "--pick--quest");
      return recordOf(state, "grain-cache").layout.rooms.length;
    });
    expect([...new Set(sizes)].sort()).toEqual([4, 5]);
  });

  it("won through the encounter: the Lantern, 10 gold and 1 skull off Egan's End, no Signet, no Warden", () => {
    let state = press(build(BARROWS), "--pick--quest");
    // Played without the Tower, so the app placed both skulls and knows them.
    setBuildingSkulls(playOf(state), "N-egans-end", 2);
    ensureClock(playOf(state)).supply -= 2;
    const skulls = (at: ShellState) => {
      const { supply, skulls: buildings } = ensureClock(playOf(at));
      return structuredClone({ supply, buildings });
    };
    const before = skulls(state);
    state = beatGuardian(state, "grain-cache");
    expect(frame<BattleLocal>(state, "battle")?.place).toBe("The Sunken Grain Cache");
    expect(projectShellView(state).table?.battle?.foe).toMatchObject({
      guardianOf: "grain-cache",
      name: "The Raider Quartermaster",
    });
    state = playBattle(state);
    expect(frame<TombLocal>(state, "tomb")?.step).toEqual({
      kind: "signet",
      item: "quartermaster-lantern",
    });
    const afterBattle = goldOf(state);
    state = press(state, "--signet--hero-b");
    const seen = projectShellView(state).table;
    state = endWaits(state);
    expect(quests(state).items).toEqual({ "hero-b": ["quartermaster-lantern"] });
    expect(quests(state).done).toEqual(["herald", "ambush", "grain-cache"]);
    expect(goldOf(state) - afterBattle).toBe(10);
    expect(playOf(state).warden?.status ?? "unborn").toBe("unborn");
    expect(skulls(state)).toEqual({
      supply: before.supply + 1,
      buildings: { ...before.buildings, "N-egans-end": 1 },
    });
    expect(seen?.building?.quest).toMatchObject({ phase: "rewards", optionId: "guardian-skull" });
    expect([seen?.skullsNote, seen?.skullCue, seen?.fallenPick]).toEqual([null, null, null]);
    expect(JSON.stringify(ensureQuests(playOf(state)).items)).not.toContain("signet");
  });
});

describe("the Quartermaster's Lantern (DEC-1040, over DEC-587)", () => {
  const heard = (holder: string | null): { state: ShellState; door: Direction } => {
    let state = build(BARROWS);
    if (holder) quests(state).items = { [holder]: ["quartermaster-lantern"] };
    state = press(state, "--pick--quest");
    const rooms = recordOf(state, "grain-cache").layout.rooms;
    const door = DIRECTIONS.find((way) => typeof rooms[0]?.doors[way] === "number");
    if (!door) throw new Error("no door");
    for (const room of rooms) {
      if (room.kind !== "guardian") Object.assign(room, { kind: "nothing", trap: null });
    }
    return { state: press(state, `--listen--${door}`), door };
  };

  it("a corridor listened down keeps Bold for the group whose hero holds it", () => {
    const { state, door } = heard("hero-b");
    expect(sceneOf(state)?.boldKept).toBe(true);
    expect(offered(state, `--bold--${door}`)).toBe(true);
    expect(frame<TombLocal>(press(state, `--bold--${door}`), "tomb")?.at).not.toBe(0);
  });

  it.each([
    ["nobody holds it", null],
    ["a hero of another group holds it", "hero-c"],
  ])("Listen still costs Bold when %s", (_, holder) => {
    const { state, door } = heard(holder);
    expect(sceneOf(state)?.boldKept).toBeUndefined();
    expect(offered(state, `--bold--${door}`)).toBe(false);
    expect(offered(state, `--guard--${door}`)).toBe(true);
  });

  it("still works after Continue", () => {
    const { state, door } = heard("hero-a");
    expect(offered(restored(state), `--bold--${door}`)).toBe(true);
  });
});

describe("saves and Continue", () => {
  it("keeps both Tombs half explored, each with its own rooms", () => {
    let state = press(build(KEEP), "--pick--quest");
    const barrow = structuredClone(recordOf(state, "barrow"));
    barrow.found.push(1);
    quests(state).tombs = { ...quests(state).tombs, barrow };
    state = press(state, "--leave");
    const second = build(BARROWS);
    quests(second).tombs = { barrow };
    const inCache = press(second, "--pick--quest");
    const cache = recordOf(inCache, "grain-cache");
    expect(cache.layout).not.toEqual(barrow.layout);
    const back = restored(press(inCache, "--leave"));
    expect(recordOf(back, "barrow")).toEqual(barrow);
    expect(recordOf(back, "grain-cache")).toEqual(cache);
    // The pack's words and length came back with the game, not from the pack.
    expect(quests(back).tombDefs ?? []).toEqual(quests(inCache).tombDefs ?? []);
  });

  it("an old game with The Barrow open at Utar's Barrows finishes it there, on its old route", () => {
    // The save is of the older pack; the pack now installed is the new one.
    const old = build(BARROWS, playIn(FIXTURE_PACKS_DIR));
    let state = restored(press(old, "--pick--quest"));
    expect(recordOf(state, "barrow").layout.rooms.length).toBeGreaterThanOrEqual(6);
    expect(sceneOf(state)?.skin).toBeUndefined();
    state = playBattle(beatGuardian(state, "barrow"));
    state = endWaits(press(state, "--signet--hero-a"));
    expect(quests(state).items).toEqual({ "hero-a": ["signet"] });
    expect(quests(state).done).toContain("barrow");
    expect(playOf(state).groups[0]?.spaceId).toBe(BARROWS);
    expect(playOf(state).warden?.status).toBe("roaming");
    expect(ensureChapters(playOf(state)).plan.route).toEqual(RUINED_KEEP_ROUTE);
    // Its Shrine stays open in chapter 2, as it was when the game began.
    expect(quests(state).bySpace[TOMBSTONES]).toBe("shrine");
    const next = ensureChapters(playOf(state)).plan.chapters.find((row) => row.index === 3);
    expect(next?.quests.map((quest) => quest.id)).toEqual(["lock", "last-stand"]);
  });

  it("a game saved before play began keeps the route it started with (#1386)", async () => {
    const host: NonNullable<Parameters<typeof table>[0]> = {};
    const { boot } = table(host);
    const bootOn = async (packsDir: string) => {
      const { catalog } = storyIn(packsDir);
      if (!catalog.defaultPlay) throw new Error("no story to play");
      host.playContent = catalog.defaultPlay;
      return boot(catalog.stories);
    };

    // The older pack's game is saved in the opening, before there is a play. Its whole story is in
    // the save: `sideTimers.test.ts` has the saves from before that.
    const before = await bootOn(FIXTURE_PACKS_DIR);
    const seat = await sit(before);
    await enter(seat, false);
    await toOpening(before, seat);
    expect(before.state().play).toBeNull();

    const after = await bootOn(routed.packsDir);
    const again = await goOn(after);
    expect(after.state().play).toBeNull();
    expect(before.state().activeGameId).toBeTruthy();
    expect(after.state().activeGameId).toBe(before.state().activeGameId);
    await again.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

    const chapters = ensureChapters(playOf(after.state()));
    expect(chapters.plan.route).toEqual(playIn(FIXTURE_PACKS_DIR).chapters?.route);
    expect(after.state().startedPlay).not.toHaveProperty("story");
  });

  it("a route with no roaming trigger stays that way, even with the older pack's six quests", () => {
    const data = playIn(FIXTURE_PACKS_DIR);
    if (!data.chapters) throw new Error("no plan");
    const state = build(BARROWS, {
      ...data,
      chapters: { ...data.chapters, route: { ...RUINED_KEEP_ROUTE, wardenRoamsAfter: null } },
    });
    const play = playOf(state);
    completeQuest(play, play.groups[0]?.id ?? "", "barrow");
    restoreChapters(play, snapshotChapters(play));
    expect(ensureChapters(play).plan.route?.wardenRoamsAfter).toBeNull();
    const back = playOf(restored(state));
    expect(ensureChapters(back).plan.route?.wardenRoamsAfter).toBeNull();
    expect(back.warden?.status ?? "unborn").toBe("unborn");
  });

  it("an older app refuses the new save, and this one reads the last versions", () => {
    const older = ["0.0.0-cache-skull", "0.0.0-pack-route", "0.0.0-last-stand", "0.0.0-strike"];
    expect(older).not.toContain(SHELL_ENGINE_VERSION);
    expect(SUPPORTED_CHECKPOINT_VERSIONS).toEqual(expect.arrayContaining(older));
    const state = build(BARROWS);
    for (const version of older) {
      const save = { ...(serializeShellState(state) as object), version };
      expect(() => deserializeShellState(save as never), version).not.toThrow();
    }
  });
});
