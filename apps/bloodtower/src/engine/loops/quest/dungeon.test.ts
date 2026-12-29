import { describe, expect, it } from "vitest";
import { deserializeShellState, serializeShellState } from "../../../server/core/serialize.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import { configurePicks, setMoves } from "../encounter/picks.ts";
import { strikeIfAsked } from "../event/fightKit.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { TEST_STORY } from "../session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../session/stepShell.ts";
import { projectShellView } from "../session/view.ts";
import { TOMB_TUNING } from "../tomb/fixtures.ts";
import type { TombRoom } from "../tomb/layout.ts";
import type { TombRecord } from "../tomb/record.ts";
import { AMBUSH, LOCK } from "./fixtures.ts";
import { applyDungeonEffects, beginQuest, completeQuest, dungeonAt } from "./quest.ts";
import {
  chapterProgress,
  configureQuests,
  configureQuestsFromPack,
  ensureQuests,
  type QuestPackData,
  restoreQuests,
  snapshotQuests,
} from "./store.ts";
import { applyQuestTestSeed } from "./testSeed.ts";

const BARROW = "E-utars-barrows";
const VILLAGE = "N-egans-end";

const mark = (flag: string) => [{ kind: "set-flag" as const, flag }];
const EFFECTS = {
  done: [
    { kind: "set-flag" as const, flag: "won" },
    { kind: "clear-flag" as const, flag: "haunted" },
    { kind: "add-counter" as const, counter: "dread", amount: 2 },
    { kind: "open-lead" as const, lead: "north" },
  ],
  left: [...mark("left"), { kind: "add-counter" as const, counter: "visits", amount: 1 }],
  failed: mark("failed"),
};

const PACK: QuestPackData = {
  chapters: [
    {
      index: 2,
      quests: [
        {
          id: "barrow",
          quest_type: "tomb",
          place: { space: BARROW },
          dungeon: {
            type: "tomb",
            discoveries: [{ caption: "A child's shoe." }],
            effects: EFFECTS,
          },
        },
        {
          id: "den",
          quest_type: "cave",
          // No dungeon block: a type that needs one plays as its plain scene.
          scene: "den",
        },
      ],
    },
  ],
  scenes: [{ id: "den", options: [{ id: "go", label: "Go", effects: [] }] }],
};

/** The heroes a battle can be fought with: their cards carry a fight number. */
const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning", fight: 2, hitPoints: 10 },
  })),
};

const freshPlay = (): PlayState => initPlayState("dungeon~test-event:none", PROVING_GROUNDS_PLAY);

const room = (
  id: number,
  kind: TombRoom["kind"],
  doors: TombRoom["doors"] = {},
  trap: TombRoom["trap"] = null,
): TombRoom => ({
  id,
  x: id % 4,
  y: 0,
  doors,
  kind,
  trap,
  hint: kind === "guardian" ? "battle" : kind,
});

const TOMB: TombRecord = {
  layout: {
    rooms: [
      room(0, "nothing", { left: 1 }),
      room(1, "trap", { ahead: 2 }, "pit"),
      room(2, "guardian"),
    ],
    exit: { x: 3, y: 3 },
  },
  level: 1,
  found: [0],
  cleared: [0],
  standing: {},
  exitFound: false,
};

/** One group inside the building at `space`, the Quest pick open. */
const atQuest = (space: string, heroes: string[], set: (play: PlayState) => void): ShellState => {
  const play = freshPlay();
  play.content = {
    ...play.content,
    tuning: { ...tuningRoot(), fight_enabled: true, tomb: TOMB_TUNING },
  };
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  Object.assign(group, { spaceId: space, heroIds: heroes, insideBuilding: true });
  configurePicks(play, { chapter: 2 });
  setMoves(play, group.id, 3);
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: 4, max: 10 },
      corruptions: 0,
      gold: 15,
    });
  }
  set(play);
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
  const base = initialShellState({ sessionId: "s", seed: "dungeon", stories: [STORY] });
  const state: ShellState = {
    ...base,
    screen: "play",
    stage: "playing",
    play,
    holdings: Object.fromEntries(heroes.map((id, i) => [id, `pad-${i + 1}`])),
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
const open = (state: ShellState) => state.offered.filter((o) => o.open);
const press = (state: ShellState, suffix: string): ShellState => {
  const offer = open(state).find((o) => o.promptId.endsWith(suffix));
  if (!offer) throw new Error(`No ${suffix} in ${open(state).map((o) => o.promptId)}`);
  const heroId = offer.promptId.split("--")[1] ?? "";
  return strikeIfAsked(
    stepShell(state, {
      kind: "press",
      v: 1,
      deviceId: state.holdings[heroId] ?? "pad-1",
      promptId: offer.promptId,
      actionId: offer.actionId,
    }).state,
  );
};
const endWait = (state: ShellState): ShellState => {
  const wait = openDayWait(state.loops.stack);
  if (!wait) throw new Error("No wait is open.");
  return stepShell(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" }).state;
};

const inTomb = (heroes = ["hero-a"]): ShellState =>
  atQuest(BARROW, heroes, (play) => {
    configureQuestsFromPack(play, PACK, 2);
    ensureQuests(play).tombs = { barrow: structuredClone(TOMB) };
  });

/** The quest is a plain scene, with the same outcome effects under its id. */
const inScene = (questId: "lock" | "ambush"): ShellState =>
  atQuest(VILLAGE, ["hero-a"], (play) => {
    const scene =
      questId === "ambush"
        ? AMBUSH
        : {
            id: "lock",
            options: [
              ...LOCK.options.slice(0, 1),
              { id: "walk-away", label: "Walk away", effects: [{ kind: "leave" as const }] },
            ],
          };
    configureQuests(play, {
      defs: [{ id: questId, chapter: 2, scene }],
      bySpace: { [VILLAGE]: questId },
      dungeonEffects: { [questId]: EFFECTS },
    });
  });

describe("dungeon defs from a pack", () => {
  it("keeps the story's setup on the def, and plays a type with no dungeon block as its scene", () => {
    const play = freshPlay();
    const store = configureQuestsFromPack(play, PACK, 2);
    expect(store.dungeonDefs).toEqual([
      {
        id: "barrow",
        chapter: 2,
        item: null,
        type: "tomb",
        config: { type: "tomb", discoveries: [{ caption: "A child's shoe." }] },
      },
    ]);
    expect(store.dungeonEffects?.barrow).toEqual(EFFECTS);
    expect(store.defs.map((def) => def.id)).toEqual(["den"]);
    expect(dungeonAt(play, "barrow")).toEqual({ loopId: "tomb" });
    expect(dungeonAt(play, "den")).toBeNull();
    expect(chapterProgress(play, 2)).toEqual({ done: 0, total: 2 });
  });

  it("keeps each Tomb's setup when a test seed adds a fixture Tomb", () => {
    const play = freshPlay();
    configureQuestsFromPack(play, PACK, 2);
    applyQuestTestSeed(play, `~test-quest:${BARROW}=barrow~test-quest:${VILLAGE}=crypt`);
    const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === "barrow");
    expect(def?.config?.type).toBe("tomb");
    expect(ensureQuests(play).dungeonDefs?.every((row) => row.type === "tomb")).toBe(true);
  });

  it("throws for a saved dungeon no loop plays and no scene covers", () => {
    const play = freshPlay();
    configureQuests(play, {
      dungeonDefs: [{ id: "x", chapter: 1, item: null, type: "lair" as "cave" }],
    });
    expect(() => dungeonAt(play, "x")).toThrow(/lair/);
    expect(() => restoreQuests(play, snapshotQuests(play))).not.toThrow();
  });
});

describe("save and resume", () => {
  it("restores the defs, records, effects, counters and leads", () => {
    const play = freshPlay();
    configureQuestsFromPack(play, PACK, 2);
    ensureQuests(play).tombs = { barrow: structuredClone(TOMB) };
    applyDungeonEffects(play, "barrow", "done");
    const saved = snapshotQuests(play);
    const restored = restoreQuests(freshPlay(), saved);
    expect(restored.tombs).toEqual({ barrow: TOMB });
    expect(restored.dungeonDefs?.[0]?.config?.type).toBe("tomb");
    expect(restored.counters).toEqual({ dread: 2 });
    expect(restored.leads).toEqual(["north"]);
    expect(Object.keys(JSON.parse(saved))).not.toContain("tombs");
    expect(Object.keys(JSON.parse(saved))).not.toContain("tombDefs");
  });

  it("moves an older autosave's Tombs across, and never saves them twice", () => {
    const old = JSON.stringify({
      ...JSON.parse(snapshotQuests(freshPlay())),
      tombDefs: [{ id: "barrow", chapter: 2, item: "signet" }],
      tombs: { barrow: TOMB },
    });
    const play = freshPlay();
    const store = restoreQuests(play, old);
    expect(store.dungeonDefs).toEqual([{ id: "barrow", chapter: 2, item: "signet", type: "tomb" }]);
    expect(store.dungeons).toEqual({ barrow: { type: "tomb", state: TOMB } });
    expect(store.tombs?.barrow).toEqual(TOMB);
    const again = JSON.parse(snapshotQuests(play));
    expect(again.tombs).toBeUndefined();
    expect(again.tombDefs).toBeUndefined();
  });

  it("a store with no Tomb reads as none", () => {
    const store = ensureQuests(freshPlay());
    expect(store.tombs).toBeUndefined();
    expect(store.tombDefs).toBeUndefined();
  });
});

describe("outcome effects", () => {
  it("done runs once, in order, however often the quest is completed", () => {
    const play = freshPlay();
    configureQuestsFromPack(play, PACK, 2);
    const store = ensureQuests(play);
    store.flags.push("haunted");
    const group = play.groups[0]?.id ?? "";
    completeQuest(play, group, "barrow");
    completeQuest(play, group, "barrow");
    expect(store.flags).toEqual(["won"]);
    expect(store.counters).toEqual({ dread: 2 });
    expect(store.leads).toEqual(["north"]);
    expect(store.done).toEqual(["barrow"]);
  });

  it("a Tomb left by choice runs left, once per visit", () => {
    let state = press(press(inTomb(), "--pick--quest"), "--leave");
    expect(quests(state).flags).toEqual(["left"]);
    expect(quests(state).counters).toEqual({ visits: 1 });
    const restored = deserializeShellState(serializeShellState(state));
    refreshOffersAfterRestore(restored);
    expect(quests(restored).counters).toEqual({ visits: 1 });
    state = atQuest(BARROW, ["hero-a"], (play) => {
      restoreQuests(play, snapshotQuests(playOf(restored)));
    });
    state = press(press(state, "--pick--quest"), "--leave");
    expect(quests(state).counters).toEqual({ visits: 2 });
  });

  it("a Tomb where the party falls runs failed", () => {
    let state = press(press(inTomb(), "--pick--quest"), "--bold--left");
    state = endWait(press(state, "--victim--hero-a"));
    expect(quests(state).flags).toEqual(["failed"]);
    expect(quests(state).counters).toBeUndefined();
  });

  it("a plain scene's leave option runs left", () => {
    let state = press(inScene("lock"), "--pick--quest");
    state = press(state, "--qopt--walk-away");
    expect(quests(state).flags).toEqual(["left"]);
  });

  it("leaving a plain scene partway runs left", () => {
    const state = press(press(inScene("lock"), "--pick--quest"), "--qleave");
    expect(quests(state).flags).toEqual(["left"]);
  });

  it.each([
    ["retreated", "left"],
    ["fallen", "failed"],
  ] as const)("a quest battle that ends %s runs %s", (end, flag) => {
    const picked = press(inScene("ambush"), "--pick--quest");
    // A foe that outlasts the hero, so the battle ends only by the retreat or the fall.
    playOf(picked).testBattle = { wounds: 30, rolls: [] };
    let state = press(picked, "--qopt--fight");
    const battle = () =>
      state.loops.stack.find((row) => row.loopId === "battle")?.local as
        | { end?: { kind: string } }
        | undefined;
    const seen: string[] = [];
    for (let turn = 0; turn < 200 && battle(); turn += 1) {
      const kind = battle()?.end?.kind;
      if (kind) seen.push(kind);
      if (openDayWait(state.loops.stack)) state = endWait(state);
      else if (end === "retreated") state = press(state, "--retreat");
      else if (open(state).some((o) => o.promptId.endsWith("--fight")))
        state = press(state, "--fight");
      else state = press(state, "--attack");
    }
    expect(seen).toContain(end);
    expect(quests(state).flags).toEqual([flag]);
  });

  it("a lost game remembers nothing", () => {
    const play = freshPlay();
    configureQuestsFromPack(play, PACK, 2);
    ensureClock(play).outcome = { lost: true } as never;
    applyDungeonEffects(play, "barrow", "left");
    expect(ensureQuests(play).flags).toEqual([]);
  });

  it("a quest that has begun is unchanged when it has no effects", () => {
    const play = freshPlay();
    configureQuestsFromPack(play, PACK, 2);
    expect(beginQuest(play, play.groups[0]?.id ?? "", "den").ok).toBe(true);
    applyDungeonEffects(play, "den", "left");
    expect(ensureQuests(play).flags).toEqual([]);
  });
});

describe("a discovery, revealed", () => {
  const empty: TombRecord = {
    ...structuredClone(TOMB),
    layout: {
      rooms: [
        room(0, "nothing", { left: 1 }),
        room(1, "nothing", { ahead: 2 }),
        room(2, "guardian"),
      ],
      exit: { x: 3, y: 3 },
    },
    discoveries: { "1": { caption: "A cold hearth.", flag: "saw-hearth" } },
  };

  it("sets its flag once and shows its caption, through a save", () => {
    let state = atQuest(BARROW, ["hero-a"], (play) => {
      configureQuestsFromPack(play, PACK, 2);
      ensureQuests(play).tombs = { barrow: structuredClone(empty) };
    });
    state = press(state, "--pick--quest");
    expect(projectShellView(state).table?.tomb?.discovery).toBeNull();
    state = press(state, "--bold--left");
    expect(quests(state).flags).toEqual(["saw-hearth"]);
    expect(projectShellView(state).table?.tomb?.discovery).toBe("A cold hearth.");
    const restored = deserializeShellState(serializeShellState(state));
    refreshOffersAfterRestore(restored);
    expect(projectShellView(restored).table?.tomb?.discovery).toBe("A cold hearth.");
    expect(quests(restored).log.filter((row) => row === "flag:saw-hearth")).toHaveLength(1);
  });
});
