import { AUTO_ADVANCE_MS, HAGGLE_FACES, type HaggleFace } from "../../../protocols/v2/views.ts";
import type { LoopDefinition } from "../../loop/types.ts";
import { POTION } from "../../rules/items/index.ts";
import { poolGold, seatOrder, sheetGoldMap } from "../../rules/purse/index.ts";
import type { BattleDone } from "../battle/play.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import { commitLive, loadLive, spendGold } from "../encounter/picks.ts";
import { ensureQuests } from "../quest/store.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import {
  CALM_AMOUNT,
  type CampChoice,
  type CampRecord,
  campConfigOf,
  campDefOf,
  choicesOf,
  openCamp,
  TEMPER_FULL,
} from "./record.ts";

/*
 * The Encampment (MEC-028): a group's visit to a camp. The group takes one of the story's choices
 * at a time, calms the camp once if a hero holds an Advantage, or leaves; a full temper fights or
 * flees (DEC-1049). Temper, the once-only choices and a hostile camp are kept between visits
 * (DEC-151). The quest itself is paid by the encounter that started the visit.
 */

export const CAMP_LOOP_ID = "encampment";
export const CAMP_ACTION = "camp";

export type CampWait = { id: string; maxMs: number; lineId: string | null };

/** What just happened at the camp, for the TV and the iPad to say. */
export type CampNote =
  | { kind: "calmed" }
  | { kind: "no-sale" }
  | { kind: "taken"; goods: string }
  | { kind: "changed" };

export type CampAward = "prize" | "item" | "potion";

export type CampStep =
  | { kind: "camp"; note: CampNote | null }
  /** A haggled choice waits for the face the group rolled (DEC-760). */
  | { kind: "die"; choiceId: string }
  /** The group picks who carries what the camp handed over. */
  | { kind: "pick"; award: CampAward; item: string }
  /** The camp's change, shown on the TV before what comes next. */
  | { kind: "beat"; beat: "hostile" | "fled"; wait: CampWait; waitDone: boolean }
  | { kind: "battle"; started: boolean };

export type CampOutcome = "done" | "left" | "failed";

export type CampLocal = {
  groupId: string;
  questId: string;
  movesLeft: number;
  step: CampStep;
  /** Choices the hooded figure closed for this visit (DEC-760). */
  closed: string[];
  serial: number;
  awaitingPress: boolean;
  outcome: CampOutcome | null;
  holder: string | null;
  refusal: string | null;
};

export type CampDone = {
  groupId: string;
  questId: string;
  outcome: CampOutcome;
  holder: string | null;
};

const REFUSED = "That press does not fit what the camp is asking.";

/** DEC-760: gold off the price, by the die's face; the hooded figure sells nothing. */
const DISCOUNT: Record<Exclude<HaggleFace, "hooded">, number> = {
  plain: 0,
  warriors: 1,
  potion: 2,
  gear: 3,
};

export const campPrompt = (
  groupId: string,
  serial: number,
  verb: "choice" | "calm" | "leave" | "face" | "pick",
  arg?: string,
): string => `camp--${groupId}--${serial}--${verb}${arg === undefined ? "" : `--${arg}`}`;

export const heroesOf = (play: PlayState, groupId: string): string[] => {
  const group = groupById(play, groupId);
  if (!group) throw new Error(`Unknown group ${groupId}.`);
  return seatOrder(play, group.heroIds);
};

/** The first present hero in seat order who carries the story item, or null. */
const carrierOf = (play: PlayState, heroIds: readonly string[], item: string): string | null =>
  heroIds.find((id) => ensureQuests(play).items[id]?.includes(item)) ?? null;

export type ChoiceBlock = "closed" | "gold" | "gold-unknown" | "item" | null;

/** Why a choice cannot be taken now, or null when it can. */
export const blockOf = (
  play: PlayState,
  local: Pick<CampLocal, "closed">,
  heroIds: readonly string[],
  choice: CampChoice,
): ChoiceBlock => {
  if (local.closed.includes(choice.id)) return "closed";
  const price = choice.price;
  if (!price) return null;
  if ("item" in price) return carrierOf(play, heroIds, price.item) ? null : "item";
  // No gold figure on any sheet is unknown, never zero.
  if (Object.keys(sheetGoldMap(play)).length === 0) return "gold-unknown";
  return poolGold(play) >= price.gold ? null : "gold";
};

/** The choices still on offer: a once-only one taken is gone. */
export const openChoices = (play: PlayState, questId: string, record: CampRecord): CampChoice[] =>
  choicesOf(campConfigOf(play, questId)).filter((choice) => !record.used.includes(choice.id));

/**
 * DEC-771's Humanoid Advantage, Wild counting. The game has no per-trait Advantages yet (the Tomb
 * counts them all as Undead), so a hero holds one with any Advantage or a Wild story item.
 */
export const canCalm = (play: PlayState, heroIds: readonly string[]): boolean => {
  const store = ensureQuests(play);
  const clock = ensureClock(play);
  return heroIds.some(
    (id) =>
      (heroSheet(clock, id).advantages?.length ?? 0) > 0 ||
      (store.items[id] ?? []).some((item) => store.itemBonuses?.[item]?.use === "spend"),
  );
};

type Offer = { promptId: string };

/** Every press the step takes, from the camp as it stands and the heroes in it. */
export const campOffersOf = (
  play: PlayState,
  local: CampLocal,
  record: CampRecord,
  heroIds: readonly string[],
): Offer[] => {
  const { groupId, serial, step } = local;
  const offer = (verb: Parameters<typeof campPrompt>[2], arg?: string): Offer => ({
    promptId: campPrompt(groupId, serial, verb, arg),
  });
  if (step.kind === "camp") {
    return [
      ...openChoices(play, local.questId, record)
        .filter((choice) => blockOf(play, local, heroIds, choice) === null)
        .map((choice) => offer("choice", choice.id)),
      ...(!record.calmUsed && canCalm(play, heroIds) ? [offer("calm")] : []),
      offer("leave"),
    ];
  }
  if (step.kind === "die") return HAGGLE_FACES.map((face) => offer("face", face));
  if (step.kind === "pick") return heroIds.map((id) => offer("pick", id));
  return [];
};

const recordOf = (local: CampLocal): CampRecord => openCamp(playState(), local.questId);

export const campOffers = (local: CampLocal): Offer[] =>
  campOffersOf(playState(), local, recordOf(local), heroesOf(playState(), local.groupId));

const toStep = (local: CampLocal, step: CampStep, change: Partial<CampLocal> = {}): CampLocal => ({
  ...local,
  ...change,
  step,
  serial: local.serial + 1,
  awaitingPress: false,
  refusal: null,
});

const finish = (
  local: CampLocal,
  outcome: CampOutcome,
  holder: string | null = null,
): CampLocal => ({ ...local, outcome, holder, awaitingPress: false, refusal: null });

const refused = (local: CampLocal, text: string = REFUSED): CampLocal => ({
  ...local,
  awaitingPress: false,
  refusal: text,
});

const setFlag = (flag: string): void => {
  const store = ensureQuests(playState());
  if (!store.flags.includes(flag)) store.flags.push(flag);
  store.log.push(`flag:${flag}`);
};

const moveTemper = (record: CampRecord, amount: number): void => {
  record.temper = Math.min(TEMPER_FULL, Math.max(0, record.temper + amount));
};

const beat = (local: CampLocal, which: "hostile" | "fled"): CampLocal => {
  const serial = local.serial + 1;
  return toStep(local, {
    kind: "beat",
    beat: which,
    wait: {
      id: `camp-${local.groupId}-${serial}`,
      maxMs: AUTO_ADVANCE_MS,
      // No camp narration is packed: only a test seed gives a line (as for a battle's beats).
      lineId: ensureClock(playState()).battleLine ?? null,
    },
    waitDone: false,
  });
};

/** After a choice and anything it handed over: a full temper has its consequence, else the camp. */
const proceed = (local: CampLocal, note: CampNote | null): CampLocal => {
  const record = recordOf(local);
  if (record.temper < TEMPER_FULL) return toStep(local, { kind: "camp", note });
  const config = campConfigOf(playState(), local.questId);
  if (config.full_temper === "fight") {
    record.hostile = true;
    return beat(local, "hostile");
  }
  record.fled = true;
  if (config.flee_flag) setFlag(config.flee_flag);
  return beat(local, "fled");
};

/** The prize: a hero takes it, or with none in the pack the quest is simply done. */
const takePrize = (local: CampLocal): CampLocal => {
  const item = campDefOf(playState(), local.questId).item;
  return item ? toStep(local, { kind: "pick", award: "prize", item }) : finish(local, "done");
};

/** DEC-088: a fled camp leaves a required quest's prize behind; an optional detour's goes with it. */
const afterFlight = (local: CampLocal): CampLocal => {
  const detour = tryChapters(playState())?.plan.route?.detours.some(
    (row) => row.id === local.questId,
  );
  return detour ? finish(local, "done") : takePrize(local);
};

/** Pays the price. A story item comes off the first present hero who carries it, one copy. */
const pay = (local: CampLocal, choice: CampChoice, discount: number): void => {
  const play = playState();
  const price = choice.price;
  if (!price) return;
  if ("item" in price) {
    const store = ensureQuests(play);
    const heroId = carrierOf(play, heroesOf(play, local.groupId), price.item);
    if (!heroId) throw new Error(`No hero carries ${price.item} to pay with.`);
    const held = [...(store.items[heroId] ?? [])];
    held.splice(held.indexOf(price.item), 1);
    store.items[heroId] = held;
    store.log.push(`cost-item:${price.item}:${heroId}`);
    return;
  }
  const gold = Math.max(0, price.gold - discount);
  loadLive(play, local.groupId, local.movesLeft);
  spendGold(play, local.groupId, gold);
  commitLive(play, local.groupId);
  ensureQuests(play).log.push(`cost-gold:${gold}`);
};

/** MEC-028 .10: pay, apply the effect and move the temper, all in the one press. */
const take = (local: CampLocal, choice: CampChoice, discount: number): CampLocal => {
  const record = recordOf(local);
  pay(local, choice, discount);
  if (choice.once) record.used.push(choice.id);
  moveTemper(record, choice.temper);
  const gives = choice.gives;
  if (gives.kind === "prize") return takePrize(local);
  if (gives.kind === "item") {
    return toStep(local, { kind: "pick", award: "item", item: gives.item });
  }
  if (gives.kind === "flag") {
    setFlag(gives.flag);
    return proceed(local, { kind: "changed" });
  }
  if (gives.goods === POTION) return toStep(local, { kind: "pick", award: "potion", item: POTION });
  // Other goods are cards in the box: the table takes one.
  ensureQuests(playState()).log.push(`goods:${gives.goods}`);
  return proceed(local, { kind: "taken", goods: gives.goods });
};

const give = (local: CampLocal, step: Extract<CampStep, { kind: "pick" }>, heroId: string) => {
  const play = playState();
  const store = ensureQuests(play);
  if (step.award === "potion") {
    const sheet = heroSheet(ensureClock(play), heroId);
    setHeroSheet(play, heroId, { ...sheet, items: [...(sheet.items ?? []), POTION] });
  } else {
    store.items[heroId] = [...(store.items[heroId] ?? []), step.item];
  }
  store.log.push(`item:${step.item}:${heroId}`);
  return step.award === "prize" ? finish(local, "done", heroId) : proceed(local, null);
};

const startCampBattle = (local: CampLocal): void => {
  const play = playState();
  const record = recordOf(local);
  play.childInput = {
    kind: "battle",
    groupId: local.groupId,
    // A quest's battle in a group's turn: Retreat needs a move left (DEC-313).
    canRetreat: play.testNoRetreat !== true && local.movesLeft > 0,
    disaster: false,
    context: {
      when: "group-turn",
      movesLeft: local.movesLeft,
      cameFrom: groupById(play, local.groupId)?.cameFrom ?? null,
    },
    foe: {
      // MEC-028: the quest's foe one level up; a foe left standing keeps its own level and count.
      level: record.standing?.level ?? record.level + 1,
      ...(record.standing ? { wounds: record.standing.wounds } : {}),
      as: record.level,
    },
    quest: true,
  };
  play.testNoRetreat = false;
};

const afterBattle = (local: CampLocal, finished: BattleDone): CampLocal => {
  const record = recordOf(local);
  const movesLeft = local.movesLeft - (finished.moveSpent ? 1 : 0);
  if (finished.kind === "won") {
    record.standing = null;
    return takePrize({ ...local, movesLeft });
  }
  if (finished.foe) record.standing = { level: finished.foe.level, wounds: finished.foe.wounds };
  return finish({ ...local, movesLeft }, finished.kind === "retreated" ? "left" : "failed");
};

export const campLoop: LoopDefinition<CampLocal, CampDone> = {
  id: CAMP_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "encampment") {
      throw new Error("The Encampment needs childInput from the encounter.");
    }
    play.childInput = null;
    const record = openCamp(play, input.questId);
    return {
      groupId: input.groupId,
      questId: input.questId,
      movesLeft: input.movesLeft,
      // MEC-028 .1: a camp that has turned hostile opens straight into the fight.
      step: record.hostile ? { kind: "battle", started: false } : { kind: "camp", note: null },
      closed: [],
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
    if (current.step.kind === "beat") {
      if (!current.step.waitDone) return { local: current, passComplete: false };
      current =
        current.step.beat === "hostile"
          ? toStep(current, { kind: "battle", started: false })
          : afterFlight(current);
    }
    const step = current.step;
    if (step.kind === "battle") {
      if (!step.started) {
        startCampBattle(current);
        ctx.startChild("battle");
        return { local: { ...current, step: { ...step, started: true } }, passComplete: false };
      }
      const finished = ctx.getParentResult() as BattleDone | undefined;
      if (!finished?.kind) return { local: current, passComplete: false };
      if (finished.kind === "game-lost") return { local: current, passComplete: true };
      current = afterBattle(current, finished);
    }
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress) return { local: current, passComplete: false };
    for (const { promptId } of campOffers(current)) {
      ctx.offerPrompt(promptId, CAMP_ACTION);
      recordOffer(promptId, CAMP_ACTION);
    }
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => local.outcome !== null || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    questId: local.questId,
    outcome: local.outcome ?? "left",
    holder: local.holder,
  }),
};

/**
 * One press on the camp's own buttons. A press that does not fit the step it names is refused, not
 * ignored: `refusal` carries the words, and the shell logs them and tells the iPad.
 */
export const handleCampPress = (local: CampLocal, promptId: string): CampLocal => {
  if (!campOffers(local).some((row) => row.promptId === promptId)) return refused(local);
  const [, , , verb, arg] = promptId.split("--");
  const step = local.step;
  if (verb === "leave") return finish(local, "left");
  if (verb === "calm") {
    const record = recordOf(local);
    record.calmUsed = true;
    moveTemper(record, -CALM_AMOUNT);
    return toStep(local, { kind: "camp", note: { kind: "calmed" } });
  }
  const choiceOf = (id: string): CampChoice => {
    const choice = choicesOf(campConfigOf(playState(), local.questId)).find((row) => row.id === id);
    if (!choice) throw new Error(`The camp ${local.questId} has no choice ${id}.`);
    return choice;
  };
  if (verb === "choice" && arg) {
    const choice = choiceOf(arg);
    return choice.haggle
      ? toStep(local, { kind: "die", choiceId: choice.id })
      : take(local, choice, 0);
  }
  if (verb === "face" && step.kind === "die") {
    const face = HAGGLE_FACES.find((row) => row === arg);
    if (!face) return refused(local);
    const choice = choiceOf(step.choiceId);
    if (face !== "hooded") return take(local, choice, DISCOUNT[face]);
    // No sale: nothing is paid or given, and the camp's temper climbs one more (MEC-028).
    moveTemper(recordOf(local), choice.temper + 1);
    return proceed({ ...local, closed: [...local.closed, choice.id] }, { kind: "no-sale" });
  }
  if (verb === "pick" && step.kind === "pick" && arg) return give(local, step, arg);
  return refused(local);
};

type Stack = readonly { loopId: string; local: unknown }[];

const campFrame = (stack: Stack) =>
  stack.find((row) => row.loopId === CAMP_LOOP_ID) as
    | { loopId: string; local: CampLocal }
    | undefined;

/** The wait of the camp's change still open, or null. The host runs it. */
export const openCampWait = (stack: Stack): CampWait | null => {
  const step = campFrame(stack)?.local.step;
  return step?.kind === "beat" && !step.waitDone ? step.wait : null;
};

/** Ends the open beat when `waitId` names it. False means nothing was open for it. */
export const endCampWait = (stack: Stack, waitId: string): boolean => {
  const frame = campFrame(stack);
  const step = frame?.local.step;
  if (!frame || step?.kind !== "beat" || step.waitDone || step.wait.id !== waitId) return false;
  frame.local = { ...frame.local, step: { ...step, waitDone: true } };
  return true;
};

export const takeCampRefusal = (stack: { loopId: string; local: unknown }[]): string | null => {
  const frame = campFrame(stack);
  if (!frame?.local.refusal) return null;
  const text = frame.local.refusal;
  frame.local = { ...frame.local, refusal: null };
  return text;
};

/** A restored frame offers its prompts again. */
export const restoreCampFrame = (local: CampLocal): CampLocal => ({
  ...local,
  awaitingPress: false,
  refusal: null,
});
