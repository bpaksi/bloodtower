import type { LoopDefinition } from "../../loop/types.ts";
import { poolGold, sheetGoldMap } from "../../rules/purse/index.ts";
import { flooredTrapHp } from "../../rules/trap/index.ts";
import { playPorts } from "../battle/ports.ts";
import { type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import { CORRUPTION_LOSS_LIMIT } from "../day/rules.ts";
import { commitLive, earnGold, loadLive, spendGold } from "../encounter/picks.ts";
import {
  carrierOf,
  type DungeonWait,
  dungeonCue,
  dungeonPrompt,
  dungeonWait,
  giveItem,
  heroesOf,
  readPrompt,
  setStoryFlag,
} from "../quest/dungeonKit.ts";
import { ensureQuests } from "../quest/store.ts";
import { recordOffer, shellState } from "../session/shellRef.ts";
import {
  type Altar,
  altarOf,
  openShrine,
  type ShrineRecord,
  shrineConfigOf,
  shrineDefOf,
  shrineRecordOf,
} from "./record.ts";

/*
 * The Shrine (MEC-031): a group offers at altars for blessings and chooses which flames to light. A
 * lit flame stays lit, and may close its rival for good (DEC-151). Everything an offering takes and
 * gives happens in the one last press, after the picks it needs. No offering fells a hero and there
 * is no battle, so a shrine is only ever done or left.
 */

export const SHRINE_LOOP_ID = "shrine";
export const SHRINE_ACTION = "shrine";
/** SND-063 Dungeon Shrine, on entry. */
export const SHRINE_SOUND_INDEX = 63;
/** A soft light as a flame lights. No drum turns. */
export const SHRINE_LIGHT_SEQUENCE = "slowFlareThenFade";

export type ShrineStep =
  | { kind: "altars" }
  /** Offer or Back: a flame cannot be put out. */
  | { kind: "confirm"; altarId: string }
  /** Who takes the offered corruption. */
  | { kind: "corrupt"; altarId: string }
  /** Who carries the blessing's item. */
  | { kind: "holder"; altarId: string; payer: string | null }
  | { kind: "beat"; altarId: string; wait: DungeonWait; waitDone: boolean }
  | { kind: "pick"; item: string };

export type ShrineOutcome = "done" | "left";

export type ShrineLocal = {
  groupId: string;
  questId: string;
  movesLeft: number;
  step: ShrineStep;
  serial: number;
  awaitingPress: boolean;
  outcome: ShrineOutcome | null;
  holder: string | null;
  refusal: string | null;
};

export type ShrineDone = {
  groupId: string;
  questId: string;
  outcome: ShrineOutcome;
  holder: string | null;
};

const REFUSED = "That press does not fit what the shrine is asking.";

export type AltarBlock = "gold" | "gold-unknown" | "hp-unknown" | "corruption" | "item" | null;

/** A hero may take the offered corruption only when it does not lose the game (DEC-676). */
export const canBeCorrupted = (play: PlayState, heroId: string): boolean =>
  heroSheet(ensureClock(play), heroId).corruptions < CORRUPTION_LOSS_LIMIT - 1;

/** Why the party cannot make an altar's offering now, or null when it can. */
export const altarBlock = (
  play: PlayState,
  heroIds: readonly string[],
  altar: Altar,
): AltarBlock => {
  const offering = altar.offering;
  if (offering.kind === "gold") {
    // No gold figure on any sheet is unknown, never zero.
    if (Object.keys(sheetGoldMap(play)).length === 0) return "gold-unknown";
    return poolGold(play) >= offering.amount ? null : "gold";
  }
  if (offering.kind === "hp") {
    return heroIds.every((id) => heroSheet(ensureClock(play), id).hp) ? null : "hp-unknown";
  }
  if (offering.kind === "corruption") {
    return heroIds.some((id) => canBeCorrupted(play, id)) ? null : "corruption";
  }
  if (offering.kind === "item") return carrierOf(play, heroIds, offering.item) ? null : "item";
  return null;
};

export type AltarState = "unlit" | "lit" | "closed";

export const altarState = (record: ShrineRecord, id: string): AltarState =>
  record.lit.includes(id) ? "lit" : record.closed.includes(id) ? "closed" : "unlit";

/** Every press the step takes, as verb and argument. */
export const shrinePressesOf = (
  play: PlayState,
  local: ShrineLocal,
  record: ShrineRecord,
  heroIds: readonly string[],
): { verb: string; arg?: string }[] => {
  const { step } = local;
  const config = shrineConfigOf(play, local.questId);
  const heroPresses = (verb: string, ids: readonly string[] = heroIds) =>
    ids.map((arg) => ({ verb, arg }));
  switch (step.kind) {
    case "altars":
      return [
        ...config.altars.flatMap((altar, at) =>
          altarState(record, altar.id) === "unlit" && altarBlock(play, heroIds, altar) === null
            ? [{ verb: "altar", arg: String(at) }]
            : [],
        ),
        { verb: "leave" },
      ];
    case "confirm":
      return [{ verb: "offer" }, { verb: "back" }];
    case "corrupt":
      return [
        ...heroPresses(
          "corrupt",
          heroIds.filter((id) => canBeCorrupted(play, id)),
        ),
        { verb: "back" },
      ];
    case "holder":
      return [...heroPresses("holder"), { verb: "back" }];
    case "pick":
      return heroPresses("pick");
    default:
      return [];
  }
};

const recordOf = (local: ShrineLocal): ShrineRecord => {
  const record = shrineRecordOf(playState(), local.questId);
  if (!record) throw new Error(`The shrine loop runs and ${local.questId} has no shrine.`);
  return record;
};

export const shrineOffers = (local: ShrineLocal): { promptId: string }[] => {
  const play = playState();
  return shrinePressesOf(play, local, recordOf(local), heroesOf(play, local.groupId)).map(
    ({ verb, arg }) => ({
      promptId: dungeonPrompt(SHRINE_LOOP_ID, local.groupId, local.serial, verb, arg),
    }),
  );
};

const toStep = (local: ShrineLocal, step: ShrineStep): ShrineLocal => ({
  ...local,
  step,
  serial: local.serial + 1,
  awaitingPress: false,
  refusal: null,
});

const finish = (
  local: ShrineLocal,
  outcome: ShrineOutcome,
  holder: string | null = null,
): ShrineLocal => ({ ...local, outcome, holder, awaitingPress: false, refusal: null });

/** Takes the offering. Every check is made before the first write. */
const pay = (local: ShrineLocal, altar: Altar, payer: string | null): void => {
  const play = playState();
  const heroIds = heroesOf(play, local.groupId);
  const offering = altar.offering;
  const store = ensureQuests(play);
  if (altarBlock(play, heroIds, altar) !== null) {
    throw new Error(`The party cannot make the offering of ${altar.id}.`);
  }
  if (offering.kind === "gold") {
    loadLive(play, local.groupId, local.movesLeft);
    spendGold(play, local.groupId, offering.amount);
    commitLive(play, local.groupId);
  } else if (offering.kind === "hp") {
    for (const id of heroIds) {
      const sheet = heroSheet(ensureClock(play), id);
      const hp = sheet.hp!;
      // DEC-714: an offering never takes a hero below 1.
      setHeroSheet(play, id, {
        ...sheet,
        hp: { hp: flooredTrapHp(hp.hp, offering.amount), max: hp.max },
      });
    }
  } else if (offering.kind === "corruption") {
    if (!payer || !canBeCorrupted(play, payer)) {
      throw new Error(`No hero can take the corruption of ${altar.id}.`);
    }
    playPorts(play, `${shellState().seed}:shrine:${local.questId}:${altar.id}`).corrupt?.(payer);
  } else if (offering.kind === "item") {
    const heroId = carrierOf(play, heroIds, offering.item)!;
    const held = [...(store.items[heroId] ?? [])];
    held.splice(held.indexOf(offering.item), 1);
    store.items[heroId] = held;
  } else {
    setStoryFlag(offering.flag);
  }
  store.log.push(`offering:${altar.id}:${offering.kind}`);
};

/** The blessing, the flame, its flag and the rival it closes. */
const bless = (local: ShrineLocal, altar: Altar, holder: string | null): void => {
  const play = playState();
  const blessing = altar.blessing;
  if (blessing.kind === "gold") {
    loadLive(play, local.groupId, local.movesLeft);
    earnGold(play, local.groupId, blessing.amount);
    commitLive(play, local.groupId);
  } else if (blessing.kind === "heal-full") {
    for (const id of heroesOf(play, local.groupId)) {
      const sheet = heroSheet(ensureClock(play), id);
      // Unknown hit points stay unknown.
      if (sheet.hp)
        setHeroSheet(play, id, { ...sheet, hp: { hp: sheet.hp.max, max: sheet.hp.max } });
    }
  } else {
    if (!holder) throw new Error(`The blessing of ${altar.id} needs a hero to carry it.`);
    giveItem(holder, blessing.item);
  }
  const record = recordOf(local);
  const { altars } = shrineConfigOf(play, local.questId);
  record.lit.push(altar.id);
  record.given.push(`${altar.id}:${altar.offering.kind}`);
  for (const other of altars) {
    const rivals = altar.rival === other.id || other.rival === altar.id;
    if (rivals && !record.lit.includes(other.id) && !record.closed.includes(other.id)) {
      record.closed.push(other.id);
    }
  }
  setStoryFlag(altar.flag);
};

/** Pays and blesses in one press, then the flame catches. */
const offer = (
  local: ShrineLocal,
  altarId: string,
  payer: string | null,
  holder: string | null,
): ShrineLocal => {
  const altar = altarOf(shrineConfigOf(playState(), local.questId), altarId);
  pay(local, altar, payer);
  bless(local, altar, holder);
  dungeonCue("lighting.sequence", { sequence: SHRINE_LIGHT_SEQUENCE });
  const serial = local.serial + 1;
  return toStep(local, {
    kind: "beat",
    altarId,
    wait: dungeonWait(SHRINE_LOOP_ID, local.groupId, serial),
    waitDone: false,
  });
};

/** What the offering at this altar still needs picked before it is made. */
const nextPick = (local: ShrineLocal, altarId: string, payer: string | null): ShrineLocal => {
  const altar = altarOf(shrineConfigOf(playState(), local.questId), altarId);
  if (altar.offering.kind === "corruption" && payer === null) {
    return toStep(local, { kind: "corrupt", altarId });
  }
  if (altar.blessing.kind === "item") return toStep(local, { kind: "holder", altarId, payer });
  return offer(local, altarId, payer, null);
};

/** The limit is lit: the quest's own item, if it has one, then done. */
const afterFlame = (local: ShrineLocal): ShrineLocal => {
  const play = playState();
  if (recordOf(local).lit.length < shrineConfigOf(play, local.questId).flames) {
    return toStep(local, { kind: "altars" });
  }
  const item = shrineDefOf(play, local.questId).item;
  return item ? toStep(local, { kind: "pick", item }) : finish(local, "done");
};

export const shrineLoop: LoopDefinition<ShrineLocal, ShrineDone> = {
  id: SHRINE_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "shrine")
      throw new Error("The Shrine needs childInput from the encounter.");
    play.childInput = null;
    openShrine(play, input.questId);
    dungeonCue("sound.play-stateful", { soundIndex: SHRINE_SOUND_INDEX });
    return {
      groupId: input.groupId,
      questId: input.questId,
      movesLeft: input.movesLeft,
      step: { kind: "altars" },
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
      current = afterFlame(current);
    }
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress) return { local: current, passComplete: false };
    for (const { promptId } of shrineOffers(current)) {
      ctx.offerPrompt(promptId, SHRINE_ACTION);
      recordOffer(promptId, SHRINE_ACTION);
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
export const handleShrinePress = (local: ShrineLocal, promptId: string): ShrineLocal => {
  const refused: ShrineLocal = { ...local, awaitingPress: false, refusal: REFUSED };
  if (!shrineOffers(local).some((row) => row.promptId === promptId)) return refused;
  const { verb, arg } = readPrompt(promptId);
  const { step } = local;
  if (verb === "leave") return finish(local, "left");
  if (verb === "altar" && arg) {
    const { altars } = shrineConfigOf(playState(), local.questId);
    return toStep(local, { kind: "confirm", altarId: altars[Number(arg)]!.id });
  }
  if (verb === "back") return toStep(local, { kind: "altars" });
  if (verb === "offer" && step.kind === "confirm") return nextPick(local, step.altarId, null);
  if (verb === "corrupt" && step.kind === "corrupt" && arg) {
    return nextPick(local, step.altarId, arg);
  }
  if (verb === "holder" && step.kind === "holder" && arg) {
    return offer(local, step.altarId, step.payer, arg);
  }
  if (verb === "pick" && step.kind === "pick" && arg) {
    giveItem(arg, step.item);
    return finish(local, "done", arg);
  }
  return refused;
};

export const restoreShrineFrame = (local: ShrineLocal): ShrineLocal => ({
  ...local,
  awaitingPress: false,
  refusal: null,
});
