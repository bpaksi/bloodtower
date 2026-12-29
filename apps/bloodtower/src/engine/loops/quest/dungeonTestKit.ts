/** TEST ONLY: a group at a dungeon quest, and the presses, waits and Continue a visit takes. */

import { deserializeShellState, serializeShellState } from "../../../server/core/serialize.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import type { BattleLocal } from "../battle/play.ts";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { openDayWait } from "../day/wait.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import { configurePicks, setMoves } from "../encounter/picks.ts";
import { strikeIfAsked } from "../event/fightKit.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import type { ShellEffect } from "../session/effects.ts";
import { TEST_STORY } from "../session/pack.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import { initialShellState, type ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore, stepShell } from "../session/stepShell.ts";
import { projectShellView } from "../session/view.ts";
import { configureQuests, type DungeonDef, ensureQuests } from "./store.ts";

const VILLAGE = "N-egans-end";

const STORY = {
  ...TEST_STORY,
  heroes: TEST_STORY.heroes.map((hero) => ({
    ...hero,
    card: { role: "fighter", ability: "Lightning", fight: 2, hitPoints: 10 },
  })),
};

export type Table = { state: ShellState; effects: ShellEffect[] };

export type Setup = {
  heroes?: string[];
  tower?: boolean;
  set?: (play: PlayState) => void;
};

export const setHp = (play: PlayState, hp: number): void => {
  const sheet = heroSheet(ensureClock(play), "hero-a");
  setHeroSheet(play, "hero-a", { ...sheet, hp: { hp, max: 10 } });
};

export const giveAdvantage = (play: PlayState): void => {
  const sheet = heroSheet(ensureClock(play), "hero-a");
  setHeroSheet(play, "hero-a", { ...sheet, advantages: [{ id: "stealth", value: 1 }] });
};

/** A group inside the building at the quest, the Quest pick open. */
export const atQuest = (def: DungeonDef, setup: Setup = {}): Table => {
  const heroes = setup.heroes ?? ["hero-a"];
  const play = initPlayState("dungeon~test-event:none", PROVING_GROUNDS_PLAY);
  play.content = { ...play.content, tuning: { ...tuningRoot(), fight_enabled: true } };
  play.dayNumber = 1;
  const group = play.groups[0];
  if (!group) throw new Error("no group");
  Object.assign(group, { spaceId: VILLAGE, heroIds: heroes, insideBuilding: true });
  configurePicks(play, { chapter: 2 });
  setMoves(play, group.id, 3);
  for (const id of heroes) {
    setHeroSheet(play, id, {
      ...heroSheet(ensureClock(play), id),
      hp: { hp: 8, max: 10 },
      corruptions: 0,
      gold: 20,
    });
  }
  configureQuests(play, { dungeonDefs: [def], bySpace: { [VILLAGE]: def.id } });
  setup.set?.(play);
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
    towerLinked: setup.tower === true,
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
  return { state, effects: [] };
};

export const playOf = (table: Table): PlayState => {
  if (!table.state.play) throw new Error("no play");
  return table.state.play;
};
export const questsOf = (table: Table) => ensureQuests(playOf(table));
export const sheetOf = (table: Table, id = "hero-a") => heroSheet(ensureClock(playOf(table)), id);
export const localOf = <T>(table: Table, loopId: string): T | undefined =>
  table.state.loops.stack.find((row) => row.loopId === loopId)?.local as T | undefined;
export const viewOf = (table: Table) => projectShellView(table.state).table;

const open = (table: Table) => table.state.offered.filter((o) => o.open);
export const offered = (table: Table, suffix: string) =>
  open(table).find((o) => o.promptId.endsWith(suffix));

const step = (table: Table, event: Parameters<typeof stepShell>[1]): Table => {
  const result = stepShell(table.state, event);
  return { state: result.state, effects: result.effects as ShellEffect[] };
};

export const send = (table: Table, promptId: string, actionId: string): Table =>
  step(table, { kind: "press", v: 1, deviceId: "pad-1", promptId, actionId });

export const press = (table: Table, suffix: string): Table => {
  const offer = offered(table, suffix);
  if (!offer) throw new Error(`No ${suffix} in ${open(table).map((o) => o.promptId)}`);
  return send(table, offer.promptId, offer.actionId);
};

export const endWait = (table: Table): Table => {
  const wait = openDayWait(table.state.loops.stack);
  if (!wait) throw new Error("No wait is open.");
  return step(table, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
};

export const drumResult = (
  table: Table,
  drumIndex: 0 | 1 | 2,
  position: 0 | 1 | 2 | 3,
  ok: boolean,
): Table => step(table, { kind: "piece-check-drum-result", v: 1, drumIndex, position, ok });

export const enter = (table: Table): Table => press(table, "--pick--quest");

/** Continue: saved and restored mid-visit. */
export const reload = (table: Table): Table => {
  const state = deserializeShellState(serializeShellState(table.state));
  refreshOffersAfterRestore(state);
  return { state, effects: [] };
};

/** A second visit: the same quests in a fresh turn. */
export const again = (table: Table, def: DungeonDef, setup: Setup = {}): Table =>
  atQuest(def, {
    ...setup,
    set: (play) => {
      setup.set?.(play);
      Object.assign(ensureQuests(play), structuredClone(questsOf(table)));
    },
  });

/** Every Tower command a step sent. */
export const commandsOf = (table: Table) =>
  table.effects.flatMap((effect) =>
    effect.kind === "tower-command"
      ? [{ capabilityId: effect.capabilityId, params: effect.params }]
      : [],
  );

export const battleOf = (table: Table) => localOf<BattleLocal>(table, "battle");

/** The next battle's count and rounds, as a test seed would set them. */
export const nextBattle = (table: Table, wounds?: number, rolls: boolean[] = []): Table => {
  playOf(table).testBattle = { ...(wounds === undefined ? {} : { wounds }), rolls };
  return table;
};

const strike = (table: Table): Table => ({
  state: strikeIfAsked(table.state),
  effects: table.effects,
});

/** Plays the battle out: waits end, Fight is pressed, every standing hero attacks. */
export const fight = (start: Table): Table => {
  let table = start;
  for (let turn = 0; turn < 200 && battleOf(table); turn += 1) {
    if (battleOf(table)!.beats.length > 0) {
      table = endWait(table);
      continue;
    }
    if (offered(table, "--fight")) {
      table = press(table, "--fight");
      continue;
    }
    const attack = table.state.offered.find((o) => o.open && o.promptId.endsWith("--attack"));
    if (!attack) throw new Error(`The battle offers ${table.state.offered.map((o) => o.promptId)}`);
    const device = table.state.holdings[attack.promptId.split("--")[1] ?? ""] ?? "";
    table = strike(
      step(table, {
        kind: "press",
        v: 1,
        deviceId: device,
        promptId: attack.promptId,
        actionId: attack.actionId,
      }),
    );
  }
  return table;
};

/** Retreats at the first choice and waits the close out. */
export const retreat = (start: Table): Table => {
  let table = start;
  while (battleOf(table) && !offered(table, "--retreat")) table = endWait(table);
  table = press(table, "--retreat");
  while (battleOf(table)) table = endWait(table);
  return table;
};
