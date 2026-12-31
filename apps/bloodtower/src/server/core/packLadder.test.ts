import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ensureChapters,
  restoreChapters,
  snapshotChapters,
} from "../../engine/loops/chapter/chapters.ts";
import { queueRemoval } from "../../engine/loops/chapter/pieces.ts";
import { initPlayState, type PlayState } from "../../engine/loops/chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../../engine/loops/day/clock.ts";
import { openDayWait } from "../../engine/loops/day/wait.ts";
import type { EncounterLocal } from "../../engine/loops/encounter/loop.ts";
import { configurePicks, setMoves } from "../../engine/loops/encounter/picks.ts";
import { type GroupTurnLocal, isBetweenMoves } from "../../engine/loops/group-turn/loop.ts";
import { completeQuest } from "../../engine/loops/quest/quest.ts";
import { ensureQuests, openQuestTokens, setQuestChapter } from "../../engine/loops/quest/store.ts";
import { checkTheBoard } from "../../engine/loops/session/boardCheck.ts";
import { PROVING_GROUNDS_PLAY } from "../../engine/loops/session/playContent.ts";
import {
  initialShellState,
  type ShellState,
  SUPPORTED_CHECKPOINT_VERSIONS,
} from "../../engine/loops/session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../../engine/loops/session/stepShell.ts";
import { configureStoryPlay, type StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { TOWER_ACTION } from "../../engine/loops/tower/loop.ts";
import { buildObjectives } from "../../engine/views/objectives.ts";
import { project } from "../../engine/views/project.ts";
import {
  compileEditedFixture,
  FIXTURE_PACKS_DIR,
  ladderStory,
  routeStory,
  type SourceJson,
  LADDER_WORDS as WORDS,
} from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import { deserializeShellState, serializeShellState } from "./serialize.ts";

/*
 * #1382 and #1385 (DEC-1039, DEC-1040, DEC-1051): the objectives, "What you know" and the
 * Board pieces a story pack names. The story is a compiled pack, loaded as the host loads it, and
 * played through the shell by presses.
 */

const VILLAGE = "N-egans-end";
const FOREST = "N-muted-forest";
const KEEP = "E-inner-kinghills";
const BARROWS = "E-utars-barrows";
const TOMBSTONES = "E-greater-tombstones";
const DESERT = "S-howling-desert";
const GRASS = "W-the-grass-sea";
const SEED = "ladder~test-event:none";

let ladder: { packsDir: string; remove: () => void };
let routed: { packsDir: string; remove: () => void };
beforeAll(async () => {
  [ladder, routed] = await Promise.all([
    compileEditedFixture(({ test }) => ladderStory(test)),
    compileEditedFixture(({ test }) => routeStory(test)),
  ]);
}, 30_000);
afterAll(() => {
  ladder.remove();
  routed.remove();
});

const catalogOf = (packsDir: string) => {
  const catalog = loadStoryCatalog(packsDir);
  return { catalog, story: catalog.stories.find((item) => item.card.id === "test") };
};
const playIn = (packsDir: string): StoryPlayData => {
  const { catalog, story } = catalogOf(packsDir);
  if (!story?.play) throw new Error(`No story: ${JSON.stringify(catalog.issues)}`);
  return story.play;
};

type Options = {
  chapter?: number;
  done?: string[];
  inside?: boolean;
  moves?: number;
  packsDir?: string;
  seed?: string;
};

/** A loaded story in play: the party at `space` in `chapter`, on its turn or inside the building. */
const build = (space: string, options: Options = {}): ShellState => {
  const { chapter = 1, done = [], inside = false, moves = 3, seed = SEED } = options;
  const packsDir = options.packsDir ?? ladder.packsDir;
  const heroes = ["hero-a", "hero-b"];
  const play = initPlayState(seed, PROVING_GROUNDS_PLAY);
  configureStoryPlay(play, playIn(packsDir), seed);
  const store = ensureChapters(play);
  store.current = chapter;
  store.stage = "days";
  // Each chapter's quests go down as it opens, by the chapter's own enter.
  for (let at = 1; at <= chapter; at += 1) {
    store.entered.push(at);
    const def = store.plan.chapters.find((row) => row.index === at);
    for (const quest of def?.quests ?? []) {
      const map = setQuestChapter(play, at).bySpace;
      if (map[quest.spaceId] === quest.id) store.tokens[quest.spaceId] = quest.id;
    }
  }
  const quests = ensureQuests(play);
  quests.bySpace = { ...store.tokens };
  quests.done.push(...done);
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  group.spaceId = space;
  group.heroIds = [...heroes];
  group.insideBuilding = inside;
  configurePicks(play, { chapter });
  setMoves(play, group.id, moves);
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: 10, max: 10 },
      gold: 15,
    });
  }
  const story = catalogOf(packsDir).story;
  const base = initialShellState({ sessionId: "s", seed, stories: story ? [story] : [] });
  const turn: GroupTurnLocal = {
    groupId: group.id,
    movesLeft: moves,
    awaitingPress: false,
    encounterPending: inside,
    landedOnBuildingWithNoMoves: false,
  };
  const encounter: EncounterLocal = {
    groupId: group.id,
    movesLeft: moves,
    serial: 0,
    step: { kind: "menu" },
  };
  const state: ShellState = {
    ...base,
    screen: "play",
    stage: "playing",
    activeGameId: "game-1",
    play,
    holdings: Object.fromEntries(heroes.map((id, at) => [id, `pad-${at + 1}`])),
    loops: {
      ...base.loops,
      stack: [
        { loopId: "group-turn", phase: "body", local: turn, finishing: false },
        ...(inside
          ? [{ loopId: "encounter", phase: "body", local: encounter, finishing: false }]
          : []),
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
const groupOf = (state: ShellState) => playOf(state).groups[0]?.id ?? "";
const turnOf = (state: ShellState) =>
  state.loops.stack.find((row) => row.loopId === "group-turn")?.local as GroupTurnLocal;
const prompts = (state: ShellState) =>
  state.offered.flatMap((row) =>
    row.open && !row.promptId.startsWith("menu-") ? [row.promptId] : [],
  );
const step = (state: ShellState, promptId: string, actionId: string) =>
  stepShell(state, { kind: "press", v: 1, deviceId: "pad-1", promptId, actionId });
const press = (state: ShellState, suffix: string): ShellState => {
  const offer = state.offered.find((row) => row.open && row.promptId.endsWith(suffix));
  if (!offer) throw new Error(`No ${suffix} in ${prompts(state)}`);
  return step(state, offer.promptId, offer.actionId).state;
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
/** Finishes a quest as the game does, then lets the turn go on. */
const finish = (state: ShellState, ...ids: string[]): ShellState => {
  for (const id of ids) completeQuest(playOf(state), groupOf(state), id);
  refreshOffersAfterRestore(state);
  return state;
};
const band = (state: ShellState) => projectShellView(state).table?.objectives;
const task = (state: ShellState) => projectShellView(state).table?.pieceTask;
const piecesPrompts = (state: ShellState) =>
  prompts(state).filter((id) => id.startsWith("pieces-done--"));
const confirmAll = (start: ShellState): ShellState => {
  let state = start;
  for (let at = 0; at < 10 && prompts(state).length > 0; at += 1) {
    const open = prompts(state).find((id) => /^(pieces-done|warden-token)/.test(id));
    if (!open) return state;
    state = press(state, open);
  }
  return state;
};
const walks = (state: ShellState) =>
  prompts(state).filter((id) => id.startsWith("walk--") || id.startsWith("enter--"));
const check = (state: ShellState) => {
  const found = checkTheBoard(state, (id) => id);
  if (!found) throw new Error("no board check");
  return found;
};

describe("loading a story with objectives and Board pieces", () => {
  it("puts the words, not their ids, in the game's plan", () => {
    expect(catalogOf(ladder.packsDir).catalog.issues).toEqual([]);
    const plan = playIn(ladder.packsDir).chapters;
    expect(plan?.objectives?.goal).toEqual({
      before: WORDS["copy.goal.before-barrow"],
      after: WORDS["copy.goal.after-barrow"],
      changesAfter: "barrow",
    });
    expect(plan?.pieces?.quests.ambush).toEqual({ piece: "foe-token", opensAfter: "herald" });
    expect(plan?.pieces?.onChapter[3]).toEqual([
      WORDS["copy.piece.barrow-unlock"],
      WORDS["copy.piece.barrow-foe"],
    ]);
    expect(JSON.stringify([plan?.objectives, plan?.pieces])).not.toContain("copy.");
  });

  it("does not compile with a line that lacks its blank or a quest nobody is asked to place", async () => {
    type Pieces = { place: unknown[] };
    const broken: Array<[string, (pack: SourceJson) => void]> = [
      [
        "has no {place}",
        ({ assets }) => {
          (assets as Record<string, { text: string }>)["copy.piece.remove-done"] = {
            type: "atomic",
            kind: "caption",
            text: "Take it off.",
          } as never;
        },
      ],
      ["never asks for its piece", ({ pieces }) => (pieces as Pieces).place.shift()],
    ];
    for (const [message, breaks] of broken) {
      await expect(
        compileEditedFixture(({ test }) => {
          ladderStory(test);
          breaks(test);
        }),
        message,
      ).rejects.toThrow(message);
    }
  }, 30_000);
});

describe("The Ambush waits for Tomas (DEC-1040)", () => {
  it("is nowhere on the Board on day 1: not a marker, a token, a lead, a row or a piece", () => {
    const state = build(FOREST);
    const play = playOf(state);
    expect(openQuestTokens(play).map((row) => row.questId)).toEqual(["herald"]);
    expect(ensureChapters(play).tokens).toEqual({ [VILLAGE]: "herald" });
    expect(prompts(state).some((id) => id.startsWith("enter--"))).toBe(false);
    expect(check(state).quests.map((row) => row.id)).toEqual(["herald"]);
    const { table } = project(projectShellView(state), { kind: "board" }) as {
      table?: { leads?: { questId: string }[] };
    };
    expect(table?.leads?.map((row) => row.questId)).toEqual(["herald"]);
  });

  it("stays closed when the chapter is chosen again and after Continue", () => {
    const state = build(FOREST);
    expect(setQuestChapter(playOf(state), 1).bySpace).toEqual({ [VILLAGE]: "herald" });
    const back = restored(state);
    expect(setQuestChapter(playOf(back), 1).bySpace).toEqual({ [VILLAGE]: "herald" });
  });

  it("opens with a Foe token once Tomas is heard, and the turn waits for its Done", () => {
    let state = finish(build(VILLAGE), "herald");
    const play = playOf(state);
    expect(ensureQuests(play).bySpace[FOREST]).toBe("ambush");
    expect(ensureQuests(play).markersByChapter?.[1]?.[FOREST]).toBe("ambush");
    expect(ensureChapters(play).tokens[FOREST]).toBe("ambush");
    expect(prompts(state)).toEqual(["pieces-done--herald-done"]);
    expect(task(state)).toEqual({
      title: "Set the table",
      lines: ["Take the piece off Egan’s End (North). That job is done."],
      promptId: "pieces-done--herald-done",
    });
    state = press(state, "herald-done");
    expect(prompts(state)).toEqual(["pieces-done--herald-opens"]);
    expect(task(state)?.lines).toEqual([WORDS["copy.piece.herald-foe"]]);
    state = press(state, "herald-opens");
    expect(task(state)).toBeUndefined();
    expect(walks(state).length).toBeGreaterThan(0);
    expect(check(state).quests).toEqual([
      expect.objectContaining({ id: "ambush", piece: "Foe token", place: "Muted Forest" }),
    ]);
  });

  it("is heard in the village itself: Quest, his scene, then the prompts on the way out", () => {
    let state = press(build(VILLAGE, { inside: true }), "--pick--quest");
    for (let at = 0; at < 20 && !ensureQuests(playOf(state)).done.includes("herald"); at += 1) {
      const wait = state.offered.find((row) => row.open && !/--(leave|help)/.test(row.promptId));
      if (!wait) throw new Error(`The scene waits on nothing: ${JSON.stringify(state.offered)}`);
      state = step(state, wait.promptId, wait.actionId).state;
    }
    // His scene still has the TV: nothing is asked over it.
    expect(state.loops.stack.at(-1)?.loopId).toBe("encounter");
    expect(ensureChapters(playOf(state)).pieceTasks).toHaveLength(2);
    expect(task(state)).toBeUndefined();
    state = endWaits(state);
    // Out of moves, the building still offers Leave; the turn asks once it is outside.
    expect(piecesPrompts(state)).toEqual([]);
    state = press(state, "leave--hero-a");
    expect(turnOf(state).movesLeft).toBe(0);
    expect(piecesPrompts(state)).toEqual(["pieces-done--herald-done"]);
    expect(piecesPrompts(press(state, "herald-done"))).toEqual(["pieces-done--herald-opens"]);
  });

  it("is open from the start of a game that begins with Tomas already heard", () => {
    const play = initPlayState(`${SEED}~test-quests-done:herald`, PROVING_GROUNDS_PLAY);
    configureStoryPlay(play, playIn(ladder.packsDir), SEED);
    expect(ensureQuests(play).bySpace[FOREST]).toBe("ambush");
  });
});

describe("the prompt holds the turn (#1385)", () => {
  it("offers nothing else, and a stale or repeated Done changes nothing", () => {
    const state = finish(build(VILLAGE), "herald");
    expect(walks(state)).toEqual([]);
    expect(isBetweenMoves(playOf(state), turnOf(state))).toBe(false);
    const early = step(state, "pieces-done--herald-opens", "continue").state;
    expect(piecesPrompts(early)).toEqual(["pieces-done--herald-done"]);
    const once = press(state, "herald-done");
    const twice = step(once, "pieces-done--herald-done", "continue").state;
    expect(piecesPrompts(twice)).toEqual(["pieces-done--herald-opens"]);
  });

  it("saves at each Done, and Continue asks only for what is left", () => {
    const state = finish(build(VILLAGE), "herald");
    expect(piecesPrompts(restored(state))).toEqual(["pieces-done--herald-done"]);
    const { state: once, effects } = step(state, "pieces-done--herald-done", "continue");
    expect(effects.some((effect) => effect.kind === "checkpoint-write")).toBe(true);
    const back = restored(once);
    expect(piecesPrompts(back)).toEqual(["pieces-done--herald-opens"]);
    expect(walks(press(back, "herald-opens")).length).toBeGreaterThan(0);
  });

  it("keeps the turn open for the prompt when the party has no moves left", () => {
    const start = build(VILLAGE);
    turnOf(start).movesLeft = 0;
    let state = finish(start, "herald");
    expect(piecesPrompts(state)).toEqual(["pieces-done--herald-done"]);
    state = press(state, "herald-done");
    expect(state.loops.stack.some((row) => row.loopId === "group-turn")).toBe(true);
    expect(piecesPrompts(state)).toEqual(["pieces-done--herald-opens"]);
  });

  it("comes after the Warden's own token, one prompt at a time", () => {
    let state = finish(build(KEEP, { chapter: 2, done: ["herald", "ambush"] }), "barrow");
    expect(prompts(state).some((id) => id.startsWith("pieces-done"))).toBe(false);
    expect(projectShellView(state).table?.wardenToken).toBeTruthy();
    expect(task(state)).toBeUndefined();
    state = press(state, prompts(state)[0] ?? "");
    expect(prompts(state)).toEqual(["pieces-done--barrow-done"]);
    expect(task(state)?.lines).toEqual([
      "Take the piece off Inner Kinghills (East). That job is done.",
    ]);
  });
});

describe("a piece whose job is gone comes off the Board", () => {
  const atTower = (): string => {
    const space = PROVING_GROUNDS_PLAY.board.spaces.find((row) => row.tower_adjacent);
    if (!space) throw new Error("no space beside the Tower");
    return space.id;
  };
  const third = (done: string[]) => {
    const state = build(atTower(), { chapter: 3, done });
    ensureChapters(playOf(state)).towerUnlocked = true;
    refreshOffersAfterRestore(state);
    return state;
  };
  const enterTower = (state: ShellState) => {
    const offer = state.offered.find((row) => row.open && row.actionId === TOWER_ACTION);
    if (!offer) throw new Error(`No Tower in ${prompts(state)}`);
    return step(state, offer.promptId, offer.actionId);
  };
  const towers = (state: ShellState) =>
    state.loops.stack.filter((row) => row.loopId === "tower").length;

  it("at the first Tower entry: each open side job, before the Tower opens, and once", () => {
    const start = third(["herald", "ambush", "barrow", "lock", "shrine"]);
    const entered = enterTower(start);
    expect(entered.effects.some((effect) => effect.kind === "checkpoint-write")).toBe(true);
    let state = entered.state;
    expect(towers(state)).toBe(0);
    expect(piecesPrompts(state)).toEqual(["pieces-done--grain-cache-tower"]);
    expect(task(state)?.lines).toEqual([
      "Take the piece off Utar’s Barrows (East). You entered the Tower, and that job is closed.",
    ]);
    // A Continue between the two asks for the second alone.
    state = restored(press(state, "grain-cache-tower"));
    expect(piecesPrompts(state)).toEqual(["pieces-done--last-stand-tower"]);
    expect(towers(state)).toBe(0);
    state = press(state, "last-stand-tower");
    expect(towers(state)).toBe(1);
    expect(ensureChapters(playOf(state)).detoursClosed).toEqual(["grain-cache", "last-stand"]);
    expect(ensureChapters(playOf(state)).pieceTasks).toEqual([]);
    expect(turnOf(state).movesLeft).toBe(2);
  });

  it("with no side job open, the Tower opens at the press", () => {
    const done = ["herald", "ambush", "barrow", "lock", "grain-cache", "shrine", "last-stand"];
    const { state } = enterTower(third(done));
    expect(towers(state)).toBe(1);
    expect(piecesPrompts(state)).toEqual([]);
  });

  it("when its days ran out, with that line", () => {
    const state = build(VILLAGE, { chapter: 2, done: ["herald", "ambush"] });
    const play = playOf(state);
    queueRemoval(play, ensureChapters(play), { id: "grain-cache", spaceId: BARROWS }, "expired");
    refreshOffersAfterRestore(state);
    expect(task(state)?.lines).toEqual([
      "Take the piece off Utar’s Barrows (East). The days ran out.",
    ]);
  });
});

describe("the objectives (DEC-1039)", () => {
  it("day 1: Tomas alone, no side job, and the winter grain", () => {
    expect(band(build(VILLAGE))).toEqual({
      current: WORDS["copy.objective.hear-tomas"],
      side: null,
      goal: WORDS["copy.goal.before-barrow"],
      goalChanged: false,
    });
  });

  it("after Tomas the forest is next, on the TV and the iPad", () => {
    const state = confirmAll(finish(build(VILLAGE), "herald"));
    expect(band(state)?.current).toBe(WORDS["copy.objective.muted-forest"]);
    expect(check(state).objectives?.clues).toEqual([WORDS["copy.clue.herald"]]);
  });

  it("chapter 2: The Keep Below, with the Grain Cache beside it and no made-up day count", () => {
    const state = build(KEEP, { chapter: 2, done: ["herald", "ambush"] });
    expect(band(state)).toMatchObject({
      current: WORDS["copy.objective.barrow"],
      side: { line: WORDS["copy.side.grain-cache"], countdown: null, lastDay: false },
      goalChanged: false,
    });
    ensureChapters(playOf(state)).sideJobDays = { "grain-cache": 3 };
    expect(band(state)?.side).toMatchObject({ countdown: "3 days left.", lastDay: false });
    ensureChapters(playOf(state)).sideJobDays = { "grain-cache": 1 };
    expect(band(state)?.side).toMatchObject({
      countdown: WORDS["copy.timer.last-day"],
      lastDay: true,
    });
  });

  it("The Keep Below turns the goal, adds its clue and points to The Lock", () => {
    const state = finish(build(KEEP, { chapter: 2, done: ["herald", "ambush"] }), "barrow");
    expect(band(state)).toMatchObject({
      current: WORDS["copy.objective.lock"],
      goal: WORDS["copy.goal.after-barrow"],
      goalChanged: true,
    });
    expect(check(state).objectives?.clues.at(-1)).toBe(WORDS["copy.clue.barrow"]);
  });

  it("the last step is the Tower", () => {
    const done = ["herald", "ambush", "barrow", "lock"];
    expect(band(build(DESERT, { chapter: 3, done }))?.current).toBe(WORDS["copy.objective.tower"]);
  });

  it("names the Warden nowhere before The Keep Below is done, with Check the Board open too", () => {
    for (const [chapter, done] of [
      [1, []],
      [1, ["herald"]],
      [2, ["herald", "ambush"]],
      [2, ["herald", "ambush", "grain-cache"]],
    ] as const) {
      const state = build(VILLAGE, { chapter, done: [...done] });
      for (const panel of [null, "check-the-board"] as const) {
        const view = projectShellView({ ...state, gearPanel: panel, gearPaused: panel !== null });
        const { heroes: _heroes, ...board } = view;
        const seen = [
          JSON.stringify({ table: board.table, boardCheck: board.gear?.boardCheck }),
          JSON.stringify(project(view, { kind: "device", deviceId: "pad-1" })),
        ].join();
        expect(seen, `${done} ${panel}`).not.toMatch(/warden/i);
        expect(view.gear?.boardCheck !== undefined).toBe(panel !== null);
      }
    }
  });

  it("Check the Board has him again once the goal has turned", () => {
    const state = finish(build(KEEP, { chapter: 2, done: ["herald", "ambush"] }), "barrow");
    expect(check(state).warden).toMatchObject({ onBoard: true });
    const later = build(DESERT, { chapter: 3, done: ["herald", "ambush", "barrow"] });
    expect(check(later).warden).toBeDefined();
  });
});

describe("which side job the TV shows (DEC-1051)", () => {
  const jobs = (days: Record<string, number>, edit?: (state: ShellState) => void) => {
    const state = build(DESERT, { chapter: 3, done: ["herald", "ambush", "barrow"] });
    ensureChapters(playOf(state)).sideJobDays = days;
    edit?.(state);
    return buildObjectives(playOf(state), true)?.side.map((row) => row.id);
  };
  const shrineFirst = (state: ShellState) => {
    const route = ensureChapters(playOf(state)).plan.route;
    route?.detours.sort((a, b) => Number(b.id === "shrine") - Number(a.id === "shrine"));
    expect(route?.detours[0]?.id).toBe("shrine");
  };

  it("the one with the fewest days left, and an unknown count last", () => {
    expect(jobs({ "grain-cache": 4, shrine: 3, "last-stand": 2 })).toEqual([
      "last-stand",
      "shrine",
      "grain-cache",
    ]);
    expect(jobs({ shrine: 9 })).toEqual(["shrine", "grain-cache", "last-stand"]);
  });

  it("on a tie, the one that opened first, whatever the pack's order", () => {
    expect(jobs({ "grain-cache": 2, shrine: 2, "last-stand": 5 }, shrineFirst)).toEqual([
      "grain-cache",
      "shrine",
      "last-stand",
    ]);
  });

  it("The Shrine and The Last Stand open together, so their tie goes by the pack's order", () => {
    expect(jobs({ "grain-cache": 5, shrine: 2, "last-stand": 2 })?.slice(0, 2)).toEqual([
      "shrine",
      "last-stand",
    ]);
    const lastFirst = (state: ShellState) => {
      ensureChapters(playOf(state)).plan.route?.detours.reverse();
    };
    expect(jobs({ "grain-cache": 5, shrine: 2, "last-stand": 2 }, lastFirst)?.slice(0, 2)).toEqual([
      "last-stand",
      "shrine",
    ]);
  });

  it("Check the Board lists all of them, and the TV's band only the first", () => {
    const state = build(DESERT, { chapter: 3, done: ["herald", "ambush", "barrow"] });
    ensureChapters(playOf(state)).sideJobDays = { shrine: 1 };
    expect(band(state)?.side?.line).toBe(WORDS["copy.side.shrine"]);
    expect(check(state).objectives?.side).toEqual([
      {
        id: "shrine",
        line: WORDS["copy.side.shrine"],
        countdown: WORDS["copy.timer.last-day"],
      },
      { id: "grain-cache", line: WORDS["copy.side.grain-cache"], countdown: null },
      { id: "last-stand", line: WORDS["copy.side.last-stand"], countdown: null },
    ]);
  });
});

describe("Continue", () => {
  it("keeps the objectives and What you know in the order it was learned", () => {
    const state = confirmAll(
      finish(build(KEEP, { chapter: 2 }), "herald", "ambush", "grain-cache", "barrow"),
    );
    const clues = ["herald", "ambush", "grain-cache", "barrow"].map(
      (id) => WORDS[`copy.clue.${id}` as keyof typeof WORDS],
    );
    expect(check(state).objectives?.clues).toEqual(clues);
    const back = restored(state);
    expect(check(back).objectives).toEqual(check(state).objectives);
    expect(band(back)).toEqual(band(state));
  });

  it("the piece check names every quest's piece and place, as Check the Board does", () => {
    const state = build(DESERT, { chapter: 3, done: ["herald", "ambush", "barrow"] });
    const rows = projectShellView({
      ...state,
      screen: "piece-check",
      pieceCheck: { steps: ["quest-tokens"], index: 0, skipped: [] } as never,
    }).pieceCheck?.questTokens?.map((row) => [row.piece, row.spaceId]);
    const pieces = [
      ["Dungeon token", BARROWS],
      ["Quest marker", TOMBSTONES],
      ["Quest marker", DESERT],
      ["Foe token", GRASS],
    ];
    expect(rows).toEqual(pieces);
    expect(check(state).quests.map((row) => row.piece)).toEqual(pieces.map(([piece]) => piece));
  });
});

describe("a story or a save with none of this plays as before", () => {
  it("shows no band, asks for no piece, and has both quests of chapter 1 open", () => {
    for (const packsDir of [routed.packsDir, FIXTURE_PACKS_DIR]) {
      const state = finish(build(VILLAGE, { packsDir }), "herald");
      expect(band(state)).toBeUndefined();
      expect(piecesPrompts(state)).toEqual([]);
      expect(walks(state).length).toBeGreaterThan(0);
      expect(ensureQuests(playOf(build(VILLAGE, { packsDir }))).bySpace[FOREST]).toBe("ambush");
      const board = check(state);
      expect(board.objectives).toBeUndefined();
      expect(board.warden?.line).toBe("The Warden is not on the Board.");
      expect(board.quests[0]).not.toHaveProperty("piece");
    }
  });

  it("a save with a route and no pieces goes on without them, though the pack now has them", () => {
    const state = build(VILLAGE, { packsDir: routed.packsDir });
    const save = { ...(serializeShellState(state) as object), version: "0.0.0-pack-route" };
    expect(SUPPORTED_CHECKPOINT_VERSIONS).toContain("0.0.0-pack-route");
    const back = deserializeShellState(save as never);
    refreshOffersAfterRestore(back);
    const play = playOf(back);
    restoreChapters(play, snapshotChapters(play));
    expect(band(back)).toBeUndefined();
    expect(ensureQuests(play).bySpace[FOREST]).toBe("ambush");
    expect(piecesPrompts(finish(back, "herald"))).toEqual([]);
  });
});
