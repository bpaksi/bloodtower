import type { LoopDefinition } from "../../loop/types.ts";
import type { SpellId } from "../battle/loop.ts";
import type { BattleDone } from "../battle/play.ts";
import { type PlayState, playState } from "../chapter/playState.ts";
import { isGameLost } from "../day/clock.ts";
import {
  allHpKnown,
  carrierOf,
  type DungeonWait,
  dungeonCue,
  dungeonPrompt,
  dungeonWait,
  giveItem,
  heroesOf,
  holdsAdvantage,
  readPrompt,
} from "../quest/dungeonKit.ts";
import { ensureQuests } from "../quest/store.ts";
import { wordsOf } from "../ruins/record.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import { reachableOuter } from "./graph.ts";
import {
  benefitsAt,
  COMMANDER_LEVEL_UP,
  type FortressConfig,
  type FortressFall,
  type FortressRecord,
  fortressConfigOf,
  fortressDefOf,
  fortressRecordOf,
  keepOf,
  keptWounds,
  openFortress,
} from "./record.ts";

/*
 * The Fortress (MEC-029): a group's assault on a graph of positions, each of which strengthens the
 * others while it stands. It assaults a reachable position, rushes the Keep, uses a story key, or
 * breaches one with a Melee Advantage, or leaves. The commander's fall wins the quest.
 */

export const FORTRESS_LOOP_ID = "fortress";
export const FORTRESS_ACTION = "fortress";
/** SND-061 Dungeon Fortress, on entry. */
export const FORTRESS_SOUND_INDEX = 61;
/** The red flash as a banner falls. */
export const FORTRESS_FALL_SEQUENCE = "angryStrobe01";

export type FortressStep =
  | { kind: "fortress" }
  | { kind: "battle"; position: string; started: boolean }
  /** A banner comes down and its fire goes out. */
  | { kind: "banner"; position: string; wait: DungeonWait; waitDone: boolean }
  | { kind: "pick"; item: string };

export type FortressOutcome = "done" | "left" | "failed";

export type FortressLocal = {
  groupId: string;
  questId: string;
  movesLeft: number;
  /** Breach was used on this visit. */
  breached: boolean;
  step: FortressStep;
  usedSpells: Record<string, SpellId[]>;
  serial: number;
  awaitingPress: boolean;
  outcome: FortressOutcome | null;
  holder: string | null;
  refusal: string | null;
};

export type FortressDone = {
  groupId: string;
  questId: string;
  outcome: FortressOutcome;
  holder: string | null;
};

const REFUSED = "That press does not fit what the fortress is asking.";

const recordOf = (local: FortressLocal): FortressRecord => {
  const record = fortressRecordOf(playState(), local.questId);
  if (!record) throw new Error(`The fortress loop runs and ${local.questId} has no fortress.`);
  return record;
};

export const fallenOf = (record: FortressRecord): ReadonlySet<string> =>
  new Set(Object.keys(record.fallen));

/** Whether the party holds the key that neutralizes a position. */
export const holdsKey = (
  play: PlayState,
  heroIds: readonly string[],
  key: FortressConfig["positions"][number]["key"],
): boolean => {
  if (!key) return false;
  return "flag" in key
    ? ensureQuests(play).flags.includes(key.flag)
    : carrierOf(play, heroIds, key.item) !== null;
};

/** Every press the step takes, as verb and argument. */
export const fortressPressesOf = (
  play: PlayState,
  local: FortressLocal,
  record: FortressRecord,
  heroIds: readonly string[],
): { verb: string; arg?: string }[] => {
  if (local.step.kind === "pick") return heroIds.map((arg) => ({ verb: "pick", arg }));
  if (local.step.kind !== "fortress") return [];
  const config = fortressConfigOf(play, local.questId);
  const reachable = new Set(reachableOuter(config, fallenOf(record)));
  // A fight needs every hero's hit points; a key, a breach and Leave do not.
  const known = allHpKnown(play, heroIds);
  const at = (verb: string, keep: (p: FortressConfig["positions"][number]) => boolean) =>
    config.positions.flatMap((p, i) =>
      !record.fallen[p.id] && keep(p) ? [{ verb, arg: String(i) }] : [],
    );
  const breach = !local.breached && holdsAdvantage(play, heroIds);
  return [
    ...(known ? at("assault", (p) => reachable.has(p.id)) : []),
    ...(known ? [{ verb: "rush" }] : []),
    ...at("key", (p) => p.role !== "keep" && holdsKey(play, heroIds, p.key)),
    ...(breach ? at("breach", (p) => reachable.has(p.id)) : []),
    { verb: "leave" },
  ];
};

export const fortressOffers = (local: FortressLocal): { promptId: string }[] => {
  const play = playState();
  return fortressPressesOf(play, local, recordOf(local), heroesOf(play, local.groupId)).map(
    ({ verb, arg }) => ({
      promptId: dungeonPrompt(FORTRESS_LOOP_ID, local.groupId, local.serial, verb, arg),
    }),
  );
};

const toStep = (
  local: FortressLocal,
  step: FortressStep,
  change: Partial<FortressLocal> = {},
): FortressLocal => ({
  ...local,
  ...change,
  step,
  serial: local.serial + 1,
  awaitingPress: false,
  refusal: null,
});

const finish = (local: FortressLocal, outcome: FortressOutcome): FortressLocal => ({
  ...local,
  outcome,
  awaitingPress: false,
  refusal: null,
});

const refused = (local: FortressLocal): FortressLocal => ({
  ...local,
  awaitingPress: false,
  refusal: REFUSED,
});

/** A position falls, however it was taken: the flash goes once, here (MEC-029 .12, .13). */
const fall = (local: FortressLocal, position: string, how: FortressFall): FortressLocal => {
  const record = recordOf(local);
  record.fallen[position] = how;
  delete record.standing[position];
  dungeonCue("lighting.sequence", { sequence: FORTRESS_FALL_SEQUENCE });
  return toStep(local, {
    kind: "banner",
    position,
    wait: dungeonWait(FORTRESS_LOOP_ID, local.groupId, local.serial + 1),
    waitDone: false,
  });
};

const startBattle = (local: FortressLocal, position: string): void => {
  const play = playState();
  const record = recordOf(local);
  const config = fortressConfigOf(play, local.questId);
  const commander = keepOf(config).id === position;
  const named = commander ? config.commander : undefined;
  const benefits = benefitsAt(config, record.fallen, position);
  const kept = record.standing[position];
  const wounds = keptWounds(kept, benefits.bonusWounds);
  const level = kept?.level ?? record.level + (commander ? COMMANDER_LEVEL_UP : 0);
  record.battles += 1;
  play.childInput = {
    kind: "battle",
    groupId: local.groupId,
    canRetreat: true,
    disaster: false,
    // A room battle, as a Tomb's: no fall back, no token and no move spent.
    context: { when: "tomb", movesLeft: local.movesLeft, cameFrom: null },
    foe: {
      level,
      ...(wounds === undefined ? {} : { wounds }),
      as: record.level,
      ...(named ? { id: named } : {}),
    },
    tomb: {
      stance: benefits.firstStrike ? "on-guard" : "none",
      fight: `${local.questId}:${record.battles}`,
      usedSpells: local.usedSpells,
    },
    site: {
      kind: "fortress",
      bonusWounds: benefits.bonusWounds,
      spellCutLess: benefits.spellCutLess,
      ...(named ? { foeName: wordsOf(named) } : {}),
    },
  };
};

/** Won: the position falls. A retreat leaves and a fall fails, the foe's count kept. */
const afterBattle = (
  local: FortressLocal,
  position: string,
  finished: BattleDone,
): FortressLocal => {
  const next = { ...local, usedSpells: finished.usedSpells ?? local.usedSpells };
  if (finished.kind === "won") return fall(next, position, "assault");
  const record = recordOf(local);
  if (finished.foe) {
    const config = fortressConfigOf(playState(), local.questId);
    record.standing[position] = {
      level: finished.foe.level,
      wounds: finished.foe.wounds,
      bonus: benefitsAt(config, record.fallen, position).bonusWounds,
    };
  }
  return finish(next, finished.kind === "retreated" ? "left" : "failed");
};

/** After the banner: the commander's fall wins; any other goes back to the walls. */
const afterBanner = (local: FortressLocal, position: string): FortressLocal => {
  const play = playState();
  if (keepOf(fortressConfigOf(play, local.questId)).id !== position) {
    return toStep(local, { kind: "fortress" });
  }
  const item = fortressDefOf(play, local.questId).item;
  return item ? toStep(local, { kind: "pick", item }) : finish(local, "done");
};

export const fortressLoop: LoopDefinition<FortressLocal, FortressDone> = {
  id: FORTRESS_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "fortress") {
      throw new Error("The Fortress needs childInput from the encounter.");
    }
    play.childInput = null;
    const record = openFortress(play, input.questId);
    const config = fortressConfigOf(play, input.questId);
    // MEC-029: while an Infirmary stands, the commander heals between visits.
    const keep = keepOf(config).id;
    const healed = config.positions.some((p) => p.role === "infirmary" && !record.fallen[p.id]);
    const kept = record.standing[keep];
    if (healed && kept) record.standing[keep] = { level: kept.level };
    dungeonCue("sound.play-stateful", { soundIndex: FORTRESS_SOUND_INDEX });
    return {
      groupId: input.groupId,
      questId: input.questId,
      movesLeft: input.movesLeft,
      breached: false,
      step: { kind: "fortress" },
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
    if (current.step.kind === "banner") {
      if (!current.step.waitDone) return { local: current, passComplete: false };
      current = afterBanner(current, current.step.position);
    }
    if (current.step.kind === "battle") {
      const step = current.step;
      if (!step.started) {
        startBattle(current, step.position);
        ctx.startChild("battle");
        return { local: { ...current, step: { ...step, started: true } }, passComplete: false };
      }
      const finished = ctx.getParentResult() as BattleDone | undefined;
      if (!finished?.kind) return { local: current, passComplete: false };
      if (finished.kind === "game-lost") return { local: current, passComplete: true };
      current = afterBattle(current, step.position, finished);
      if (current.step.kind === "banner") return { local: current, passComplete: false };
    }
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress) return { local: current, passComplete: false };
    for (const { promptId } of fortressOffers(current)) {
      ctx.offerPrompt(promptId, FORTRESS_ACTION);
      recordOffer(promptId, FORTRESS_ACTION);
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

/** One press. One that does not fit the step it names is refused, never ignored. */
export const handleFortressPress = (local: FortressLocal, promptId: string): FortressLocal => {
  if (!fortressOffers(local).some((row) => row.promptId === promptId)) return refused(local);
  const { verb, arg } = readPrompt(promptId);
  if (verb === "leave") return finish(local, "left");
  if (verb === "pick" && local.step.kind === "pick" && arg) {
    giveItem(arg, local.step.item);
    return finish({ ...local, holder: arg }, "done");
  }
  const config = fortressConfigOf(playState(), local.questId);
  if (verb === "rush") {
    return toStep(local, { kind: "battle", position: keepOf(config).id, started: false });
  }
  const position = arg ? config.positions[Number(arg)]?.id : undefined;
  if (!position) return refused(local);
  if (verb === "assault") return toStep(local, { kind: "battle", position, started: false });
  if (verb === "key") {
    ensureQuests(playState()).log.push(`fortress-key:${local.questId}:${position}`);
    return fall(local, position, "key");
  }
  if (verb === "breach") return fall({ ...local, breached: true }, position, "breach");
  return refused(local);
};

export const restoreFortressFrame = (local: FortressLocal): FortressLocal => ({
  ...local,
  awaitingPress: false,
  refusal: null,
});
