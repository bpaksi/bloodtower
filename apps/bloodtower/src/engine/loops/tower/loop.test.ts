import { describe, expect, it } from "vitest";
import { deserializeShellState, serializeShellState } from "../../../server/core/serialize.ts";
import { GUARD_VIRTUE } from "../../rules/virtues/index.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import { type BattleLocal, battleLoop } from "../battle/play.ts";
import { configureChapters, ensureChapters } from "../chapter/chapters.ts";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { configureQuests, ensureQuests, heroItems } from "../quest/store.ts";
import type { ShellEvent } from "../session/events.ts";
import { FIX_POSITION_NOT_NOW_LINE, fixPositionRefusal } from "../session/gear.ts";
import { TEST_STORY } from "../session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { pauseGoWithoutPrompt, pauseReconnectPrompt } from "../session/reconnect.ts";
import { bindShellState, clearShellState } from "../session/shellRef.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../session/stepShell.ts";
import { TOWER_DISCONNECTED, TOWER_READY } from "../session/tower.ts";
import type { TowerRoomKind } from "./deal.ts";
import { TOWER_TUNING } from "./fixtures.ts";
import type { TowerLocal } from "./loop.ts";
import { openTower, towerRecordOf } from "./record.ts";

/** C5 / 01: the Tower played through the shell, from a group's turn, by presses and waits. */

const SEED = "c501~test-event:none";

const GATE = (() => {
  const found = PROVING_GROUNDS_PLAY.board.spaces.find((s) => s.tower_adjacent);
  if (!found) throw new Error("The board has no space touching the Tower.");
  return found.id;
})();

const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning, Fireball", fight: 2, hitPoints: 10 },
  })),
};

type Setup = {
  /** Rooms 1 and 2 of the basement; the rest are guards. */
  rooms?: [TowerRoomKind, TowerRoomKind];
  hp?: number;
  /** One starting hit-point total per present hero; the group is that many heroes. */
  hps?: number[];
  moves?: number;
  unlocked?: boolean;
  spaceId?: string;
  guardVirtue?: string;
  seed?: string;
};

const handLevels = (rooms: [TowerRoomKind, TowerRoomKind]): TowerRoomKind[][] => [
  [...rooms, "stair_guard"],
  ["guard", "guard", "stair_guard"],
  ["guard", "guard", "warden"],
];

const HEROES = ["hero-a", "hero-b", "hero-c"];

const build = (setup: Setup = {}): ShellState => {
  const heroes = HEROES.slice(0, setup.hps?.length ?? 2);
  const seed = setup.seed ?? SEED;
  const play = initPlayState(seed, PROVING_GROUNDS_PLAY);
  play.content = {
    ...play.content,
    tuning: {
      ...tuningRoot(),
      fight_enabled: true,
      tower: TOWER_TUNING,
      setup: { difficulty: { easy: { foe_level: -1 }, hard: { foe_level: 1 } } },
    },
  };
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  group.spaceId = setup.spaceId ?? GATE;
  group.heroIds = [...heroes];
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: setup.hps?.[heroes.indexOf(id)] ?? setup.hp ?? 10, max: 10 },
      gold: 15,
      virtues: id === setup.guardVirtue ? [GUARD_VIRTUE] : [],
    });
  }
  configureQuests(play, {});
  const chapters = configureChapters(play, {
    c3EndAfterChapter1: false,
    sealBreakMin: 0,
    foeLevel: { chapter1: 1, perChapter: 1 },
    seals: [],
    chapters: [{ id: "ch-3", index: 1, kingdoms: ["N"], quests: [] }],
  });
  chapters.towerUnlocked = setup.unlocked ?? true;
  const base = initialShellState({ sessionId: "s", seed, stories: [STORY] });
  const turn: GroupTurnLocal = {
    groupId: group.id,
    movesLeft: setup.moves ?? 3,
    awaitingPress: false,
    encounterPending: false,
    landedOnBuildingWithNoMoves: false,
  };
  const state: ShellState = {
    ...base,
    screen: "play",
    stage: "playing",
    play,
    holdings: Object.fromEntries(heroes.map((id, i) => [id, `pad-${i + 1}`])),
    loops: {
      ...base.loops,
      stack: [{ loopId: "group-turn", phase: "body", local: turn, finishing: false }],
    } as ShellState["loops"],
  };
  if (setup.rooms) {
    bindShellState(state);
    openTower(play, seed).levels = handLevels(setup.rooms);
    clearShellState();
  }
  refreshOffersAfterRestore(state);
  return state;
};

const playOf = (state: ShellState): PlayState => {
  if (!state.play) throw new Error("no play");
  return state.play;
};
const frame = <T>(state: ShellState, loopId: string): T | undefined =>
  state.loops.stack.find((row) => row.loopId === loopId)?.local as T | undefined;
const tower = (state: ShellState) => frame<TowerLocal>(state, "tower");
const turn = (state: ShellState) => frame<GroupTurnLocal>(state, "group-turn");
const battle = (state: ShellState) => frame<BattleLocal>(state, "battle");
const record = (state: ShellState) => {
  const found = towerRecordOf(playOf(state));
  if (!found) throw new Error("no Tower record");
  return found;
};
const hp = (state: ShellState) =>
  ["hero-a", "hero-b"].map((id) => heroSheet(ensureClock(playOf(state)), id).hp?.hp);
const loss = (state: ShellState) => {
  const outcome = ensureClock(playOf(state)).outcome;
  return outcome?.lost ? outcome.reason : null;
};
const offers = (state: ShellState) => state.offered.filter((o) => o.open);
const offered = (state: ShellState, suffix: string) =>
  offers(state).some((o) => o.promptId.endsWith(suffix));
/** The Tower's open presses, without the group and serial. */
const verbs = (state: ShellState) =>
  offers(state)
    .filter((o) => o.promptId.startsWith("tower--"))
    .map((o) => o.promptId.split("--").at(-1));

const send = (state: ShellState, promptId: string, actionId: string, device = "pad-1") =>
  stepShell(state, { kind: "press", v: 1, deviceId: device, promptId, actionId }).state;

const press = (state: ShellState, suffix: string, device = "pad-1"): ShellState => {
  const offer = offers(state).find((o) => o.promptId.endsWith(suffix));
  if (!offer) {
    throw new Error(`No offer ends with ${suffix}: ${offers(state).map((o) => o.promptId)}`);
  }
  return send(state, offer.promptId, offer.actionId, device);
};

const endWait = (state: ShellState): ShellState => {
  const wait = openDayWait(state.loops.stack);
  if (!wait) throw new Error("No wait is open.");
  return stepShell(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" }).state;
};

const nextBattle = (state: ShellState, wounds: number, rolls: boolean[]) => {
  playOf(state).testBattle = { wounds, rolls };
  return state;
};

/** Plays the battle out: waits end, Fight is pressed, every standing hero attacks. */
const fight = (start: ShellState): ShellState => {
  let state = start;
  for (let turns = 0; turns < 400 && battle(state); turns += 1) {
    if (openDayWait(state.loops.stack)) {
      state = endWait(state);
      continue;
    }
    if (offered(state, "--fight")) {
      state = press(state, "--fight");
      continue;
    }
    const attack = offers(state).find((o) => o.promptId.endsWith("--attack"));
    if (!attack) throw new Error(`The battle offers ${offers(state).map((o) => o.promptId)}`);
    const heroId = attack.promptId.split("--")[1] ?? "";
    state = press(state, attack.promptId, state.holdings[heroId] ?? "");
  }
  return state;
};

const enter = (state: ShellState): ShellState => press(state, "--enter");

describe("C5/01 EV-01 the way in", () => {
  it("offers no Enter while the Tower is locked, and offers it once unlocked", () => {
    expect(verbs(build({ unlocked: false }))).toEqual([]);
    expect(verbs(build())).toEqual(["enter"]);
  });

  it("offers it only from a space touching the Tower, and only with a move left", () => {
    const away = PROVING_GROUNDS_PLAY.board.spaces.find((s) => !s.tower_adjacent);
    expect(verbs(build({ spaceId: away?.id ?? "" }))).toEqual([]);
    expect(verbs(build({ moves: 0 }))).toEqual([]);
  });
});

describe("C5/01 EV-02 entering", () => {
  it("costs exactly 1 move and opens the Tower with Open and Retreat", () => {
    const state = enter(build({ moves: 3, rooms: ["guard", "guard"] }));
    expect(turn(state)?.movesLeft).toBe(2);
    expect(tower(state)?.movesLeft).toBe(2);
    expect(verbs(state)).toEqual(["open", "retreat"]);
  });
});

describe("C5/01 EV-03 the deal is kept", () => {
  it("deals on the first visit and keeps it on the next", () => {
    const first = enter(build({ moves: 3 }));
    const dealt = structuredClone(record(first).levels);
    expect(record(enter(build({ moves: 3 }))).levels).toEqual(dealt);
    const again = enter(press(first, "--retreat"));
    expect(record(again).levels).toEqual(dealt);
  });
});

describe("C5/01 EV-04 up only through a won stair", () => {
  it("shows Climb and Retreat at the stairs, and stays on the level after a retreat", () => {
    let state = enter(build({ moves: 3, rooms: ["shrine", "shrine"] }));
    state = press(press(state, "--open"), "--open");
    expect(verbs(state)).toEqual(["climb", "retreat"]);
    state = press(state, "--climb");
    expect(battle(state)).toBeDefined();
    state = press(state, "--retreat");
    while (battle(state)) state = endWait(state);
    expect(record(state).cleared).toEqual(["0-0", "0-1"]);
    state = enter(state);
    expect(verbs(state)[0]).toBe("climb");
  });

  it("goes up once the stair battle is won", () => {
    let state = enter(build({ moves: 3, rooms: ["shrine", "shrine"] }));
    state = press(press(state, "--open"), "--open");
    state = fight(press(nextBattle(state, 1, [true]), "--climb"));
    expect(record(state).cleared).toEqual(["0-0", "0-1", "0-2"]);
    expect(verbs(state)).toContain("open");
  });
});

describe("C5/01 EV-05 retreat costs a move", () => {
  it("from a battle with 1 move left: asks the guard once, spends it, keeps the rooms", () => {
    let state = enter(build({ moves: 2, rooms: ["shrine", "guard"], guardVirtue: "hero-b" }));
    state = press(state, "--open");
    state = press(state, "--open");
    expect(battle(state)?.context).toEqual({ when: "tower", movesLeft: 1, cameFrom: null });
    state = press(state, "--retreat");
    expect(battle(state)?.battle.node).toBe("retreat-guard");
    state = press(state, "--yes", "pad-2");
    while (battle(state)) state = endWait(state);
    expect(tower(state)).toBeUndefined();
    expect(turn(state)?.movesLeft ?? 0).toBe(0);
    expect(playOf(state).groups[0]?.spaceId).toBe(GATE);
    expect(record(state).cleared).toEqual(["0-0"]);
    expect(Object.keys(record(state).standing)).toEqual(["0-1"]);
    expect(playOf(state).standingFoes ?? []).toEqual([]);
  });

  it("between rooms: spends the move, the group stands where it entered, the rooms stay", () => {
    let state = enter(build({ moves: 2, rooms: ["shrine", "guard"] }));
    state = press(state, "--open");
    state = press(state, "--retreat");
    expect(tower(state)).toBeUndefined();
    expect(turn(state)?.movesLeft ?? 0).toBe(0);
    expect(playOf(state).groups[0]?.spaceId).toBe(GATE);
    expect(record(state).cleared).toEqual(["0-0"]);
  });

  it("with no move left is offered neither between rooms nor in a battle", () => {
    let state = enter(build({ moves: 1, rooms: ["shrine", "guard"] }));
    expect(verbs(state)).toEqual(["open"]);
    state = press(state, "--open");
    expect(verbs(state)).toEqual(["open", "rest"]);
    state = press(state, "--open");
    expect(battle(state)?.battle.canRetreat).toBe(false);
    expect(offered(state, "--retreat")).toBe(false);
  });
});

describe("C5/01 EV-09 a Tower trap costs each hero 2 hit points", () => {
  it("takes 2 hit points from each hero", () => {
    const state = press(enter(build({ rooms: ["trap", "guard"] })), "--open");
    expect(hp(state)).toEqual([8, 8]);
    expect(record(state).cleared).toEqual(["0-0"]);
    expect(loss(state)).toBeNull();
  });
});

describe("C5/01 EV-13 a Tower trap never fells a hero or loses the game (DEC-960)", () => {
  it.each([[[1, 1]], [[2, 1, 3]], [[1]]])("floors a group at %j hit points at 1", (hps) => {
    const state = press(enter(build({ rooms: ["trap", "guard"], hps })), "--open");
    const sheets = HEROES.slice(0, hps.length).map((id) =>
      heroSheet(ensureClock(playOf(state)), id),
    );
    expect(sheets.map((sheet) => sheet.hp?.hp)).toEqual(hps.map(() => 1));
    expect(sheets.map((sheet) => sheet.corruptions)).toEqual(hps.map(() => 0));
    expect(loss(state)).toBeNull();
    // The group stays in the Tower and goes on to the next room.
    expect(verbs(state)).toEqual(["open", "retreat"]);
    expect(battle(press(state, "--open"))).toBeDefined();
  });
});

describe("C5/01 EV-10 a shrine heals once", () => {
  it("heals each hero 2, refuses a second rest, and never above their most", () => {
    let state = press(enter(build({ rooms: ["shrine", "guard"], hp: 5 })), "--open");
    const rest = offers(state).find((o) => o.promptId.endsWith("--rest"));
    state = press(state, "--rest");
    expect(hp(state)).toEqual([7, 7]);
    expect(verbs(state)).toEqual(["open", "retreat"]);
    state = send(state, rest?.promptId ?? "", rest?.actionId ?? "");
    expect(hp(state)).toEqual([7, 7]);
    const full = press(
      press(enter(build({ rooms: ["shrine", "guard"], hp: 9 })), "--open"),
      "--rest",
    );
    expect(hp(full)).toEqual([10, 10]);
  });
});

describe("C5/01 EV-12 a total fall in a Tower battle loses the game", () => {
  const allFall = Array.from({ length: 40 }, () => false);

  it("ends the game lost, with the group never back on the board", () => {
    let state = enter(build({ rooms: ["guard", "guard"], hp: 1 }));
    state = fight(press(nextBattle(state, 20, allFall), "--open"));
    expect(loss(state)).toBe("tower");
    expect(tower(state)).toBeUndefined();
    expect(turn(state)).toBeUndefined();
  });

  it("the same fall in a battle on the board ends it fallen and the game goes on (DEC-119)", () => {
    const start = build({ unlocked: false, hp: 1 });
    nextBattle(start, 20, allFall);
    bindShellState(start);
    playOf(start).childInput = {
      kind: "battle",
      groupId: playOf(start).groups[0]?.id ?? "",
      canRetreat: true,
      disaster: false,
      context: { when: "group-turn", movesLeft: 2, cameFrom: null },
    };
    start.loops.stack.push({
      loopId: "battle",
      phase: "body",
      // The battle's enter reads only the bound shell, never its loop context.
      local: battleLoop.enter(undefined as never),
      finishing: false,
    } as ShellState["loops"]["stack"][number]);
    clearShellState();
    refreshOffersAfterRestore(start);
    const state = fight(start);
    expect(loss(state)).toBeNull();
    expect(hp(state)).toEqual([1, 1]);
    expect(turn(state)).toBeDefined();
  });
});

describe("#650 Tomas's Map in a Tower room (DEC-461)", () => {
  it("is offered to its holder in a guard battle, and used up by the round", () => {
    const start = build({ rooms: ["guard", "guard"] });
    configureQuests(playOf(start), { itemBonuses: { "tomas-map": { use: "spend", wild: 5 } } });
    ensureQuests(playOf(start)).items["hero-b"] = ["tomas-map"];
    let state = press(nextBattle(enter(start), 30, [true]), "--open");
    for (let turns = 0; turns < 20 && !offered(state, "--spend-tomas-map"); turns += 1) {
      state = openDayWait(state.loops.stack) ? endWait(state) : press(state, "--fight");
    }
    state = press(state, "battle-act--hero-b--r1--spend-tomas-map", "pad-2");
    state = press(state, "battle-act--hero-a--r1--attack", "pad-1");
    expect(heroItems(playOf(state), "hero-b")).toEqual([]);
  });
});

describe("C5/01 the visit survives a save", () => {
  it("restores the rooms and offers the same presses", () => {
    const state = press(enter(build({ rooms: ["shrine", "guard"] })), "--open");
    const restored = deserializeShellState(serializeShellState(state));
    refreshOffersAfterRestore(restored);
    expect(record(restored)).toEqual(record(state));
    expect(verbs(restored)).toEqual(["open", "rest", "retreat"]);
  });
});

/** A table with a tower in play and both iPads joined, as a pause needs. */
const live = (state: ShellState): ShellState => {
  // A group with no iPad would hold the table at the disconnect pause.
  playOf(state).groups = playOf(state).groups.slice(0, 1);
  state.boundStoryId = STORY.card.id;
  const party = STORY.settings.find((s) => s.id === "party-size");
  const two = party?.options.find((o) => o.label === "2");
  if (!two) throw new Error("The story offers no party of two.");
  state.settingValues = { ...state.settingValues, "party-size": two.id };
  state.towerLinked = true;
  state.towerWithout = false;
  state.tower = TOWER_READY;
  state.devices = new Set(["pad-1", "pad-2"]);
  return state;
};

const event = (state: ShellState, sent: ShellEvent): ShellState => stepShell(state, sent).state;

const loseTower = (state: ShellState): ShellState =>
  event(state, { kind: "tower-snapshot", v: 1, tower: TOWER_DISCONNECTED });

const passPieceCheck = (start: ShellState): ShellState => {
  let state = start;
  for (let i = 0; i < 12 && state.screen === "piece-check"; i += 1) {
    const next =
      offers(state).find((o) => o.actionId === "skip") ??
      offers(state).find((o) => o.actionId === "confirm");
    if (!next) throw new Error("The piece check offers nothing.");
    state = send(state, next.promptId, next.actionId);
  }
  return state;
};

const INTERRUPTIONS: [string, (state: ShellState) => ShellState][] = [
  [
    "a dropped iPad that takes its hero again",
    (state) => {
      let next = event(state, { kind: "device-drop", v: 1, deviceId: "pad-2" });
      expect(next.pause?.cause).toBe("disconnect");
      next = event(next, { kind: "device-join", v: 1, deviceId: "pad-2" });
      return event(next, {
        kind: "hero-hold",
        v: 1,
        deviceId: "pad-2",
        heroId: "hero-b",
        action: "take",
      });
    },
  ],
  [
    "a lost tower, then Go on without",
    (state) => {
      const paused = loseTower(state);
      return passPieceCheck(press(paused, pauseGoWithoutPrompt(paused.pauseSerial)));
    },
  ],
  [
    "a lost tower, then Reconnect",
    (state) => {
      const paused = loseTower(state);
      let next = press(paused, pauseReconnectPrompt(paused.pauseSerial));
      next = event(next, { kind: "tower-result", v: 1, capabilityId: "tower.connect", ok: true });
      next = event(next, { kind: "tower-snapshot", v: 1, tower: TOWER_READY });
      next = press(next, "tower-calibrate");
      next = event(next, { kind: "tower-result", v: 1, capabilityId: "tower.calibrate", ok: true });
      return passPieceCheck(next);
    },
  ],
  [
    "a volume pressed on an iPad",
    (state) => event(state, { kind: "volume-play", v: 1, deviceId: "pad-1", level: 1 }),
  ],
];

describe.each(INTERRUPTIONS)("a group waiting between Tower rooms: after %s", (_, interrupt) => {
  it("is offered the Tower's presses again", () => {
    const before = press(live(enter(build({ rooms: ["shrine", "guard"] }))), "--open");
    expect(verbs(before)).toEqual(["open", "rest", "retreat"]);
    const after = interrupt(before);
    expect(after.screen).toBe("play");
    expect(verbs(after)).toEqual(["open", "rest", "retreat"]);
  });
});

describe("Fix my position in the Tower (Q5.3)", () => {
  it("is refused while a group is between rooms, as in the Tomb", () => {
    expect(fixPositionRefusal(enter(build()))).toBe(FIX_POSITION_NOT_NOW_LINE);
  });
});

/** Every room before The Warden's is cleared: the next door is his. */
const atTop = (setup: Setup = {}): ShellState => {
  const start = build({ rooms: ["shrine", "shrine"], ...setup });
  record(start).cleared.push("0-0", "0-1", "0-2", "1-0", "1-1", "1-2", "2-0", "2-1");
  record(start).rested.push("0-0", "0-1");
  return start;
};

const foeOf = (state: ShellState) => {
  const found = battle(state);
  if (!found) throw new Error("There is no battle.");
  return found;
};

/** Ends the beats and presses until the battle offers Fight or Retreat, or is gone. */
const retreatNow = (start: ShellState): ShellState => {
  let state = press(start, "--retreat");
  while (battle(state)) state = endWait(state);
  return state;
};

/** One won round: Fight, every hero attacks, the beat ends. */
const winRound = (start: ShellState): ShellState => {
  let state = press(start, "--fight");
  for (const heroId of Object.keys(state.holdings)) {
    state = press(state, `${heroId}--r1--attack`, state.holdings[heroId] ?? "");
  }
  while (openDayWait(state.loops.stack)) state = endWait(state);
  return state;
};

describe("C5/02 The Warden at the top of the Tower", () => {
  it.each([
    [[10], 20],
    [[10, 10], 21],
  ])("EV-06: heroes at %j meet him at level 5 with %i wounds", (hps, wounds) => {
    const state = press(enter(atTop({ hps })), "--open");
    const found = foeOf(state);
    expect(found.battle.foe).toMatchObject({ id: "warden", level: 5, wounds });
    expect(found.foeName).toBe("The Warden");
    expect(found.traits).toEqual(["Melee", "Humanoid"]);
    expect(found.foeStart).toBe(wounds);
    expect(found.battle.cards.filter((card) => card.rend)).toHaveLength(2);
  });

  it("the oath-blade adds 3 against him (DEC-673)", () => {
    const start = atTop();
    configureQuests(playOf(start), {
      itemBonuses: { "oath-blade": { use: "passive", wild: 3, against: "warden" } },
    });
    ensureQuests(playOf(start)).items["hero-a"] = ["oath-blade"];
    const state = press(enter(start), "--open");
    expect(foeOf(state).battle.heroes[0]?.advantages).toEqual([{ id: "oath-blade", value: 3 }]);
  });

  it("with no move left his door opens on a battle with no Retreat", () => {
    const state = press(enter(atTop({ moves: 1 })), "--open");
    expect(foeOf(state).battle.canRetreat).toBe(false);
    expect(offered(state, "--retreat")).toBe(false);
  });

  const LEVELS = [
    [undefined, 5],
    ["easy", 4],
    ["hard", 6],
  ] as const;

  const atDifficulty = (state: ShellState, difficulty: string | undefined): ShellState => {
    if (difficulty) state.settingValues = { ...state.settingValues, difficulty };
    return state;
  };

  it.each(LEVELS)("EV-06: at difficulty %s his level reads %i, his wounds 21", (setting, level) => {
    const state = press(enter(atDifficulty(atTop(), setting)), "--open");
    expect(foeOf(state).battle.foe).toMatchObject({ level, wounds: 21, boss: { start: 21 } });
  });

  /** A won round takes him from 15 of 21 past the line at 14; then the group retreats. */
  const leftInPhaseTwo = (setup: Setup, difficulty?: string): ShellState => {
    let state = enter(atDifficulty(atTop({ moves: 4, ...setup }), difficulty));
    playOf(state).testBattle = { wounds: 15, rolls: [true], stepUp: true };
    state = winRound(press(state, "--open"));
    return retreatNow(state);
  };

  const comeBack = (state: ShellState): ShellState => {
    const restored = deserializeShellState(serializeShellState(state));
    refreshOffersAfterRestore(restored);
    return press(enter(restored), "--open");
  };

  const expectAsLeft = (left: ShellState, level: number) => {
    const kept = record(left).standing["2-2"];
    expect(kept).toMatchObject({ boss: { start: 21, phases: 1 } });
    // 13, or 15 when the retreat's last attack was his Howl.
    expect([13, 15]).toContain(kept?.wounds);
    const found = foeOf(comeBack(left));
    expect(found.battle.foe).toMatchObject({ level, wounds: kept?.wounds });
    expect(found.battle.phases).toBe(1);
    expect(found.battle.cards.filter((card) => card.rend)).toHaveLength(3);
    expect(found.battle.deck).toEqual(kept?.boss?.deck.order);
    expect(found.battle.deckPos).toBe(kept?.boss?.deck.pos);
    expect(found.battle.cycle).toBe(kept?.boss?.deck.cycle);
    expect(found.battle.deck).toContain("rend-phase-1");
    expect(found.foeStart).toBe(21);
  };

  it("EV-13: a retreat keeps his wounds, phase and deck, with no step-up, in 20 seeds", () => {
    for (let n = 0; n < 20; n += 1) {
      const left = leftInPhaseTwo({ seed: `c502-return-${n}~test-event:none` });
      expect(tower(left)).toBeUndefined();
      expect(turn(left)?.movesLeft).toBe(2);
      expect(record(left).standing["2-2"]?.level).toBe(5);
      expectAsLeft(left, 5);
    }
  });

  it.each([
    ["easy", 4],
    ["hard", 6],
  ] as const)("EV-13: at %s he comes back at level %i", (difficulty, level) => {
    expectAsLeft(leftInPhaseTwo({}, difficulty), level);
  });

  it("EV-14: with 1 move left the last attack lands with Crushing blow and the step spends it", () => {
    let state = enter(atTop({ moves: 2 }));
    playOf(state).testBattle = { cards: ["claw-1"] };
    state = press(state, "--open");
    expect(offered(state, "--retreat")).toBe(true);
    state = retreatNow(state);
    // A phase-1 Claw: 5 + 1 from one of the two heroes.
    expect([...hp(state)].sort()).toEqual([10, 4].sort());
    expect(tower(state)).toBeUndefined();
    expect(turn(state)?.movesLeft ?? 0).toBe(0);
    expect(playOf(state).groups[0]?.spaceId).toBe(GATE);
  });

  it("EV-17: Tomas's Map is offered to its holder only, and used up by the round", () => {
    const start = atTop();
    configureQuests(playOf(start), { itemBonuses: { "tomas-map": { use: "spend", wild: 5 } } });
    ensureQuests(playOf(start)).items["hero-b"] = ["tomas-map"];
    let state = enter(start);
    playOf(state).testBattle = { rolls: [true] };
    state = press(press(state, "--open"), "--fight");
    expect(offered(state, "hero-b--r1--spend-tomas-map")).toBe(true);
    expect(offered(state, "hero-a--r1--spend-tomas-map")).toBe(false);
    state = press(state, "hero-b--r1--spend-tomas-map", "pad-2");
    state = press(state, "hero-a--r1--attack", "pad-1");
    const result = foeOf(state).battle.log.find((row) => row.kind === "round.result");
    // The holder adds no fight number: the other hero's 2 and the card's 5.
    expect(result?.data).toMatchObject({ strength: 7, counted: { "hero-b": ["tomas-map"] } });
    expect(heroItems(playOf(state), "hero-b")).toEqual([]);
  });

  it("EV-04: cut to 0, the visit and the turn end with the Tower won (DEC-656)", () => {
    let state = nextBattle(enter(atTop()), 2, [true]);
    state = fight(press(state, "--open"));
    expect(ensureChapters(playOf(state)).towerWon).toBe(true);
    expect(tower(state)).toBeUndefined();
    // `won` ends the turn at once; a `left` visit would have kept it open.
    expect(turn(state)).toBeUndefined();
    expect(verbs(state)).toEqual([]);
    expect(record(state).cleared).toContain("2-2");
    expect(loss(state)).toBeNull();
  });

  it("a fall of every hero loses the game, and the Tower is not won", () => {
    let state = nextBattle(enter(atTop({ hp: 1 })), 20, Array(40).fill(false));
    state = fight(press(state, "--open"));
    expect(loss(state)).toBe("tower");
    expect(ensureChapters(playOf(state)).towerWon).toBe(false);
  });
});
