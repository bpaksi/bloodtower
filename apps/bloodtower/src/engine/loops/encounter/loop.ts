import type { DungeonType } from "@dark-tower/pack-core";
import type { LoopDefinition } from "../../loop/types.ts";
import type { BattleDone } from "../battle/play.ts";
import type { CaveDone } from "../cave/loop.ts";
import { groupById, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost } from "../day/clock.ts";
import type { CampDone } from "../encampment/loop.ts";
import type { FortressDone } from "../fortress/loop.ts";
import { questResultLine } from "../game/boardLines.ts";
import {
  applyDungeonEffects,
  beginQuest,
  chooseOption,
  completeQuest,
  dungeonAt,
  endQuestBattle,
  leaveQuest,
  openQuestAt,
  pickHero,
  type QuestRefusal,
  type QuestResult,
  type QuestView,
} from "../quest/quest.ts";
import { ensureQuests } from "../quest/store.ts";
import type { RuinsDone } from "../ruins/loop.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import type { ShrineDone } from "../shrine/loop.ts";
import type { TombDone } from "../tomb/loop.ts";
import {
  type BuildingLocal,
  type BuildingResult,
  type BuildingStep,
  buildingModel,
  isBuildPrompt,
  movesOf,
  parseBuildPrompt,
  type QuestResultInfo,
  resultWait,
  stepOf,
} from "./menu.ts";
import {
  applyPick,
  commitLive,
  cureTargets,
  endFreePick,
  endTurnAfterQuest,
  ensurePicks,
  freePickPending,
  giveBackTile,
  healTargets,
  loadLive,
  type PickKind,
  type PickRefusal,
  pickPrice,
  presentGold,
  purseKnown,
  questPickGate,
  spendQuestMove,
} from "./picks.ts";

/**
 * The encounter: a group inside a building (DEC-220). It offers the building's menu, applies each
 * pick (UI-043, MEC-036) and ends on Leave, or when the last move is spent. The step the group is
 * on lives in `step`, so a Continue brings back the same menu and the same prices (EV-18, EV-20).
 */
export type EncounterLocal = BuildingLocal & {
  groupId: string;
  /** Set by the Leave press (and a spent last move); the body then ends the loop. */
  left?: boolean;
  /** The step's prompts are offered; cleared by a press and by a restore, so they are offered again. */
  awaitingPress?: boolean;
  /** Old saves: the Leave offer's own flag. Read as nothing; restore clears it. */
  awaitingLeave?: boolean;
  /** Words for the last press the loop could not take, for the shell to log and toast; then cleared. */
  refusal?: string | null;
};

export type EncounterResult = { left: true; movesLeft?: number };

export const encounterLoop: LoopDefinition<EncounterLocal, EncounterResult> = {
  id: "encounter",
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (!input || input.kind !== "encounter") {
      throw new Error("Encounter needs childInput from the group turn.");
    }
    play.childInput = null;
    const group = groupById(play, input.groupId);
    if (!group) throw new Error(`Unknown group ${input.groupId}.`);
    group.insideBuilding = true;
    return {
      groupId: input.groupId,
      movesLeft: input.movesLeft ?? 0,
      serial: 0,
      step: { kind: "menu" },
      awaitingPress: false,
      left: false,
    };
  },
  body: (local, ctx) => {
    // DEC-676: a third corruption stops the encounter at once.
    if (isGameLost(playState())) return { local, passComplete: true };
    if (local.left) return { local, passComplete: true };

    let current = local;
    const step = stepOf(current);
    if (step.kind === "quest-battle") {
      if (!step.started) {
        startQuestBattle(current.groupId, step.questId, movesOf(current));
        ctx.startChild("battle");
        return { local: { ...current, step: { ...step, started: true } }, passComplete: false };
      }
      const finished = ctx.getParentResult() as BattleDone | undefined;
      if (!finished?.kind) return { local: current, passComplete: false };
      current = afterQuestBattle(current, step.questId, finished);
      if (current.left || isGameLost(playState())) return { local: current, passComplete: true };
    } else if (
      step.kind === "tomb" ||
      step.kind === "encampment" ||
      step.kind === "ruins" ||
      step.kind === "shrine" ||
      step.kind === "cave" ||
      step.kind === "fortress"
    ) {
      if (!step.started) {
        playState().childInput = {
          kind: step.kind,
          groupId: current.groupId,
          questId: step.questId,
          movesLeft: movesOf(current),
        };
        ctx.startChild(step.kind);
        return { local: { ...current, step: { ...step, started: true } }, passComplete: false };
      }
      const finished = ctx.getParentResult() as DungeonDone | undefined;
      if (!finished?.outcome) return { local: current, passComplete: false };
      current = afterDungeon(current, finished);
      if (current.left) return { local: current, passComplete: true };
    } else if (step.kind === "result" && step.result.auto) {
      // A result with no Next waits for the host's `wait-end`, then moves on (EV-15, EV-16).
      if (!step.result.waitDone) return { local: current, passComplete: false };
      current = afterResult(current);
      if (current.left) return { local: current, passComplete: true };
    }

    if (current.awaitingPress) return { local: current, passComplete: false };
    offerStep(current, ctx);
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => Boolean(local.left) || isGameLost(playState()),
  resultUp: (local) => ({ left: true, movesLeft: local.movesLeft }),
};

const offerStep = (
  local: EncounterLocal,
  ctx: { offerPrompt: (promptId: string, actionId: string) => void },
): void => {
  const play = playState();
  const model = buildingModel(play, local, (id) => id);
  const shell = shellState();
  for (const option of model.options) {
    if (option.enabled) {
      ctx.offerPrompt(option.promptId, option.actionId);
      recordOffer(option.promptId, option.actionId);
    } else {
      // Offered but closed: shown, not hidden (EV-03). The view says why.
      shell.offered.push({ promptId: option.promptId, actionId: option.actionId, open: false });
    }
  }
};

export const handleEncounterLeave = (groupId: string): void => {
  const play = playState();
  const group = groupById(play, groupId);
  if (!group) return;
  group.insideBuilding = false;
  // DEC-913, DEC-945: leaving ends the pending free pick unspent.
  endFreePick(play, groupId);
};

const REFUSALS: Record<PickRefusal, string> = {
  "unknown-group": "This group is not at a building.",
  "not-inside": "This group is not inside the building.",
  fallen: "This building has fallen, so nothing can be done here.",
  "not-offered": "That pick is not offered at this building.",
  "no-moves": "There are not enough moves left for that.",
  "no-gold": "There is not enough gold for that.",
  "sold-out": "Sold out.",
  "no-target": "No hero can take that pick now.",
  feverish: "A Feverish hero stops the Cleanse at three skulls.",
  cleansed: "Cleanse is not possible now.",
  "give-back-first": "A virtue must be given back first.",
};

const refused = (local: EncounterLocal, text: string): EncounterLocal => ({
  ...local,
  awaitingPress: false,
  refusal: text,
});

const nextSerial = (local: EncounterLocal): number => (local.serial ?? 0) + 1;

/** Moves to a step with a fresh serial, so its prompts are offered anew. */
const toStep = (local: EncounterLocal, step: BuildingStep): EncounterLocal => ({
  ...local,
  step,
  serial: nextSerial(local),
  awaitingPress: false,
  refusal: null,
});

const toResult = (
  local: EncounterLocal,
  fields: Omit<BuildingResult, "wait" | "waitDone" | "auto"> & { auto: boolean },
): EncounterLocal => {
  const serial = nextSerial(local);
  const play = playState();
  // A quest's rewards step speaks its packed result line and waits for its end (C3/14 EV-14, #463).
  const quest = fields.quest;
  const questLine =
    quest?.phase === "rewards"
      ? questResultLine(
          play.content.narration,
          quest.questId,
          // The recorded line is the guardian's; the skull's own line is not voiced.
          quest.optionId === GUARDIAN_SKULL ? GUARDIAN : quest.optionId,
          quest.tollShort,
        )
      : null;
  const result: BuildingResult = {
    ...fields,
    wait: fields.auto
      ? resultWait(local.groupId, serial, ensureClock(play).buildingLine ?? questLine)
      : null,
    waitDone: false,
  };
  return {
    ...local,
    step: { kind: "result", result },
    serial,
    awaitingPress: false,
    refusal: null,
  };
};

/** After a result (or a give-back): the give-back if one is due, the move map if no moves are left, else the menu. */
const afterResult = (local: EncounterLocal): EncounterLocal => {
  const play = playState();
  // A finished quest shows its rewards, then its end hook, then the menu with every pick greyed
  // and Leave open (C3/14, EV-09). The turn already ended when the quest finished (DEC-821).
  const closing = stepOf(local);
  if (closing.kind === "result" && closing.result.quest) {
    if (closing.result.quest.phase === "rewards" && !closing.result.quest.left) {
      return toResult(local, {
        pick: "quest",
        auto: true,
        quest: { ...closing.result.quest, phase: "end" },
      });
    }
    return toStep(local, { kind: "menu" });
  }
  const store = ensurePicks(play);
  if (store.giveBack[local.groupId] && stepOf(local).kind !== "give-back") {
    return toStep(local, { kind: "give-back" });
  }
  // A pending free pick keeps the menu open at 0 moves, and so does the free pick just taken (DEC-913).
  const step = stepOf(local);
  const tookFree = step.kind === "result" && step.result.free === true;
  if (movesOf(local) <= 0 && !tookFree && !freePickPending(play, local.groupId)) {
    handleEncounterLeave(local.groupId);
    return { ...local, left: true, awaitingPress: false };
  }
  return toStep(local, { kind: "menu" });
};

type Apply = {
  kind: PickKind;
  heroId?: string;
  corruptionId?: string;
  count?: number;
};

/** One pick against the live state. Gold, hit points and moves are read in and written back. */
const applyLive = (local: EncounterLocal, pick: Apply): EncounterLocal => {
  const play = playState();
  const shell = shellState();
  loadLive(play, local.groupId, movesOf(local));
  const store = ensurePicks(play);
  const hpBefore = pick.heroId ? store.hp[pick.heroId]?.hp : undefined;
  const result = applyPick(play, shell.seed, local.groupId, pick.kind, {
    ...(pick.heroId ? { heroId: pick.heroId } : {}),
    ...(pick.corruptionId ? { corruptionId: pick.corruptionId } : {}),
    ...(pick.count ? { count: pick.count } : {}),
  });
  if (!result.ok) {
    return refused(local, REFUSALS[result.reason]);
  }
  const movesLeft = commitLive(play, local.groupId);
  const moved: EncounterLocal = { ...local, movesLeft };
  const hp = pick.heroId ? heroSheet(ensureClock(play), pick.heroId).hp : undefined;
  const fields = {
    pick: pick.kind,
    ...(pick.heroId ? { heroId: pick.heroId } : {}),
    ...(hp && hpBefore !== undefined
      ? { hp: { hp: hp.hp, max: hp.max, gained: hp.hp - hpBefore } }
      : {}),
    ...(result.event.corruptionId ? { corruptionId: result.event.corruptionId } : {}),
    ...(pick.kind === "virtue-draw" && result.event.tile ? { tile: result.event.tile } : {}),
    ...(result.free ? { free: true } : {}),
  };
  const auto =
    pick.kind === "rally" ||
    pick.kind === "virtue-draw" ||
    pick.kind === "cleanse" ||
    pick.kind === "buy-potion";
  return toResult(moved, { ...fields, auto });
};

/** What a pick of the menu starts: a result now, or the step that still needs a choice. */
const startPick = (local: EncounterLocal, kind: PickKind): EncounterLocal => {
  const play = playState();
  const group = local.groupId;
  if (kind === "virtue-draw" || kind === "cleanse") return applyLive(local, { kind });
  if (kind === "buy-potion") {
    const heroes = groupById(play, group)?.heroIds ?? [];
    if (heroes.length === 0) return refused(local, REFUSALS["no-target"]);
    const only = heroes.length === 1 ? heroes[0] : undefined;
    return only
      ? applyLive(local, { kind, heroId: only })
      : toStep(local, { kind: "who", pick: "buy-potion" });
  }
  if (kind === "rally") {
    const heroes = healTargets(play, group);
    if (heroes.length === 0) return refused(local, "No hero's hit points are known.");
    const only = heroes.length === 1 ? heroes[0] : undefined;
    return only
      ? applyLive(local, { kind, heroId: only })
      : toStep(local, { kind: "who", pick: "rally" });
  }
  if (kind === "rest") {
    const heroes = healTargets(play, group);
    if (heroes.length === 0) return refused(local, "No hero's hit points are known.");
    const only = heroes.length === 1 ? heroes[0] : undefined;
    return only
      ? toStep(local, { kind: "rest-moves", heroId: only })
      : toStep(local, { kind: "who", pick: "rest" });
  }
  if (kind === "cure") {
    const heroes = cureTargets(play, group);
    if (heroes.length === 0) return refused(local, "No one here holds a corruption.");
    // The iPad always names who is cured, even when one hero holds a corruption (EV-07).
    return toStep(local, { kind: "who", pick: "cure" });
  }
  return refused(local, REFUSALS["not-offered"]);
};

/** A hero who holds more than one named corruption chooses which goes (Q-C3-20). */
const afterCureHero = (local: EncounterLocal, heroId: string): EncounterLocal => {
  const play = playState();
  loadLive(play, local.groupId, movesOf(local));
  const price = pickPrice(play, local.groupId, "cure", heroId);
  const purse = ensurePicks(play).purse[local.groupId] ?? 0;
  // Refuse unaffordable heroes before entering step "corruption", which has no Back (#990).
  if (price > 0 && (!purseKnown(play, local.groupId) || purse < price)) {
    return refused(local, REFUSALS["no-gold"]);
  }
  const named = heroSheet(ensureClock(play), heroId).named ?? [];
  if (named.length > 1) return toStep(local, { kind: "corruption", heroId });
  return applyLive(local, {
    kind: "cure",
    heroId,
    ...(named[0] ? { corruptionId: named[0] } : {}),
  });
};

const QUEST_REFUSALS: Record<QuestRefusal, string> = {
  "unknown-group": REFUSALS["unknown-group"],
  "no-heroes": REFUSALS["no-target"],
  "unknown-quest": "There is no open quest here.",
  "already-done": "That quest is already done.",
  "not-offered": REFUSALS["not-offered"],
  disabled: REFUSALS["not-offered"],
  "not-chosen": "That press does not fit what the building is asking.",
  "nothing-to-pick": "That press does not fit what the building is asking.",
  "not-pickable": REFUSALS["no-target"],
};

/** The step a quest view asks for: its battle, a hero pick, or its options. */
const questStep = (view: QuestView): BuildingStep => {
  if (view.battle) return { kind: "quest-battle", questId: view.questId, started: false };
  return view.pending
    ? { kind: "quest-hero", questId: view.questId, pending: view.pending.kind }
    : { kind: "quest", questId: view.questId };
};

/**
 * Names the quest's battle for the battle loop (MEC-077): its foe is the option's level, or the one
 * a retreat left with the quest, which skips the choice (DEC-685). It is fought in the group's
 * turn, so Retreat needs a move left, spends it and falls back (DEC-313).
 */
const startQuestBattle = (groupId: string, questId: string, movesLeft: number): void => {
  const play = playState();
  const opened = beginQuest(play, groupId, questId);
  const battle = opened.ok ? opened.view.battle : undefined;
  if (!battle) throw new Error(`Quest ${questId} asks for no battle, but one was to start.`);
  play.childInput = {
    kind: "battle",
    groupId,
    canRetreat: play.testNoRetreat !== true && movesLeft > 0,
    disaster: false,
    context: {
      when: "group-turn",
      movesLeft,
      cameFrom: groupById(play, groupId)?.cameFrom ?? null,
    },
    foe: {
      ...(battle.foeLevel === undefined ? {} : { level: battle.foeLevel }),
      ...(battle.wounds === undefined ? {} : { wounds: battle.wounds }),
    },
    quest: true,
  };
  play.testNoRetreat = false;
};

/** The battle is over: a win runs the option's effects; a retreat or a fall leaves the quest. */
const afterQuestBattle = (
  local: EncounterLocal,
  questId: string,
  finished: BattleDone,
): EncounterLocal => {
  const play = playState();
  if (finished.kind === "won") {
    return questPress(local, questId, null, (live) =>
      endQuestBattle(live, local.groupId, questId, { won: true }),
    );
  }
  if (!finished.foe)
    throw new Error(`Quest ${questId}'s battle ended ${finished.kind} with no foe.`);
  // The move a retreat spent is the turn's own (DEC-313).
  const after = { ...local, movesLeft: movesOf(local) - (finished.moveSpent ? 1 : 0) };
  loadLive(play, after.groupId, movesOf(after));
  const ended = endQuestBattle(play, after.groupId, questId, {
    won: false,
    fallen: finished.kind === "fallen",
    foe: finished.foe,
  });
  if (!ended.ok) return refused(after, QUEST_REFUSALS[ended.reason]);
  // A retreat that fell back left the place: there is no menu of it to show (DEC-313).
  const here = groupById(play, after.groupId)?.spaceId;
  if (ensureQuests(play).bySpace[here ?? ""] !== questId) {
    const settled = settleQuestTurn(after);
    handleEncounterLeave(after.groupId);
    return { ...settled, left: true, awaitingPress: false };
  }
  // MEC-077: the quest is left, its progress kept; leaving ends the turn (DEC-821, DEC-948).
  return endQuestTurn(after);
};

/**
 * The quest is done or left: the turn ends at once (DEC-821, DEC-948). Moves go to 0, the turn-end
 * losses run once, the gold the quest paid reaches the sheets, and the building shows its menu with
 * every pick greyed and Leave open. The quest's moves are read from the live state first.
 */
const settleQuestTurn = (local: EncounterLocal): EncounterLocal => {
  const play = playState();
  endTurnAfterQuest(play, local.groupId);
  const movesLeft = commitLive(play, local.groupId);
  return { ...local, movesLeft };
};

const endQuestTurn = (local: EncounterLocal): EncounterLocal =>
  toStep(settleQuestTurn(local), { kind: "menu" });

/** What a finished quest paid, read from the option the group took (MEC-037 .9, DEC-700). */
const questRewards = (
  local: EncounterLocal,
  questId: string,
  optionId: string,
  tollShort: boolean,
): QuestResultInfo => {
  const play = playState();
  const store = ensureQuests(play);
  const option = store.defs
    .find((def) => def.id === questId)
    ?.scene.options.find((row) => row.id === optionId);
  const effects = option?.effects ?? [];
  return {
    phase: "rewards",
    questId,
    optionId,
    gold: effects.reduce((sum, e) => (e.kind === "gold" && e.amount > 0 ? sum + e.amount : sum), 0),
    questGold: store.tuning.questGold,
    items: effects.flatMap((e) => (e.kind === "item" ? [e.item] : [])),
    tollShort,
  };
};

type DungeonDone = TombDone | CampDone | RuinsDone | ShrineDone | CaveDone | FortressDone;

/** What the rewards panel calls each dungeon's way of being won. */
const DUNGEON_OPTION: Partial<Record<DungeonType, string>> = {
  encampment: "camp",
  ruins: "vault",
  shrine: "shrine",
  cave: "creature",
  fortress: "keep",
};

const GUARDIAN = "guardian";
/** The Tomb also put a skull back in the reserve: the TV says to take it off its building. */
const GUARDIAN_SKULL = "guardian-skull";

/**
 * Continue never asks for that skull again: the hand may have moved it before the stop. Only the
 * words change; the reserve was settled with the win.
 */
export const withoutSkullLine = <T extends { loopId: string; local: unknown }>(
  stack: readonly T[],
): T[] =>
  stack.map((frame) => {
    if (frame.loopId !== "encounter") return frame;
    const local = frame.local as EncounterLocal;
    const { step } = local;
    if (step?.kind !== "result" || step.result.quest?.optionId !== GUARDIAN_SKULL) return frame;
    const quest = { ...step.result.quest, optionId: GUARDIAN };
    return { ...frame, local: { ...local, step: { ...step, result: { ...step.result, quest } } } };
  });

/**
 * A dungeon visit is over, and the turn with it (DEC-821). Done: the quest pays once
 * (DEC-494, DEC-827) and its rewards show. Left or failed: the group is back on the board, the
 * dungeon kept (DEC-497, DEC-151).
 */
const afterDungeon = (local: EncounterLocal, finished: DungeonDone): EncounterLocal => {
  const play = playState();
  loadLive(play, local.groupId, movesOf(local));
  if (finished.outcome !== "done") {
    applyDungeonEffects(play, finished.questId, finished.outcome);
    const settled = settleQuestTurn(local);
    handleEncounterLeave(local.groupId);
    return { ...settled, left: true, awaitingPress: false };
  }
  completeQuest(play, local.groupId, finished.questId);
  const def = ensureQuests(play).dungeonDefs?.find((row) => row.id === finished.questId);
  const item = def?.item;
  return toResult(settleQuestTurn(local), {
    pick: "quest",
    auto: true,
    quest: {
      phase: "rewards",
      questId: finished.questId,
      optionId:
        (def && DUNGEON_OPTION[def.type]) ??
        ("skull" in finished && finished.skull ? GUARDIAN_SKULL : GUARDIAN),
      gold: 0,
      questGold: ensureQuests(play).tuning.questGold,
      items: finished.holder && item ? [item] : [],
      tollShort: false,
    },
  });
};

/** The Quest pick (DEC-083, DEC-948): 1 move, then the quest's own step. */
const startQuest = (local: EncounterLocal): EncounterLocal => {
  const play = playState();
  loadLive(play, local.groupId, movesOf(local));
  const gate = questPickGate(play, local.groupId);
  if (!gate.ok) return refused(local, REFUSALS[gate.reason]);
  const here = groupById(play, local.groupId)?.spaceId;
  const open = here ? openQuestAt(play, here) : null;
  const dungeon = open ? dungeonAt(play, open) : null;
  if (open && dungeon) {
    spendQuestMove(play, local.groupId);
    const movesLeft = commitLive(play, local.groupId);
    return toStep({ ...local, movesLeft }, { kind: dungeon.loopId, questId: open, started: false });
  }
  const opened = handleQuestPick(local.groupId);
  if (!opened.ok) return refused(local, QUEST_REFUSALS[opened.reason]);
  spendQuestMove(play, local.groupId);
  const movesLeft = commitLive(play, local.groupId);
  return toStep({ ...local, movesLeft }, questStep(opened.view));
};

/** One press inside the quest: `run` takes it against the live state; the step then follows the quest. */
const questPress = (
  local: EncounterLocal,
  questId: string,
  optionPressed: string | null,
  run: (play: ReturnType<typeof playState>) => QuestResult,
): EncounterLocal => {
  const play = playState();
  loadLive(play, local.groupId, movesOf(local));
  // The finished quest's progress is deleted, so the option it took is read before the press.
  const optionId = optionPressed ?? ensureQuests(play).progress[questId]?.optionId ?? null;
  // The toll is short when the heroes present hold less than it asks, read before it is paid.
  const store = ensureQuests(play);
  const tollShort =
    store.defs.find((def) => def.id === questId)?.scene.options.find((row) => row.id === optionId)
      ?.cost?.kind === "toll" && presentGold(play, local.groupId) < store.tuning.tollGold;
  const result = run(play);
  if (!result.ok) return refused(local, QUEST_REFUSALS[result.reason]);
  // DEC-676, DEC-905: a lost game (any reason) stops the quest; no turn-end loss runs and no step is offered.
  if (isGameLost(play)) {
    const movesLeft = commitLive(play, local.groupId);
    return { ...local, movesLeft, awaitingPress: false, refusal: null };
  }
  // DEC-838: the group left the quest open; the turn ends as after any other quest choice.
  if (result.view.left) {
    // Its line shows on the board first (SCR-014), with nothing gained.
    return toResult(settleQuestTurn(local), {
      pick: "quest",
      auto: true,
      quest: {
        phase: "rewards",
        questId,
        optionId: optionId ?? "",
        gold: 0,
        questGold: 0,
        items: [],
        tollShort: false,
        left: true,
      },
    });
  }
  if (result.view.done) {
    const settled = settleQuestTurn(local);
    return optionId
      ? toResult(settled, {
          pick: "quest",
          auto: true,
          quest: questRewards(local, questId, optionId, tollShort),
        })
      : toStep(settled, { kind: "menu" });
  }
  const movesLeft = commitLive(play, local.groupId);
  return toStep({ ...local, movesLeft }, questStep(result.view));
};

/**
 * One press on the building's own buttons (action `build`). A press that does not fit the step it
 * names is refused, not ignored: `refusal` carries the words, and the shell logs and toasts them.
 */
export const handleBuildingPress = (local: EncounterLocal, promptId: string): EncounterLocal => {
  const press = parseBuildPrompt(promptId);
  if (!press || press.groupId !== local.groupId) {
    return refused(local, "That press is not for this building.");
  }
  if (press.serial !== (local.serial ?? 0)) {
    return refused(local, "That press is for a step the building has moved past.");
  }
  const step = stepOf(local);

  if (press.verb === "pick" && step.kind === "menu") {
    if (press.arg === "quest") return startQuest(local);
    return startPick(local, press.arg as PickKind);
  }
  if (press.verb === "qopt" && step.kind === "quest") {
    return questPress(local, step.questId, press.arg, (play) =>
      chooseOption(play, local.groupId, step.questId, press.arg),
    );
  }
  if (press.verb === "qhero" && step.kind === "quest-hero") {
    const seed = shellState().seed;
    return questPress(local, step.questId, null, (play) =>
      pickHero(play, local.groupId, step.questId, press.arg, seed),
    );
  }
  if (press.verb === "qleave" && step.kind === "quest") {
    // Leaving partway is a retreat: the progress stays and the turn ends (DEC-821, DEC-948).
    if (!leaveQuest(playState(), step.questId))
      return refused(local, QUEST_REFUSALS["unknown-quest"]);
    loadLive(playState(), local.groupId, movesOf(local));
    return endQuestTurn(local);
  }
  if (press.verb === "who" && step.kind === "who") {
    const heroes =
      step.pick === "cure"
        ? cureTargets(playState(), local.groupId)
        : step.pick === "buy-potion"
          ? [...(groupById(playState(), local.groupId)?.heroIds ?? [])]
          : healTargets(playState(), local.groupId);
    if (!heroes.includes(press.arg)) return refused(local, REFUSALS["no-target"]);
    if (step.pick === "rally") return applyLive(local, { kind: "rally", heroId: press.arg });
    if (step.pick === "buy-potion") {
      return applyLive(local, { kind: "buy-potion", heroId: press.arg });
    }
    if (step.pick === "rest") return toStep(local, { kind: "rest-moves", heroId: press.arg });
    return afterCureHero(local, press.arg);
  }
  if (press.verb === "corr" && step.kind === "corruption") {
    const named = heroSheet(ensureClock(playState()), step.heroId).named ?? [];
    if (!named.includes(press.arg)) return refused(local, REFUSALS["no-target"]);
    return applyLive(local, { kind: "cure", heroId: step.heroId, corruptionId: press.arg });
  }
  if (press.verb === "moves" && step.kind === "rest-moves") {
    const count = Number(press.arg);
    // A pending free pick waives one move, so a rest may run one move past the moves left (DEC-946).
    const most = movesOf(local) + (freePickPending(playState(), local.groupId) ? 1 : 0);
    if (!Number.isInteger(count) || count < 1 || count > most) {
      return refused(local, REFUSALS["no-moves"]);
    }
    return applyLive(local, { kind: "rest", heroId: step.heroId, count });
  }
  if (press.verb === "tile" && step.kind === "give-back") {
    const play = playState();
    const tiles = ensurePicks(play).tiles[local.groupId] ?? [];
    const tile = tiles[Number(press.arg)];
    if (tile === undefined || !giveBackTile(play, local.groupId, tile)) {
      return refused(local, "That tile cannot be given back.");
    }
    return afterResult({ ...local, step: { kind: "menu" } });
  }
  if (press.verb === "next" && step.kind === "result" && !step.result.auto) {
    return afterResult(local);
  }
  return refused(local, "That press does not fit what the building is asking.");
};

export { isBuildPrompt };

/** The wait of an auto-advancing result still open, or null. The host reads it and runs it. */
export const openBuildingWait = (
  stack: readonly { loopId: string; local: unknown }[],
): { id: string; maxMs: number; lineId: string | null } | null => {
  const frame = stack.find((row) => row.loopId === "encounter");
  const step = (frame?.local as EncounterLocal | undefined)?.step;
  if (!step || step.kind !== "result" || !step.result.auto) return null;
  if (step.result.waitDone || !step.result.wait) return null;
  return step.result.wait;
};

/** Marks the open building wait done, when `waitId` names it. False means nothing was open for it. */
export const endBuildingWait = (
  stack: readonly { loopId: string; local: unknown }[],
  waitId: string,
): boolean => {
  const frame = stack.find((row) => row.loopId === "encounter");
  const local = frame?.local as EncounterLocal | undefined;
  const step = local?.step;
  if (!frame || !local || !step || step.kind !== "result") return false;
  if (!step.result.auto || step.result.waitDone || step.result.wait?.id !== waitId) return false;
  frame.local = { ...local, step: { kind: "result", result: { ...step.result, waitDone: true } } };
  return true;
};

/** The words a refused press left on the top encounter frame, cleared once taken. */
export const takeBuildingRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = stack.at(-1);
  if (frame?.loopId !== "encounter") return null;
  const local = frame.local as EncounterLocal;
  if (!local.refusal) return null;
  frame.local = { ...local, refusal: null };
  return local.refusal;
};

/** The Quest pick (DEC-083): enters the open quest at the group's space. The board waits (DEC-084). */
export const handleQuestPick = (groupId: string): QuestResult => {
  const play = playState();
  const group = groupById(play, groupId);
  if (!group) return { ok: false, reason: "unknown-group" };
  const questId = openQuestAt(play, group.spaceId);
  if (!questId) return { ok: false, reason: "unknown-quest" };
  return beginQuest(play, groupId, questId);
};
