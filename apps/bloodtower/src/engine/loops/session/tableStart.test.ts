import type { SetupManifest } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import {
  COLD_OPEN_MOMENTS,
  type ColdOpenWords,
  NO_OPENING_WAIT_ID,
  OPENING_HOLD_MS,
  OPENING_MOMENTS,
  OPENING_SKIP_ACTION,
  OPENING_SKIP_PROMPT,
  openingWaitId,
} from "../../../protocols/opening.ts";
import { project } from "../../views/project.ts";
import { ensureClock, heroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import { openOpeningWait } from "../game/loop.ts";
import { seatOnContinue } from "./continueSeats.ts";
import { shellEffectSchema } from "./effects.ts";
import { enterConnectEvents, enterWithoutEvents } from "./enterKit.ts";
import type { ShellEvent } from "./events.ts";
import { type ShellStory, TEST_STORY } from "./pack.ts";
import { initialShellState, type ShellState } from "./state.ts";
import { stepShell } from "./stepShell.ts";
import type { StoryPlayData } from "./storyPlay.ts";
import { TOWER_CONNECTED_UNCALIBRATED, TOWER_DISCONNECTED, TOWER_READY } from "./tower.ts";
import { projectShellView } from "./view.ts";

/* The table opening: DEC-1009's shared start, DEC-963's first-move line and DEC-1010's lists. */

const ASSIGNMENTS = (["N", "E", "S", "W"] as const).map((kingdom, index) => ({
  hero: `hero-${"abcd"[index]}`,
  kingdom,
}));
const TOGETHER = { mode: "all-same" as const, space: "N-egans-end", assignments: ASSIGNMENTS };
const FIRST_MOVE = {
  line: "The party's line.",
  solo: "One hero's line.",
  ipad: "Above the moves.",
};
const MANIFEST: SetupManifest = {
  markers: {
    placed: [
      { space: "N-egans-end", count: 1 },
      { space: "N-muted-forest", count: 1 },
    ],
    held: 1,
  },
  skulls: { in_play: 22, spare: 2 },
  box: ["all cards", "the haggle die"],
};

const storyWith = (play: Partial<StoryPlayData>, setup?: SetupManifest): ShellStory => ({
  ...TEST_STORY,
  ...(setup ? { setup: [{ id: "game-list", label: "This game" }], setupManifest: setup } : {}),
  play: { quests: { chapters: [], scenes: [] }, chapters: null, ...play },
});

const press = (promptId: string, actionId: string, deviceId = "ipad-0"): ShellEvent => ({
  kind: "press",
  v: 1,
  deviceId,
  promptId,
  actionId,
});

const run = (state: ShellState, ...events: ShellEvent[]) => {
  const commands: { capabilityId: string; params: Record<string, unknown> }[] = [];
  const beats: { beat: string; context: Record<string, unknown> }[] = [];
  let cursor = state;
  for (const event of events) {
    const result = stepShell(cursor, event);
    cursor = result.state;
    for (const effect of result.effects) {
      if (effect.kind === "tower-command") commands.push(effect);
      if (effect.kind === "beat") {
        // As the host reads it: a context field the effect's schema drops never reaches the TV.
        const parsed = shellEffectSchema.parse(effect);
        if (parsed.kind === "beat") beats.push(parsed);
      }
    }
  }
  return { state: cursor, commands, beats };
};

const table = (story: ShellStory) =>
  run(initialShellState({ sessionId: "s", seed: "seed", stories: [story] }), {
    kind: "start-session",
    v: 1,
    seed: "seed",
    sessionId: "s",
  }).state;

/** Through Pick story, the settings and the party: the setup's first step is on. */
const toSetup = (state: ShellState, heroes: number): ShellState =>
  run(
    state,
    press("continue-pick-story-test", "continue"),
    {
      kind: "set-setting",
      v: 1,
      deviceId: "ipad-0",
      settingId: "party-size",
      optionId: `n-${heroes}`,
    },
    press("continue-game-settings", "continue"),
    ...TEST_STORY.heroes.slice(0, heroes).map(
      (hero, index): ShellEvent => ({
        kind: "hero-hold",
        v: 1,
        deviceId: `ipad-${index}`,
        heroId: hero.id,
        action: "take",
      }),
    ),
    press("continue-claim-heroes", "continue"),
  ).state;

const joinAll = (state: ShellState, heroes: number): ShellState =>
  run(
    state,
    ...Array.from(
      { length: heroes },
      (_, index): ShellEvent => ({ kind: "device-join", v: 1, deviceId: `ipad-${index}` }),
    ),
  ).state;

const setupPresses = (state: ShellState): ShellEvent[] =>
  state.setupSteps.flatMap((step) => [
    ...(step.id === "starting-purse" ? [press(`spin-setup-${step.id}`, "spin")] : []),
    press(`continue-setup-${step.id}`, "continue"),
  ]);

const toOpening = (story: ShellStory, heroes = 4, enter = enterWithoutEvents()) => {
  const ready = toSetup(joinAll(run(table(story), ...enter).state, heroes), heroes);
  return run(ready, ...setupPresses(ready));
};

const skip = press(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);

/** Ends the waits that end by themselves, up to the first turn. */
const toTurn = (state: ShellState) => {
  let cursor = state;
  const beats: ReturnType<typeof run>["beats"] = [];
  for (let guard = 0; guard < 20; guard += 1) {
    const wait = openDayWait(cursor.loops.stack);
    if (!wait) break;
    const next = run(cursor, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
    cursor = next.state;
    beats.push(...next.beats);
  }
  return { state: cursor, beats };
};

const tv = (state: ShellState) => project(projectShellView(state), { kind: "board" });
const ipad = (state: ShellState, deviceId = "ipad-0") =>
  project(projectShellView(state), { kind: "device", deviceId });
const offered = (state: ShellState) =>
  state.offered.filter((offer) => offer.open).map((offer) => `${offer.promptId}/${offer.actionId}`);

describe("every hero starts on one space (DEC-1009, #1166)", () => {
  it.each([1, 2, 3, 4])("%i heroes stand on Egan's End as one group", (heroes) => {
    const { state } = run(toOpening(storyWith({ start: TOGETHER }), heroes).state, skip);
    expect(state.play?.groups).toHaveLength(1);
    expect(state.play?.groups[0]).toMatchObject({ spaceId: "N-egans-end", insideBuilding: false });
    expect([...(state.play?.groups[0]?.heroIds ?? [])].sort()).toEqual(
      TEST_STORY.heroes.slice(0, heroes).map((hero) => hero.id),
    );
    expect(state.play?.turnOrder).toEqual([state.play?.groups[0]?.id]);
  });

  it("keeps each hero's home kingdom and share of the purse", () => {
    const play = (start: StoryPlayData["start"]) =>
      run(toOpening(storyWith({ ...(start ? { start } : {}) })).state, skip).state.play;
    const together = play(TOGETHER);
    const apart = play({ mode: "one-per-kingdom-citadel", assignments: ASSIGNMENTS });
    if (!together || !apart) throw new Error("no play");
    expect(together.content.start.assignments).toEqual(apart.content.start.assignments);
    for (const { hero } of ASSIGNMENTS) {
      expect(heroSheet(ensureClock(together), hero).gold).toBe(
        heroSheet(ensureClock(apart), hero).gold,
      );
    }
  });

  it("day 1's first turn opens on the arrival scene, once, after the chapter's card", () => {
    const opened = run(toOpening(storyWith({ start: TOGETHER })).state, skip);
    const turn = toTurn(opened.state);
    const arrivals = [...opened.beats, ...turn.beats].filter((row) => row.beat === "space.arrive");
    expect(arrivals.map((row) => row.context)).toEqual([
      expect.objectContaining({ space: "N-egans-end", first_visit: true, game_start: true }),
    ]);
    expect(turn.state.play?.visited).toContain("space:N-egans-end");
    const apart = run(toOpening(storyWith({})).state, skip);
    expect(
      [...apart.beats, ...toTurn(apart.state).beats].some((row) => row.beat === "space.arrive"),
    ).toBe(false);
  });
});

describe("the first-move line (DEC-963, #1114)", () => {
  const story = storyWith({ start: TOGETHER, firstMove: FIRST_MOVE });
  const firstTurn = (heroes = 4, from = story) =>
    toTurn(run(toOpening(from, heroes).state, skip).state).state;

  it("shows on the TV with the group's names, and on that group's iPads only", () => {
    const state = joinAll(firstTurn(2), 3);
    expect(tv(state).firstMove?.line).toBe("The party's line.");
    expect(tv(state).firstMove?.group).toMatch(/^Hero [AB] and Hero [AB]$/);
    expect(ipad(state, "ipad-0").firstMoveHint).toBe("Above the moves.");
    expect(ipad(state, "ipad-1").firstMoveHint).toBe("Above the moves.");
    // An iPad that holds no hero waits like any other.
    expect(ipad(state, "ipad-2").firstMoveHint).toBeUndefined();
  });

  it("only the first group's iPads carry it when the heroes start apart", () => {
    const state = firstTurn(2, storyWith({ firstMove: FIRST_MOVE }));
    const first = state.play?.turnOrder[0];
    const holder = first ? state.holdings[first] : null;
    const hints = ["ipad-0", "ipad-1"].filter((id) => ipad(state, id).firstMoveHint !== undefined);
    expect(hints).toEqual([holder]);
  });

  it("has its own words for one hero, and stays off the chapter's card", () => {
    const opened = run(toOpening(story, 1).state, skip).state;
    expect(tv(opened).firstMove).toBeUndefined();
    expect(tv(toTurn(opened).state).firstMove?.line).toBe("One hero's line.");
    expect(tv(firstTurn(1, storyWith({ start: TOGETHER }))).firstMove).toBeUndefined();
  });

  it.each(["walk", "enter", "end-turn"])(
    "%s ends it for good, and Back does not bring it back",
    (actionId) => {
      const state = firstTurn();
      const offer = state.offered.find((row) => row.actionId === actionId);
      if (!offer) throw new Error(`no ${actionId}`);
      let after = run(state, press(offer.promptId, actionId)).state;
      expect(tv(after).firstMove).toBeUndefined();
      const back = after.offered.find((row) => row.actionId === "back");
      if (actionId === "walk") {
        if (!back) throw new Error("no Back");
        after = run(after, press(back.promptId, "back")).state;
        expect(after.play?.groups[0]?.spaceId).toBe("N-egans-end");
        expect(tv(after).firstMove).toBeUndefined();
      }
    },
  );

  it("a skull that ends the first turn ends it too", () => {
    const linked = joinAll(run(table(story), ...enterConnectEvents()).state, 4);
    const ready = toSetup({ ...linked, keptVolume: 1 }, 4);
    const state = toTurn(run(ready, ...setupPresses(ready), skip).state).state;
    expect(tv(state).firstMove?.line).toBe("The party's line.");
    const after = run(state, { kind: "skull-sensed", v: 1, count: 1 }).state;
    expect(after.play?.firstMove).toBeUndefined();
    expect(tv(after).firstMove).toBeUndefined();
  });

  it("is not shown by a Continue after the opening, with or without a pause", () => {
    const saved = firstTurn(2);
    expect(saved.play?.firstMove).toBeDefined();
    // Same evening: both iPads still hold their heroes, so nothing pauses.
    const same = seatOnContinue(saved, saved);
    expect(same.pause).toBeNull();
    expect(tv(same).firstMove).toBeUndefined();
    expect(ipad(same).firstMoveHint).toBeUndefined();
    // Another evening: new iPads, so the game waits for its players first.
    const other = firstTurn(2);
    const later = seatOnContinue(other, { ...other, devices: new Set(["ipad-9"]) });
    expect(later.pause).not.toBeNull();
    expect(later.play?.firstMove).toBeUndefined();
  });

  it("is still to come after a Continue inside the opening", () => {
    const opening = toOpening(story, 2).state;
    const state = toTurn(run(seatOnContinue(opening, opening), skip).state).state;
    expect(tv(state).firstMove?.line).toBe("The party's line.");
  });

  it("goes when Fix my position says the group stands somewhere else", () => {
    const state = firstTurn();
    const group = state.play?.groups[0];
    if (!group) throw new Error("no group");
    group.spaceId = "N-muted-forest";
    expect(tv(state).firstMove).toBeUndefined();
  });

  it.each([1, 4])(
    "an opening saved before this pack change seats %i at the citadels, with no line",
    (heroes) => {
      const old: Partial<ShellState> = { ...toOpening(storyWith({}), heroes).state };
      delete old.startedPlay;
      const updated = { ...old, stories: [story] } as ShellState;
      const state = toTurn(run(seatOnContinue(updated, updated), skip).state).state;
      expect(state.play?.groups).toHaveLength(heroes);
      expect(state.play?.groups.map((group) => group.spaceId)).not.toContain("N-egans-end");
      expect(tv(state).firstMove).toBeUndefined();
    },
  );

  it("a pack changed during the opening moves nobody and changes no line", () => {
    const opening = toOpening(story).state;
    const changed = storyWith({ firstMove: { line: "New.", ipad: "New." } });
    const state = toTurn(run({ ...opening, stories: [changed] }, skip).state).state;
    expect(state.play?.groups.map((group) => group.spaceId)).toEqual(["N-egans-end"]);
    expect(tv(state).firstMove?.line).toBe("The party's line.");
  });
});

describe("the three setup lists (DEC-1010, #1168, #1183)", () => {
  const story = storyWith({ start: TOGETHER }, MANIFEST);
  const texts = (state: ShellState) => tv(state).setupList?.rows.map((row) => row.text);

  it("the Board's list is on the TV and every iPad, with one Done", () => {
    const state = joinAll(table(story), 2);
    expect(texts(state)).toEqual([
      "Lay out the 4 kingdoms around the middle.",
      "Put the 16 buildings on their spaces.",
    ]);
    expect(ipad(state, "ipad-1").setupList).toEqual(tv(state).setupList);
    expect(offered(state)).toEqual(["base-board-done/board-set-up"]);
  });

  it("this game's list names the place, pieces and counts, then the purse is rolled", () => {
    const state = toSetup(joinAll(run(table(story), ...enterWithoutEvents()).state, 2), 2);
    expect(texts(state)).toEqual([
      "Stand the party together on Egan’s End (North).",
      "Put 1 quest marker on Egan’s End (North) and 1 on Muted Forest (North). Keep 1 quest marker beside the Board.",
      "Count 22 skulls beside the Board. Put 2 back in the box.",
      "Keep the foe tokens beside the Board.",
      "Leave in the box: all cards and the haggle die.",
      "The Tower and its seals can stay in the box.",
    ]);
    expect(state.setupSteps.map((step) => step.id)).toEqual(["game-list", "starting-purse"]);
    expect(ipad(state).actions.map((action) => action.label)).toContain("Done: this game is set");
    const purse = run(state, press("continue-setup-game-list", "continue")).state;
    expect(tv(purse).setupList).toBeUndefined();
  });

  it("with the Tower the skulls stand beside it, and nothing says it can stay in the box", () => {
    const linked = joinAll(run(table(story), ...enterConnectEvents()).state, 4);
    const rows = texts(toSetup(linked, 4));
    expect(rows).toContain("Count 22 skulls beside the Tower. Put 2 back in the box.");
    expect(rows?.join(" ")).not.toMatch(/stay in the box|chute/);
  });

  it("a second game tonight first clears the last one", () => {
    const again = (state: ShellState) => {
      const ready = toSetup(joinAll(state, 1), 1);
      return texts({ ...ready, games: [{ outcome: "quit" } as ShellState["games"][number]] })?.[0];
    };
    expect(again(run(table(story), ...enterWithoutEvents()).state)).toBe(
      "Clear the last game: stand fallen buildings back up.",
    );
    expect(again(run(table(story), ...enterConnectEvents()).state)).toBe(
      "Clear the last game: stand fallen buildings back up and refit the seals that came out.",
    );
  });

  it("heroes who start apart are each named with their citadel", () => {
    const apart = storyWith(
      { start: { mode: "one-per-kingdom-citadel", assignments: ASSIGNMENTS } },
      MANIFEST,
    );
    const state = toSetup(joinAll(run(table(apart), ...enterWithoutEvents()).state, 2), 2);
    expect(texts(state)?.[0]).toMatch(/^Stand Hero A on .+ \(North\) and Hero B on .+ \(East\)\.$/);
  });

  it("one marker down keeps two, and a long box row ends in a comma and 'and' (#1310)", () => {
    const words = storyWith(
      { start: TOGETHER },
      {
        ...MANIFEST,
        markers: { placed: [{ space: "N-egans-end", count: 1 }], held: 2 },
        box: ["all cards", "special tokens", "the haggle die"],
      },
    );
    const rows = texts(toSetup(joinAll(run(table(words), ...enterWithoutEvents()).state, 2), 2));
    expect(rows).toContain(
      "Put 1 quest marker on Egan’s End (North). Keep 2 quest markers beside the Board.",
    );
    expect(rows).toContain("Leave in the box: all cards, special tokens, and the haggle die.");
  });

  it("a hero picked after an iPad left is on the list before the story starts", () => {
    const apart = storyWith(
      { start: { mode: "one-per-kingdom-citadel", assignments: ASSIGNMENTS } },
      MANIFEST,
    );
    const listed = toSetup(joinAll(run(table(apart), ...enterWithoutEvents()).state, 2), 2);
    const left = run(listed, { kind: "device-drop", v: 1, deviceId: "ipad-1" }).state;
    const picking = run(left, ...setupPresses(left)).state;
    expect(picking.screen).toBe("claim-heroes");
    const purse = picking.startingPurse;
    expect(purse).not.toBeNull();
    const again = run(
      picking,
      { kind: "hero-hold", v: 1, deviceId: "ipad-0", heroId: "hero-c", action: "take" },
      press("continue-claim-heroes", "continue"),
    );
    expect(again.state.screen).toBe("setup");
    expect(texts(again.state)?.[0]).toMatch(/^Stand Hero A on .+ and Hero C on .+\.$/);
    // The purse is not rolled twice: its press starts the story.
    const last = run(again.state, press("continue-setup-game-list", "continue")).state;
    expect(last.startingPurse).toBe(purse);
    const started = run(last, press("continue-setup-starting-purse", "continue")).state;
    expect(started.screen).toBe("play");
    expect([...(started.party ?? [])].sort()).toEqual(["hero-a", "hero-c"]);
  });

  it("an older pack's own step called game-list leaves the purse where it was", () => {
    const setup = [...TEST_STORY.setup, { id: "game-list", label: "Its own step" }];
    const older = { ...TEST_STORY, setup };
    const state = toSetup(joinAll(run(table(older), ...enterWithoutEvents()).state, 1), 1);
    expect(state.setupSteps.map((step) => step.id)).toEqual([
      "seals-and-skulls",
      "place-heroes",
      "starting-purse",
      "game-list",
    ]);
  });

  it("a pack with the older steps keeps them", () => {
    const state = toSetup(joinAll(run(table(TEST_STORY), ...enterWithoutEvents()).state, 1), 1);
    expect(tv(state).setupList).toBeUndefined();
    expect(state.setupSteps.map((step) => step.id)).toEqual([
      "seals-and-skulls",
      "place-heroes",
      "starting-purse",
    ]);
  });
});

describe("the Tower's list (DEC-1010, list B)", () => {
  const atChoice = () => run(table(TEST_STORY), ...enterWithoutEvents().slice(0, 2)).state;
  const use = press("tower-connect", "confirm");
  const connect = press("tower-connect", "tower-connect");
  const calibrate = press("tower-calibrate", "tower-calibrate");
  const answer = (
    capabilityId: "tower.connect" | "tower.calibrate" | "lighting.set",
    ok = true,
    askFacing = false,
  ): ShellEvent => ({
    kind: "tower-result",
    v: 1,
    capabilityId,
    ok,
    ...(askFacing ? { askFacing: true as const } : {}),
  });
  const snapshot = (tower: ShellState["tower"]): ShellEvent => ({
    kind: "tower-snapshot",
    v: 1,
    tower,
  });
  const marks = (state: ShellState) =>
    tv(state)
      .setupList?.rows.map((row) => row.state)
      .join(" ");
  const toFacing = [
    use,
    connect,
    answer("tower.connect"),
    snapshot(TOWER_READY),
    calibrate,
    answer("tower.calibrate", true, true),
  ];
  const answered = [
    press("tower-facing-light", "tower-light-side"),
    answer("lighting.set"),
    press("tower-facing-E", "tower-facing"),
  ];

  it("Use the Tower sends nothing, and each row is ticked as the Tower answers", () => {
    let state = atChoice();
    const step = (...events: ShellEvent[]) => {
      const result = run(state, ...events);
      state = result.state;
      return result.commands.map((command) => command.capabilityId);
    };
    expect(step(use)).toEqual([]);
    expect(state.screen).toBe("tower-wake");
    expect(marks(state)).toBe("now now next next");
    expect(offered(state)).toEqual([
      "tower-connect/tower-connect",
      "play-without-tower/play-without-tower",
    ]);
    expect(step(connect)).toEqual(["tower.connect"]);
    expect(marks(state)).toBe("done now next next");
    step(answer("tower.connect"), snapshot(TOWER_READY));
    expect(marks(state)).toBe("done done now next");
    step(calibrate);
    step(answer("tower.calibrate", true, true));
    expect(marks(state)).toBe("done done done now");
    step(...answered);
    expect(marks(state)).toBe("done done done done");
    expect(state.enter?.step).toBe("ready");
    expect(offered(state)).toEqual(["tower-list-done/confirm"]);
    expect(step(press("tower-list-done", "confirm"))).toEqual([]);
    expect(state).toMatchObject({ screen: "pick-story", enter: null, towerChoice: "connect" });
    expect(state.facing).toEqual({ kingdom: "E", confirmed: true });
  });

  it("only its Done leaves the finished list", () => {
    const ready = run(atChoice(), ...toFacing, ...answered).state;
    const after = run(
      ready,
      { kind: "focus-story", v: 1, deviceId: "ipad-0", storyId: "test" },
      { kind: "volume-play", v: 1, deviceId: "ipad-0", level: 1 },
      press("continue-pick-story-test", "continue"),
      connect,
      press("play-without-tower", "play-without-tower"),
    );
    expect(after.state.enter?.step).toBe("ready");
    expect(after.state.screen).toBe("tower-wake");
    expect(after.state.chosenStoryId).toBeNull();
    expect(after.commands).toEqual([]);
  });

  it.each([
    ["connect", [use, connect, answer("tower.connect", false)]],
    [
      "calibrate",
      [use, connect, answer("tower.connect"), calibrate, answer("tower.calibrate", false)],
    ],
    [
      "the link before calibrating",
      [use, connect, answer("tower.connect"), snapshot(TOWER_DISCONNECTED)],
    ],
    ["the link at the facing", [...toFacing, snapshot(TOWER_DISCONNECTED)]],
    ["the link at the end", [...toFacing, ...answered, snapshot(TOWER_DISCONNECTED)]],
  ] as [string, ShellEvent[]][])(
    "a failed %s goes back to the list and retries nothing",
    (_name, events) => {
      const { state, commands } = run(atChoice(), ...events);
      expect(state.enter).toEqual({ step: "use", failed: true, list: true });
      expect(state.towerLinked).toBe(false);
      expect(tv(state).levels.at(-1)).toMatchObject({
        label: "Tower not found",
        shows: "The Tower did not answer. Try again, or play without it.",
      });
      expect(commands.filter((row) => row.capabilityId === "tower.connect")).toHaveLength(1);
      expect(run(state, press("play-without-tower", "play-without-tower")).state).toMatchObject({
        screen: "pick-story",
        towerChoice: "without",
      });
    },
  );

  it.each([
    ["at the question", toFacing],
    ["with a side lit", [...toFacing, ...answered.slice(0, 2)]],
    ["on the finished list", [...toFacing, ...answered]],
  ] as [string, ShellEvent[]][])(
    "a calibration lost %s goes back to that row, and sends nothing",
    (_name, events) => {
      const before = run(atChoice(), ...events).state;
      const { state, commands } = run(before, snapshot(TOWER_CONNECTED_UNCALIBRATED));
      expect(marks(state)).toBe("done done now next");
      expect(state.facing.confirmed).toBe(false);
      expect(offered(state)).toEqual(["tower-calibrate/tower-calibrate"]);
      expect(commands).toEqual([]);
      const pressed = run(state, press("tower-list-done", "confirm"));
      expect(pressed.state.screen).toBe("tower-wake");
      // The table's own press calibrates again, and the facing is asked again.
      const redone = run(
        pressed.state,
        calibrate,
        answer("tower.calibrate", true, true),
        snapshot(TOWER_READY),
        ...answered,
        press("tower-list-done", "confirm"),
      );
      expect(redone.state).toMatchObject({ screen: "pick-story", towerChoice: "connect" });
      expect(redone.state.facing).toEqual({ kingdom: "E", confirmed: true });
    },
  );

  it("a side left lit by a lost calibration is not asked for twice, and is put out", () => {
    const light = press("tower-facing-light", "tower-light-side");
    const lit = run(atChoice(), ...toFacing, light, answer("lighting.set"));
    const first = lit.commands.filter((row) => row.capabilityId === "lighting.set");
    expect(first).toHaveLength(1);
    const asked = run(
      lit.state,
      snapshot(TOWER_CONNECTED_UNCALIBRATED),
      calibrate,
      answer("tower.calibrate", true, true),
      snapshot(TOWER_READY),
    );
    expect(asked.commands.map((row) => row.capabilityId)).toEqual(["tower.calibrate"]);
    // The Tower is silent for a write that changes nothing, so this one has to differ.
    const again = run(asked.state, light).commands;
    expect(again.map((row) => row.capabilityId)).toEqual(["lighting.set"]);
    expect(again[0]?.params).not.toEqual(first[0]?.params);
    // Leaving the question instead puts the side out, on that press.
    const left = run(asked.state, press("play-without-tower", "play-without-tower"));
    expect(left.commands.map((row) => row.capabilityId)).toEqual(["lighting.all-off"]);
  });

  it("a log from when the choice connected at once replays without the list", () => {
    const { state, commands } = run(
      atChoice(),
      connect,
      answer("tower.connect"),
      snapshot(TOWER_READY),
      calibrate,
      answer("tower.calibrate", true, true),
      ...answered,
      { kind: "volume-play", v: 1, deviceId: "ipad-0", level: 1 },
      { kind: "volume-result", v: 1, deviceId: "ipad-0", level: 1, ok: true },
      { kind: "volume-answer", v: 1, deviceId: "ipad-0", answer: "keep" },
      press("continue-pick-story-test", "continue"),
    );
    expect(commands[0]?.capabilityId).toBe("tower.connect");
    expect(state).toMatchObject({ screen: "game-settings", towerChoice: "connect", keptVolume: 1 });
    const failed = run(atChoice(), connect, answer("tower.connect", false)).state;
    expect(failed.enter).toEqual({ step: "choice", failed: true });
  });

  it("a saved game's broken seals are not asked back in", () => {
    const state = run({ ...atChoice(), enterThen: "continue" }, use).state;
    expect(tv(state).setupList?.rows[0]?.text).toBe("Stand the Tower in the middle.");
  });
});

describe("Game Start sounds the Tower once (CUE-001, #1183)", () => {
  const story = storyWith({ start: TOGETHER }, MANIFEST);
  it("on the press that starts the story, at the volume the table kept", () => {
    const linked = joinAll(run(table(story), ...enterConnectEvents()).state, 1);
    const ready = toSetup({ ...linked, keptVolume: 1 }, 1);
    const presses = setupPresses(ready);
    expect(run(ready, ...presses.slice(0, -1)).commands).toEqual([]);
    const started = run(ready, ...presses);
    expect(started.commands).toMatchObject([
      { capabilityId: "sound.play-stateful", params: { soundIndex: 95, volume: 1 } },
    ]);
    const skipped = run(started.state, skip);
    expect(skipped.commands.filter((row) => row.params.soundIndex === 95)).toEqual([]);
  });

  it("never without the Tower", () => {
    expect(toOpening(story).commands).toEqual([]);
  });
});

describe("the cold open (DEC-1038, #1384)", () => {
  const WORDS: ColdOpenWords = {
    "cold-open.01~vo-01": "The storm.",
    "cold-open.02~vo-01": "You answered.",
    "cold-open.02~vo-02": "Bring it home.",
    "cold-open.03~vo-01": "Meet me.",
  };
  const story = storyWith({ start: TOGETHER, firstMove: FIRST_MOVE, opening: WORDS });
  /** The clock's end of the moment the opening is on. */
  const clock = (state: ShellState) => {
    const wait = openOpeningWait(state);
    if (!wait) throw new Error("No opening wait.");
    return run(state, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" }).state;
  };
  const toMoment = (index: number, heroes = 4, from = story) => {
    let state = toOpening(from, heroes).state;
    for (let step = 0; step < index; step += 1) state = clock(state);
    return state;
  };
  const skipPad = press(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION, "ipad-1");

  it("has as many moments as the stair, so a saved index means the same", () => {
    expect(COLD_OPEN_MOMENTS).toHaveLength(OPENING_MOMENTS.length);
    expect(openingWaitId(COLD_OPEN_MOMENTS[1])).toBe("opening-cold-open-02-vo-01");
  });

  it.each([1, 4])(
    "%i: the clock alone tells the three beats in the pack's words, then the first move",
    (heroes) => {
      let state = toOpening(story, heroes).state;
      const purse = state.startingPurse;
      expect(purse).toBeGreaterThan(0);
      for (const [index, id] of COLD_OPEN_MOMENTS.entries()) {
        expect(tv(state).narration).toEqual({ lineId: id, text: WORDS[id] });
        // The ledger comes with the party, at beat 2, and stays.
        expect(tv(state).openingLedger).toEqual(index === 0 ? undefined : { purse });
        expect(tv(state).table).toBeNull();
        expect(openOpeningWait(state)?.maxMs).toBe(OPENING_HOLD_MS[id]);
        expect(offered(state)).toContain(`${OPENING_SKIP_PROMPT}/${OPENING_SKIP_ACTION}`);
        state = clock(state);
      }
      expect(tv(state).narration).toBeNull();
      expect(tv(state).openingLedger).toBeUndefined();
      expect(state.play?.groups.map((group) => group.spaceId)).toEqual(["N-egans-end"]);
      expect(tv(toTurn(state).state).firstMove?.line).toBe(
        heroes === 1 ? "One hero's line." : "The party's line.",
      );
    },
  );

  it("shows an unknown purse as unknown, never as zero", () => {
    const state = { ...toMoment(1), startingPurse: null };
    expect(tv(state).openingLedger).toEqual({ purse: null });
  });

  it.each([0, 1, 2, 3])("Skip from any iPad ends it at moment %i, once", (index) => {
    const at = toMoment(index);
    const id = COLD_OPEN_MOMENTS[index];
    const day = run(at, skipPad).state;
    expect(day.openingIndex).toBe(OPENING_MOMENTS.length);
    expect(day.play?.dayNumber).toBe(1);
    // A second Skip and the skipped moment's late clock change nothing.
    const late = run(day, skip, {
      kind: "wait-end",
      v: 1,
      waitId: openingWaitId(id ?? ""),
      cause: "timeout",
    }).state;
    expect(late.openingIndex).toBe(OPENING_MOMENTS.length);
    expect(late.play?.groups).toEqual(day.play?.groups);
  });

  it("Continue resumes the exact beat in the words it started with", () => {
    const saved = toMoment(2);
    const changed = storyWith({
      start: TOGETHER,
      opening: { ...WORDS, "cold-open.02~vo-02": "New words." },
    });
    const resumed = seatOnContinue(saved, { ...saved, stories: [changed] });
    expect(tv(resumed).narration).toEqual({ lineId: "cold-open.02~vo-02", text: "Bring it home." });
    expect(tv(resumed).openingLedger).toEqual({ purse: saved.startingPurse });
    expect(tv(clock(resumed)).narration?.lineId).toBe("cold-open.03~vo-01");
  });

  it("a late Skip while an iPad is gone builds no table without its hero", () => {
    const dropped = run(toMoment(1), { kind: "device-drop", v: 1, deviceId: "ipad-1" }).state;
    expect(openOpeningWait(dropped)).toBeNull();
    const late = run(dropped, skip).state;
    expect(late.openingIndex).toBe(1);
    expect(late.play).toBeNull();
    const back = run(
      late,
      { kind: "device-join", v: 1, deviceId: "ipad-1" },
      { kind: "hero-hold", v: 1, deviceId: "ipad-1", heroId: "hero-b", action: "take" },
    ).state;
    expect(tv(back).narration?.lineId).toBe("cold-open.02~vo-01");
    const day = run(back, skip).state;
    expect(day.play?.groups.flatMap((group) => group.heroIds).sort()).toEqual([
      "hero-a",
      "hero-b",
      "hero-c",
      "hero-d",
    ]);
  });

  it("a story whose words are missing goes to the table on the last press, saved as day 1", () => {
    const none = storyWith({ start: TOGETHER, opening: "none" });
    const ready = toSetup(joinAll(run(table(none), ...enterWithoutEvents()).state, 4), 4);
    const before = run(ready, ...setupPresses(ready).slice(0, -1)).state;
    const last = setupPresses(ready).at(-1);
    if (!last) throw new Error("No last press.");
    const { state, effects } = stepShell(before, last);
    expect(effects).toContainEqual(expect.objectContaining({ kind: "checkpoint-write", day: 1 }));
    expect(state.openingIndex).toBe(OPENING_MOMENTS.length);
    expect(state.play?.dayNumber).toBe(1);
    expect(tv(state).narration).toBeNull();
    expect(offered(state)).not.toContain(`${OPENING_SKIP_PROMPT}/${OPENING_SKIP_ACTION}`);
  });

  /** A save from before the opening was kept: its story played the stair then. */
  const fromBefore = (state: ShellState, now: StoryPlayData["opening"], withStart = true) => {
    const old: ShellState = { ...state, stories: [storyWith({ start: TOGETHER, opening: now })] };
    if (!withStart) delete old.startedPlay;
    else if (old.startedPlay) {
      const { opening: _none, ...kept } = old.startedPlay;
      old.startedPlay = kept;
    }
    return old;
  };

  it.each([
    ["the cold open now", WORDS],
    ["no words now", "none" as const],
  ])("a save left in the stair, with %s, plays no opening and moves no hero", (_name, now) => {
    for (const withStart of [true, false]) {
      // The loops change their stack in place, so each save is its own game.
      const stair = toOpening(storyWith({ start: TOGETHER }), 4).state;
      const old = fromBefore(clock(stair), now, withStart);
      expect(tv(old).narration).toBeNull();
      expect(openOpeningWait(old)).toEqual({ id: NO_OPENING_WAIT_ID, maxMs: 1, lineId: null });
      const day = clock(old);
      expect(day.openingIndex).toBe(OPENING_MOMENTS.length);
      expect(day.play?.groups.map((group) => group.spaceId).includes("N-egans-end")).toBe(
        withStart,
      );
    }
  });

  it("a save left in the stair of a story that still has it goes on from the same moment", () => {
    const stair = clock(toOpening(storyWith({ start: TOGETHER }), 4).state);
    const old = fromBefore(stair, undefined);
    expect(tv(old).narration?.lineId).toBe("grey-stair.02");
    expect(tv(old).openingLedger).toBeUndefined();
  });
});
