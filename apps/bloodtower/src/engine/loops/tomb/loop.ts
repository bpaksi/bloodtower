import { AUTO_ADVANCE_MS } from "../../../protocols/v2/views.ts";
import type { LoopDefinition } from "../../loop/types.ts";
import { springTrap, type TrapKind, type TrapStance } from "../../rules/trap/index.ts";
import type { SpellId } from "../battle/loop.ts";
import type { BattleDone } from "../battle/play.ts";
import { playPorts } from "../battle/ports.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import { ensureQuests, holdsBoon } from "../quest/store.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import { DIRECTIONS, type Direction, type Door, lastFork, type TombHint } from "./layout.ts";
import { openTomb, type TombRecord, tombDefOf, tombTuningFrom } from "./record.ts";
import { giveBackExtras, settleSkullReward, skullRewardNow, skullRewardOf } from "./skull.ts";

/*
 * The Tomb (MEC-026): a group's visit to a Tomb quest. Every visit starts at the entrance of the
 * tomb as it was built (DEC-602). The group listens down corridors and takes one, bold or on guard,
 * or leaves; a room is nothing, a trap or a battle, and the guardian's fall gives the quest's story
 * item to the hero the group picks (DEC-653, DEC-674). The quest itself is paid by the encounter
 * that started the visit (DEC-494).
 */

export const TOMB_LOOP_ID = "tomb";
export const TOMB_ACTION = "tomb";

export type TombWait = { id: string; maxMs: number; lineId: string | null };

export type TrapApplied = {
  victimId: string | null;
  loss: number;
  heroes: { id: string; hp: number; fell: boolean }[];
  allFell: boolean;
};

export type TombStep =
  /** The group chooses: listen, a corridor bold or on guard, or Leave. */
  | { kind: "room" }
  /** The guardian's sealed door is shown; the stance is chosen now (DEC-620, QD-04). */
  | { kind: "threshold"; direction: Direction }
  /** `applied` is null while the Pit waits for its pick; then the result beat runs `wait`. */
  | {
      kind: "trap";
      trap: TrapKind;
      stance: TrapStance;
      applied: TrapApplied | null;
      wait: TombWait | null;
      waitDone: boolean;
    }
  | { kind: "battle"; stance: TrapStance; started: boolean }
  /** The guardian fell: the group picks who holds its item. */
  | { kind: "signet"; item: string }
  /** The Tomb takes a skull off a building: the table says if one stands there (DEC-1040). */
  | { kind: "skull"; holder: string | null; aside: number };

export type TombOutcome = "done" | "left" | "failed";

export type TombLocal = {
  groupId: string;
  questId: string;
  movesLeft: number;
  /** The room the group stands in, or the Exit. */
  at: Door;
  step: TombStep;
  /** Doors listened down on this visit: entered on guard only (DEC-587). */
  listened: Door[];
  /** The last listen made from where the group stands: the board says so and plays its sound. */
  heard: { direction: Direction; hint: TombHint; serial: number } | null;
  /** What was last heard down each way out of this room; emptied when the group leaves it. */
  clues: Partial<Record<Direction, TombHint>>;
  /** Spells each hero has cast on this visit (DEC-652). */
  usedSpells: Record<string, SpellId[]>;
  serial: number;
  awaitingPress: boolean;
  outcome: TombOutcome | null;
  holder: string | null;
  /** The win put a skull back in the reserve: the reward's words ask the table to take it off. */
  skull?: boolean;
  /** Skulls too many, held over a Continue until the Tomb goes on (`carryExtras`). */
  carried?: number;
  refusal: string | null;
};

export type TombDone = {
  groupId: string;
  questId: string;
  outcome: TombOutcome;
  /** Who took the guardian's item. */
  holder: string | null;
  /** A skull went back in the reserve, and the table is told to take it off its building. */
  skull: boolean;
};

const REFUSED = "That press does not fit what the Tomb is asking.";

export const tombPrompt = (
  groupId: string,
  serial: number,
  verb: "listen" | "bold" | "guard" | "back" | "leave" | "victim" | "signet" | "skull",
  arg?: string,
): string => `tomb--${groupId}--${serial}--${verb}${arg === undefined ? "" : `--${arg}`}`;

export const isTombPrompt = (promptId: string): boolean => promptId.startsWith("tomb--");

const recordOf = (local: TombLocal): TombRecord =>
  openTomb(playState(), shellState().seed, local.questId);

export const heroesOf = (play: PlayState, groupId: string): string[] => {
  const group = groupById(play, groupId);
  if (!group) throw new Error(`Unknown group ${groupId}.`);
  return group.heroIds;
};

/** The doors out of where the group stands; none at the Exit. */
export const doorsAt = (record: TombRecord, at: Door): Partial<Record<Direction, Door>> =>
  at === "exit" ? {} : (record.layout.rooms[at]?.doors ?? {});

/** The fork room to return to from a non-guardian dead end, or null elsewhere (#1434). */
export const backtrackTarget = (record: TombRecord, at: Door): number | null =>
  typeof at === "number" ? lastFork(record.layout, at, record) : null;

type Offer = { promptId: string };

/** A listened corridor keeps Bold for a group whose hero holds the Lantern (DEC-1040, over DEC-587). */
export const listenKeepsBold = (play: PlayState, heroIds: readonly string[]): boolean =>
  holdsBoon(play, heroIds, "listen-keeps-bold");

/** Every press the step takes, from the tomb as it stands and the heroes in it. */
export const tombOffersOf = (
  local: TombLocal,
  record: TombRecord,
  heroIds: readonly string[],
  keepsBold: boolean,
): Offer[] => {
  const { groupId, serial, step } = local;
  const offer = (verb: Parameters<typeof tombPrompt>[2], arg?: string): Offer => ({
    promptId: tombPrompt(groupId, serial, verb, arg),
  });
  if (step.kind === "room" || step.kind === "threshold") {
    const doors = doorsAt(record, local.at);
    const open = DIRECTIONS.filter(
      (d) => doors[d] !== undefined && (step.kind === "room" || step.direction === d),
    );
    const back = step.kind === "room" && backtrackTarget(record, local.at) !== null;
    return [
      ...open.flatMap((d) => {
        const listened = local.listened.includes(doors[d] as Door);
        return [
          // Listening is free and unlimited (DEC-587).
          ...(step.kind === "room" ? [offer("listen", d)] : []),
          ...(listened && !keepsBold ? [] : [offer("bold", d)]),
          offer("guard", d),
        ];
      }),
      ...(back ? [offer("back")] : []),
      offer("leave"),
    ];
  }
  if (step.kind === "trap" && !step.applied) return heroIds.map((id) => offer("victim", id));
  if (step.kind === "signet") return heroIds.map((id) => offer("signet", id));
  if (step.kind === "skull") return [offer("skull", "yes"), offer("skull", "no")];
  return [];
};

export const tombOffers = (local: TombLocal): Offer[] => {
  const play = playState();
  const heroIds = heroesOf(play, local.groupId);
  return tombOffersOf(local, recordOf(local), heroIds, listenKeepsBold(play, heroIds));
};

const toStep = (local: TombLocal, step: TombStep, change: Partial<TombLocal> = {}): TombLocal => ({
  ...local,
  ...change,
  step,
  serial: local.serial + 1,
  awaitingPress: false,
  refusal: null,
});

const finish = (
  local: TombLocal,
  outcome: TombOutcome,
  holder: string | null = null,
): TombLocal => ({
  ...local,
  outcome,
  holder,
  awaitingPress: false,
  refusal: null,
});

/**
 * The guardian's item is held: the Tomb's skull comes off its building, the table is asked if one
 * stands there, or there is none and the quest is done. An open question goes through here again, so
 * a skull that went in, or a count taken since, changes it.
 */
const rewardSkull = (local: TombLocal, holder: string | null): TombLocal => {
  const play = playState();
  const spaceId = skullRewardOf(play, local.questId);
  if (!spaceId) return finish(local, "done", holder);
  const reward = skullRewardNow(play, spaceId, shellState().towerLinked);
  if (reward.kind === "ask") {
    const { step } = local;
    if (step.kind === "skull" && step.aside === reward.aside) return local;
    return toStep(local, { kind: "skull", holder, aside: reward.aside });
  }
  return endSkull(local, holder, spaceId, reward.aside, reward.kind === "take");
};

const endSkull = (
  local: TombLocal,
  holder: string | null,
  spaceId: string,
  aside: number,
  taken: boolean,
): TombLocal => {
  settleSkullReward(playState(), spaceId, aside, taken);
  return { ...finish(local, "done", holder), skull: taken };
};

const refused = (local: TombLocal, text: string = REFUSED): TombLocal => ({
  ...local,
  awaitingPress: false,
  refusal: text,
});

const mark = (rooms: number[], id: number): void => {
  if (!rooms.includes(id)) rooms.push(id);
};

/** DEC-906, DEC-939, DEC-940: the trap is paid once, whoever it takes; the room is then spent. */
const spring = (
  local: TombLocal,
  step: Extract<TombStep, { kind: "trap" }>,
  victimId: string | null,
): TombLocal => {
  const play = playState();
  const room = local.at as number;
  const seed = `${shellState().seed}:tomb:${local.questId}:${room}`;
  const result = springTrap(
    step.trap,
    step.stance,
    heroesOf(play, local.groupId).map((id) => {
      const sheet = heroSheet(ensureClock(play), id);
      if (!sheet.hp) throw new Error(`The trap needs ${id}'s hit points, which are unknown.`);
      return { id, hp: sheet.hp.hp, corruptions: sheet.corruptions };
    }),
    victimId,
    playPorts(play, seed),
  );
  for (const hero of result.heroes) {
    const sheet = heroSheet(ensureClock(play), hero.id);
    if (!sheet.hp) continue;
    setHeroSheet(play, hero.id, { ...sheet, hp: { hp: hero.hp, max: sheet.hp.max } });
  }
  mark(recordOf(local).cleared, room);
  const serial = local.serial + 1;
  return toStep(local, {
    ...step,
    applied: {
      victimId,
      loss: result.loss,
      heroes: result.heroes.map((h) => ({ id: h.id, hp: h.hp, fell: h.fell })),
      allFell: result.allFell,
    },
    wait: {
      id: `tomb-${local.groupId}-${serial}`,
      maxMs: AUTO_ADVANCE_MS,
      // No trap narration is packed: only a test seed gives a line (as for a battle's beats).
      lineId: ensureClock(play).battleLine ?? null,
    },
    waitDone: false,
  });
};

/** DEC-1048: a discovery's flag is set once, in the step that first clears its room. */
const reveal = (record: TombRecord, roomId: number): void => {
  const flag = record.discoveries?.[String(roomId)]?.flag;
  if (!flag) return;
  const store = ensureQuests(playState());
  if (!store.flags.includes(flag)) store.flags.push(flag);
  store.log.push(`flag:${flag}`);
};

/** Through a door: the Exit, the guardian's threshold, or the room behind it. */
const enter = (local: TombLocal, direction: Direction, stance: TrapStance): TombLocal => {
  const record = recordOf(local);
  const door = doorsAt(record, local.at)[direction];
  if (door === undefined) return refused(local, "There is a wall that way.");
  const play = playState();
  if (
    stance === "bold" &&
    local.listened.includes(door) &&
    !listenKeepsBold(play, heroesOf(play, local.groupId))
  ) {
    return refused(local, "A corridor you listened down is entered on guard.");
  }
  if (door === "exit") {
    record.exitFound = true;
    return toStep(local, { kind: "room" }, { at: door, heard: null, clues: {} });
  }
  const room = record.layout.rooms[door];
  if (!room) throw new Error(`The tomb ${local.questId} has no room ${door}.`);
  const spent = record.cleared.includes(door);
  if (room.kind === "guardian" && !spent && local.step.kind === "room") {
    return toStep(local, { kind: "threshold", direction }, { heard: null });
  }
  mark(record.found, door);
  const moved = { at: door, heard: null, clues: {} };
  if (spent || room.kind === "nothing") {
    if (!spent) reveal(record, door);
    mark(record.cleared, door);
    return toStep(local, { kind: "room" }, moved);
  }
  if (room.kind === "trap") {
    const trap = room.trap;
    if (!trap) throw new Error(`Room ${door} of ${local.questId} is a trap with no trap.`);
    const step = {
      kind: "trap" as const,
      trap,
      stance,
      applied: null,
      wait: null,
      waitDone: false,
    };
    const sprung = toStep(local, step, moved);
    // The Pit waits for the group's pick; Falling Rocks hit everyone as the room is entered.
    return trap === "pit" ? sprung : spring(sprung, step, null);
  }
  return toStep(local, { kind: "battle", stance, started: false }, moved);
};

const startRoomBattle = (local: TombLocal, stance: TrapStance): void => {
  const play = playState();
  const record = recordOf(local);
  const room = record.layout.rooms[local.at as number];
  if (!room) throw new Error(`The tomb ${local.questId} has no room ${String(local.at)}.`);
  const guardian = room.kind === "guardian";
  const standing = record.standing[room.id];
  const up = guardian ? tombTuningFrom(play.content.tuning).guardian.level_up : 0;
  record.battles = (record.battles ?? 0) + 1;
  play.childInput = {
    kind: "battle",
    groupId: local.groupId,
    // Retreat is always offered in a Tomb (DEC-497).
    canRetreat: true,
    disaster: false,
    context: { when: "tomb", movesLeft: local.movesLeft, cameFrom: null },
    foe: {
      level: standing?.level ?? record.level + up,
      ...(standing ? { wounds: standing.wounds } : {}),
      as: record.level,
    },
    tomb: {
      stance,
      fight: `${local.questId}:${record.battles}`,
      ...(guardian ? { guardianOf: local.questId } : {}),
      usedSpells: local.usedSpells,
    },
  };
};

/** DEC-497, DEC-907: only a win clears the room; a retreat leaves the Tomb and a fall fails it. */
const afterBattle = (local: TombLocal, finished: BattleDone): TombLocal => {
  const play = playState();
  const record = recordOf(local);
  const room = record.layout.rooms[local.at as number];
  if (!room) throw new Error(`The tomb ${local.questId} has no room ${String(local.at)}.`);
  const next = { ...local, usedSpells: finished.usedSpells ?? local.usedSpells };
  if (finished.kind === "won") {
    mark(record.cleared, room.id);
    delete record.standing[room.id];
    if (room.kind !== "guardian") return toStep(next, { kind: "room" });
    const item = tombDefOf(play, local.questId)?.item;
    return item ? toStep(next, { kind: "signet", item }) : rewardSkull(next, null);
  }
  if (finished.foe) record.standing[room.id] = { ...finished.foe };
  return finish(next, finished.kind === "retreated" ? "left" : "failed");
};

const afterTrap = (local: TombLocal, applied: TrapApplied): TombLocal =>
  applied.allFell ? finish(local, "failed") : toStep(local, { kind: "room" });

export const tombLoop: LoopDefinition<TombLocal, TombDone> = {
  id: TOMB_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "tomb") throw new Error("The Tomb needs childInput from the encounter.");
    play.childInput = null;
    openTomb(play, shellState().seed, input.questId);
    return {
      groupId: input.groupId,
      questId: input.questId,
      movesLeft: input.movesLeft,
      at: 0,
      step: { kind: "room" },
      listened: [],
      heard: null,
      clues: {},
      usedSpells: {},
      serial: 0,
      awaitingPress: false,
      outcome: null,
      holder: null,
      refusal: null,
    };
  },
  body: (local, ctx) => {
    // DEC-676: a third corruption stops the visit at once.
    if (isGameLost(playState()) || local.outcome) return { local, passComplete: true };
    let current = local;
    if (current.carried) {
      giveBackExtras(playState(), current.carried);
      current = { ...current, carried: 0 };
    }
    const step = current.step;
    if (step.kind === "battle") {
      if (!step.started) {
        startRoomBattle(current, step.stance);
        ctx.startChild("battle");
        return { local: { ...current, step: { ...step, started: true } }, passComplete: false };
      }
      const finished = ctx.getParentResult() as BattleDone | undefined;
      if (!finished?.kind) return { local: current, passComplete: false };
      if (finished.kind === "game-lost") return { local: current, passComplete: true };
      current = afterBattle(current, finished);
    } else if (step.kind === "trap" && step.applied) {
      if (!step.waitDone) return { local: current, passComplete: false };
      current = afterTrap(current, step.applied);
    } else if (step.kind === "skull") {
      current = rewardSkull(current, step.holder);
    }
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress) return { local: current, passComplete: false };
    for (const { promptId } of tombOffers(current)) {
      ctx.offerPrompt(promptId, TOMB_ACTION);
      recordOffer(promptId, TOMB_ACTION);
    }
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => local.outcome !== null || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    questId: local.questId,
    outcome: local.outcome ?? "left",
    holder: local.holder,
    skull: local.skull === true,
  }),
};

/**
 * One press on the Tomb's own buttons. A press that does not fit the step it names is refused, not
 * ignored: `refusal` carries the words, and the shell logs them and tells the iPad.
 */
export const handleTombPress = (local: TombLocal, promptId: string): TombLocal => {
  const offered = tombOffers(local).some((row) => row.promptId === promptId);
  if (!offered) return refused(local);
  const [, , , verb, arg] = promptId.split("--");
  const step = local.step;
  if (verb === "leave") return finish(local, "left");
  if (verb === "back") {
    const fork = backtrackTarget(recordOf(local), local.at);
    if (fork === null) return refused(local);
    return toStep(local, { kind: "room" }, { at: fork, heard: null, clues: {} });
  }
  if (verb === "listen") {
    const direction = arg as Direction;
    const record = recordOf(local);
    const door = doorsAt(record, local.at)[direction] as Door;
    const room = door === "exit" ? null : record.layout.rooms[door];
    // A spent room sounds like nothing; the Exit holds nothing.
    const hint = !room || record.cleared.includes(room.id) ? "nothing" : room.hint;
    return toStep(
      local,
      { kind: "room" },
      {
        listened: local.listened.includes(door) ? local.listened : [...local.listened, door],
        heard: { direction, hint, serial: local.serial + 1 },
        clues: { ...local.clues, [direction]: hint },
      },
    );
  }
  if (verb === "bold" || verb === "guard") {
    return enter(local, arg as Direction, verb === "bold" ? "bold" : "on-guard");
  }
  if (verb === "victim" && step.kind === "trap") return spring(local, step, arg ?? null);
  if (verb === "signet" && step.kind === "signet" && arg) {
    const store = ensureQuests(playState());
    store.items[arg] = [...(store.items[arg] ?? []), step.item];
    store.log.push(`item:${step.item}:${arg}`);
    return rewardSkull(local, arg);
  }
  if (verb === "skull" && step.kind === "skull") {
    const spaceId = skullRewardOf(playState(), local.questId);
    if (!spaceId) return finish(local, "done", step.holder);
    // Every skull that goes in asks anew, with a new serial, so this answers the words now shown.
    return endSkull(local, step.holder, spaceId, step.aside, arg === "yes");
  }
  return refused(local);
};

type Stack = readonly { loopId: string; local: unknown }[];

const tombFrame = (stack: Stack) =>
  stack.find((row) => row.loopId === TOMB_LOOP_ID) as
    | { loopId: string; local: TombLocal }
    | undefined;

/** The wait of a trap's result beat still open, or null. The host runs it. */
export const openTombWait = (stack: Stack): TombWait | null => {
  const step = tombFrame(stack)?.local.step;
  return step?.kind === "trap" && step.applied && !step.waitDone ? step.wait : null;
};

/** Ends the open beat when `waitId` names it. False means nothing was open for it. */
export const endTombWait = (stack: Stack, waitId: string): boolean => {
  const frame = tombFrame(stack);
  const step = frame?.local.step;
  if (!frame || step?.kind !== "trap" || step.waitDone || step.wait?.id !== waitId) return false;
  frame.local = { ...frame.local, step: { ...step, waitDone: true } };
  return true;
};

export const takeTombRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = tombFrame(stack);
  if (!frame?.local.refusal) return null;
  const text = frame.local.refusal;
  frame.local = { ...frame.local, refusal: null };
  return text;
};

/** A restored frame offers its prompts again. */
export const restoreTombFrame = (local: TombLocal): TombLocal => ({
  ...local,
  // A save from before per-door captions holds only the last listen.
  clues: local.clues ?? (local.heard ? { [local.heard.direction]: local.heard.hint } : {}),
  awaitingPress: false,
  refusal: null,
});
