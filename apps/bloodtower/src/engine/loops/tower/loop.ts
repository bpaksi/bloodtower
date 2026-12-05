import type { LoopDefinition } from "../../loop/types.ts";
import { flooredTrapHp } from "../../rules/trap/index.ts";
import type { SpellId } from "../battle/loop.ts";
import type { BattleDone } from "../battle/play.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import { towerTuningFrom } from "./deal.ts";
import { nextRoom, openTower, type TowerRecord, type TowerRoom, unusedShrine } from "./record.ts";

/*
 * The Tower (MEC-076): one group's visit. Rooms are opened one at a time; a trap costs everyone, a
 * shrine may be rested at once, and only a won stair room leads up. Retreat costs a move here too,
 * between rooms as in a battle (DEC-687). If every present hero falls in a battle, the game is lost
 * (DEC-956); a trap never fells anyone (DEC-960). The boss battle at the top is #460.
 */

export const TOWER_LOOP_ID = "tower";
export const TOWER_ACTION = "tower";

export type TowerVerb = "open" | "climb" | "rest" | "retreat" | "continue" | "fight" | "end";

/** A sprung trap room and what it took from each hero (DEC-960's real loss). */
export type SprungTrap = { room: string; lost: Record<string, number> };

export type TowerLocal = {
  groupId: string;
  movesLeft: number;
  step: { kind: "room" } | { kind: "battle"; started: boolean };
  serial: number;
  awaitingPress: boolean;
  /** `left`: the group is back on the space it entered from. `fallen`: the game is lost. */
  outcome: "left" | "fallen" | null;
  /** Spells each hero has cast on this visit (DEC-657). */
  usedSpells: Record<string, SpellId[]>;
  /** The trap just sprung, held until Continue (C5/07 EV-13). */
  sprung?: SprungTrap | undefined;
  refusal: string | null;
};

export type TowerDone = { groupId: string; outcome: "left" | "fallen"; movesLeft: number };

const REFUSED = "That press does not fit what the Tower is asking.";

/** #460 builds the battle; until then Fight says so. */
export const WARDEN_FIGHT_NOT_BUILT = "The Warden's battle is not built yet.";

export const towerEnterPrompt = (groupId: string): string => `tower--${groupId}--enter`;

export const towerPrompt = (groupId: string, serial: number, verb: TowerVerb): string =>
  `tower--${groupId}--${serial}--${verb}`;

export const towerLabel = (promptId: string): string => {
  const labels: Record<string, string> = {
    enter: "Enter the Tower",
    open: "Open the next door",
    climb: "Climb",
    rest: "Rest",
    retreat: "Retreat",
    continue: "Continue",
    fight: "Fight",
    end: "End turn",
  };
  const verb = promptId.split("--").at(-1) ?? "";
  return labels[verb] ?? verb;
};

const recordNow = (): TowerRecord => openTower(playState(), shellState().seed);

/** The Warden's room, opened. */
const atWarden = (record: TowerRecord, next: TowerRoom): boolean =>
  next.kind === "warden" && record.found.includes(next.key);

/** MEC-076 .6: Open, Rest and Retreat; at the stairs, Climb and Retreat (DEC-566). */
export const towerVerbs = (local: TowerLocal, record: TowerRecord): TowerVerb[] => {
  if (local.step.kind !== "room") return [];
  // C5/07 EV-13: the trap waits for its one Continue.
  if (local.sprung) return ["continue"];
  // DEC-687: Retreat is offered only with a move left.
  const retreat: TowerVerb[] = local.movesLeft > 0 ? ["retreat"] : [];
  // UI-067: on the stairs, Climb and Retreat only. A retreat leaves the climb waiting.
  if (record.climbPending) return ["climb", ...retreat];
  const next = nextRoom(record);
  if (!next) return retreat;
  // C5/07 EV-14: Fight, and Retreat with a move left. Until #460 starts the battle, a group with
  // no move can still end its turn.
  if (atWarden(record, next)) return ["fight", ...(retreat.length ? retreat : (["end"] as const))];
  return ["open", ...(unusedShrine(record) ? (["rest"] as const) : []), ...retreat];
};

const offersOf = (local: TowerLocal): string[] =>
  towerVerbs(local, recordNow()).map((verb) => towerPrompt(local.groupId, local.serial, verb));

const toRoom = (local: TowerLocal, change: Partial<TowerLocal> = {}): TowerLocal => ({
  ...local,
  ...change,
  step: change.step ?? { kind: "room" },
  serial: local.serial + 1,
  awaitingPress: false,
  sprung: change.sprung,
  refusal: null,
});

const finish = (local: TowerLocal, outcome: "left" | "fallen", movesLeft = local.movesLeft) => ({
  ...local,
  outcome,
  movesLeft,
  awaitingPress: false,
  refusal: null,
});

const refused = (local: TowerLocal, line = REFUSED): TowerLocal => ({
  ...local,
  awaitingPress: false,
  refusal: line,
});

const heroesOf = (play: PlayState, groupId: string): string[] => {
  const group = groupById(play, groupId);
  if (!group) throw new Error(`Unknown group ${groupId}.`);
  return group.heroIds;
};

const hpOf = (play: PlayState, heroId: string) => {
  const sheet = heroSheet(ensureClock(play), heroId);
  if (!sheet.hp) throw new Error(`The Tower needs ${heroId}'s hit points, which are unknown.`);
  return { sheet, hp: sheet.hp };
};

/** DEC-956: no way back to the board. A loss already named (a third corruption) keeps its name. */
const loseGame = (play: PlayState): void => {
  const clock = ensureClock(play);
  if (!clock.outcome?.lost) clock.outcome = { lost: true, reason: "tower" };
};

/** A flat loss to each hero (DEC-566) that never fells one, so it never loses the game (DEC-960). */
const springTowerTrap = (local: TowerLocal, room: string): TowerLocal => {
  const play = playState();
  const loss = -towerTuningFrom(play.content.tuning).trap.hit_points;
  const lost: Record<string, number> = {};
  for (const id of heroesOf(play, local.groupId)) {
    const { sheet, hp } = hpOf(play, id);
    const left = flooredTrapHp(hp.hp, loss);
    lost[id] = hp.hp - left;
    setHeroSheet(play, id, { ...sheet, hp: { hp: left, max: hp.max } });
  }
  return toRoom(local, { sprung: { room, lost } });
};

/** MEC-076 .8: each hero heals, up to their most, once per shrine. */
const rest = (local: TowerLocal): TowerLocal => {
  const play = playState();
  const record = recordNow();
  const shrine = unusedShrine(record);
  if (!shrine) return refused(local);
  const { hit_points: heal, once } = towerTuningFrom(play.content.tuning).shrine;
  for (const id of heroesOf(play, local.groupId)) {
    const { sheet, hp } = hpOf(play, id);
    setHeroSheet(play, id, { ...sheet, hp: { hp: Math.min(hp.max, hp.hp + heal), max: hp.max } });
  }
  if (once) record.rested.push(shrine.key);
  return toRoom(local);
};

/** MEC-076 .16: up the stairs to the next level's closed door. */
const climb = (local: TowerLocal): TowerLocal => {
  recordNow().climbPending = false;
  return toRoom(local);
};

const openNext = (local: TowerLocal): TowerLocal => {
  const record = recordNow();
  const next = nextRoom(record);
  if (!next) return refused(local);
  if (!record.found.includes(next.key)) record.found.push(next.key);
  if (next.kind === "warden") return toRoom(local);
  if (next.kind === "trap") {
    record.cleared.push(next.key);
    return springTowerTrap(local, next.key);
  }
  if (next.kind === "shrine") {
    record.cleared.push(next.key);
    return toRoom(local);
  }
  return toRoom(local, { step: { kind: "battle", started: false } });
};

const startRoomBattle = (local: TowerLocal): void => {
  const play = playState();
  const record = recordNow();
  const next = nextRoom(record);
  if (!next) throw new Error("The Tower has no room left to fight in.");
  const standing = record.standing[next.key];
  record.battles += 1;
  play.childInput = {
    kind: "battle",
    groupId: local.groupId,
    canRetreat: local.movesLeft > 0,
    disaster: false,
    context: { when: "tower", movesLeft: local.movesLeft, cameFrom: null },
    foe: {
      level: standing?.level ?? record.guardLevel,
      ...(standing ? { wounds: standing.wounds } : {}),
      as: record.guardLevel,
    },
    tower: { fight: `tower:${record.battles}`, usedSpells: local.usedSpells },
  };
};

/** DEC-566: only a win clears the room; a retreat leaves the Tower; a fall loses the game. */
const afterBattle = (local: TowerLocal, done: BattleDone): TowerLocal => {
  const record = recordNow();
  const room = nextRoom(record);
  if (!room) throw new Error("The Tower has no room the battle was in.");
  const next = { ...local, usedSpells: done.usedSpells ?? local.usedSpells };
  if (done.kind === "won") {
    record.cleared.push(room.key);
    if (room.kind === "stair_guard") record.climbPending = true;
    delete record.standing[room.key];
    return toRoom(next);
  }
  if (done.foe) record.standing[room.key] = { ...done.foe };
  if (done.kind === "retreated") {
    return finish(next, "left", next.movesLeft - (done.moveSpent ? 1 : 0));
  }
  loseGame(playState());
  return finish(next, "fallen");
};

export const towerLoop: LoopDefinition<TowerLocal, TowerDone> = {
  id: TOWER_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "tower") throw new Error("The Tower needs childInput from the group turn.");
    play.childInput = null;
    openTower(play, shellState().seed);
    return {
      groupId: input.groupId,
      movesLeft: input.movesLeft,
      step: { kind: "room" },
      serial: 0,
      awaitingPress: false,
      outcome: null,
      usedSpells: {},
      refusal: null,
    };
  },
  body: (local, ctx) => {
    // DEC-676: a lost game stops the visit at once.
    if (isGameLost(playState()) || local.outcome) return { local, passComplete: true };
    let current = local;
    if (current.step.kind === "battle") {
      if (!current.step.started) {
        startRoomBattle(current);
        ctx.startChild("battle");
        return {
          local: { ...current, step: { kind: "battle", started: true } },
          passComplete: false,
        };
      }
      const done = ctx.getParentResult() as BattleDone | undefined;
      if (!done?.kind) return { local: current, passComplete: false };
      if (done.kind === "game-lost") return { local: current, passComplete: true };
      current = afterBattle(current, done);
    }
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress) return { local: current, passComplete: false };
    for (const promptId of offersOf(current)) {
      ctx.offerPrompt(promptId, TOWER_ACTION);
      recordOffer(promptId, TOWER_ACTION);
    }
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => local.outcome !== null || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    outcome: local.outcome ?? "left",
    movesLeft: local.movesLeft,
  }),
};

/** One press in the Tower. A press that does not fit is refused, and the shell says so. */
export const handleTowerPress = (local: TowerLocal, promptId: string): TowerLocal => {
  if (!offersOf(local).includes(promptId)) return refused(local);
  const verb = promptId.split("--").at(-1) as TowerVerb;
  if (verb === "retreat") return finish(local, "left", local.movesLeft - 1);
  if (verb === "end") return finish(local, "left");
  if (verb === "rest") return rest(local);
  if (verb === "climb") return climb(local);
  if (verb === "continue") return toRoom(local);
  if (verb === "fight") return refused(local, WARDEN_FIGHT_NOT_BUILT);
  return openNext(local);
};

export const takeTowerRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = stack.find((row) => row.loopId === TOWER_LOOP_ID);
  const local = frame?.local as TowerLocal | undefined;
  if (!frame || !local?.refusal) return null;
  frame.local = { ...local, refusal: null };
  return local.refusal;
};

/** A restored frame offers its prompts again. */
export const restoreTowerFrame = (local: TowerLocal): TowerLocal => ({
  ...local,
  awaitingPress: false,
  refusal: null,
});
