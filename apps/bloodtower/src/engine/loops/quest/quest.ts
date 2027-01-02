import type { DungeonOutcome } from "@dark-tower/pack-core";
import { gainCorruption } from "../../rules/corruption/index.ts";
import { itemNameIn } from "../../views/questItems.ts";
import { tryChapters } from "../chapter/chapters.ts";
import { piecesAfterQuest } from "../chapter/pieces.ts";
import { groupById, type PlayState } from "../chapter/playState.ts";
import { isGameLost, markQuestWon } from "../day/clock.ts";
import { earnGold, ensurePicks, presentGold, spendGold } from "../encounter/picks.ts";
import { eventTuningFrom } from "../event/rules.ts";
import { type PlainScene, type SceneOption, visibleOptions } from "../scene/scene.ts";
import { onQuestCompletedForWarden } from "../warden/state.ts";
import { DUNGEON_LOOPS, type DungeonLoop } from "./dungeon.ts";
import { ensureQuests, type QuestDef, type QuestProgress, type QuestStore } from "./store.ts";

/*
 * The board waits during a quest (DEC-084): nothing here touches the day clock except the
 * won-quest mark at the end (DEC-699).
 */

export type QuestRefusal =
  | "unknown-group"
  | "no-heroes"
  | "unknown-quest"
  | "already-done"
  | "not-offered"
  | "disabled"
  | "not-chosen"
  | "nothing-to-pick"
  | "not-pickable";

export type OptionView = {
  id: string;
  label: string;
  disabled: boolean;
  fight?: boolean;
  /** Why a disabled option is closed, when it is for a story item (DEC-674). */
  reason?: string;
};

export type Pending = { kind: "corruption" | "item"; heroes: string[] };

/** The battle the taken option waits on; each part absent means the chapter's own foe. */
export type QuestBattle = { foeLevel?: number; wounds?: number };

export type QuestView = {
  questId: string;
  options: OptionView[];
  /** A hero the group must pick before the quest goes on. */
  pending: Pending | null;
  /** Set while the taken option's battle is not yet won (MEC-077 .3, .4). */
  battle?: QuestBattle;
  done: boolean;
  /** The option just taken left the quest open (DEC-838): the turn ends, nothing is paid. */
  left?: boolean;
};

export type QuestResult = { ok: true; view: QuestView } | { ok: false; reason: QuestRefusal };

const defOf = (store: QuestStore, questId: string): QuestDef | undefined =>
  store.defs.find((d) => d.id === questId);

const presentHeroes = (play: PlayState, groupId: string): string[] =>
  groupById(play, groupId)?.heroIds ?? [];

const optionOf = (scene: PlainScene, optionId: string | null): SceneOption | undefined =>
  scene.options.find((o) => o.id === optionId);

const holdsItem = (store: QuestStore, heroes: string[], item: string): boolean =>
  heroes.some((hero) => store.items[hero]?.includes(item));

/** Gold an option asks for before it can run (not the toll: a short purse still pays it). */
const goldNeeded = (option: SceneOption): number => {
  const cost = option.cost?.kind === "gold" ? option.cost.amount : 0;
  const spend = option.effects.reduce(
    (sum, e) => (e.kind === "gold" && e.amount < 0 ? sum - e.amount : sum),
    0,
  );
  return cost + spend;
};

const isDisabled = (
  play: PlayState,
  store: QuestStore,
  groupId: string,
  option: SceneOption,
): boolean => {
  if (option.needsItem && !holdsItem(store, presentHeroes(play, groupId), option.needsItem)) {
    return true;
  }
  return goldNeeded(option) > (ensurePicks(play).purse[groupId] ?? 0);
};

/** `needs the Warden's Signet`: the line under an option whose story item the group lacks. */
const missingItemReason = (
  play: PlayState,
  store: QuestStore,
  groupId: string,
  option: SceneOption,
): string | null => {
  if (!option.needsItem || holdsItem(store, presentHeroes(play, groupId), option.needsItem)) {
    return null;
  }
  return `needs ${itemNameIn(store.itemNames, option.needsItem).replace(/^The /, "the ")}`;
};

const pendingOf = (store: QuestStore, def: QuestDef, heroes: string[]): Pending | null => {
  const progress = store.progress[def.id];
  const option = optionOf(def.scene, progress?.optionId ?? null);
  if (!progress || !option) return null;
  if (!progress.costPaid) return { kind: "corruption", heroes };
  const effect = option.effects[progress.next];
  if (effect?.kind === "item") return { kind: "item", heroes };
  return null;
};

/** The options the group sees now: `fight_enabled` decides whether a battle option shows. */
export const offeredOptions = (play: PlayState, scene: PlainScene): SceneOption[] =>
  visibleOptions(scene, eventTuningFrom(play.content.tuning).fightEnabled);

const battleOf = (def: QuestDef, progress: QuestProgress | undefined): QuestBattle | null => {
  const option = optionOf(def.scene, progress?.optionId ?? null);
  if (!progress || !option?.battle || !progress.costPaid || progress.won) return null;
  if (progress.foe) return { foeLevel: progress.foe.level, wounds: progress.foe.wounds };
  return option.foeLevel === undefined ? {} : { foeLevel: option.foeLevel };
};

const viewOf = (play: PlayState, groupId: string, def: QuestDef): QuestView => {
  const store = ensureQuests(play);
  const battle = battleOf(def, store.progress[def.id]);
  return {
    questId: def.id,
    options: offeredOptions(play, def.scene).map((o) => {
      const reason = o.battle ? null : missingItemReason(play, store, groupId, o);
      return {
        id: o.id,
        label: o.label,
        // Fight is never disabled (Q-C4-02).
        disabled: !o.battle && isDisabled(play, store, groupId, o),
        ...(o.battle ? { fight: true } : {}),
        ...(reason ? { reason } : {}),
      };
    }),
    pending: pendingOf(store, def, presentHeroes(play, groupId)),
    ...(battle ? { battle } : {}),
    done: store.done.includes(def.id),
  };
};

/**
 * The dungeon loop a quest is played in, or null for a plain scene. A saved dungeon quest whose
 * type has no loop here, and no scene to fall back on, throws rather than doing nothing.
 */
export const dungeonAt = (play: PlayState, questId: string): DungeonLoop | null => {
  const store = ensureQuests(play);
  const def = store.dungeonDefs?.find((row) => row.id === questId);
  if (!def) return null;
  const loop = DUNGEON_LOOPS[def.type];
  if (loop) return loop;
  if (defOf(store, questId)) return null;
  throw new Error(`Quest ${questId} is a ${def.type}, and no dungeon loop plays that type.`);
};

/**
 * What the story remembers when a quest ends this way, in the pack's order. It changes the store in
 * the same engine step as the outcome, so a Continue never runs it again (DEC-675). A lost game
 * remembers nothing.
 */
export const applyDungeonEffects = (
  play: PlayState,
  questId: string,
  outcome: DungeonOutcome,
): void => {
  if (isGameLost(play)) return;
  const store = ensureQuests(play);
  for (const effect of store.dungeonEffects?.[questId]?.[outcome] ?? []) {
    if (effect.kind === "set-flag") {
      if (!store.flags.includes(effect.flag)) store.flags.push(effect.flag);
      store.log.push(`flag:${effect.flag}`);
    } else if (effect.kind === "clear-flag") {
      store.flags = store.flags.filter((flag) => flag !== effect.flag);
      store.log.push(`clear-flag:${effect.flag}`);
    } else if (effect.kind === "add-counter") {
      const total = (store.counters?.[effect.counter] ?? 0) + effect.amount;
      store.counters = { ...store.counters, [effect.counter]: total };
      store.log.push(`counter:${effect.counter}:${effect.amount}`);
    } else {
      if (!store.leads?.includes(effect.lead)) {
        store.leads = [...(store.leads ?? []), effect.lead];
      }
      store.log.push(`lead:${effect.lead}`);
    }
  }
};

/** A won quest, a plain scene's or a dungeon's: the group is paid once and the quest is done. */
export const completeQuest = (play: PlayState, groupId: string, questId: string): void => {
  const store = ensureQuests(play);
  if (store.done.includes(questId)) return;
  // DEC-827 (over DEC-700's 5 a hero): a won quest pays the group 10 gold, whatever its size.
  earnGold(play, groupId, store.tuning.questGold);
  store.done.push(questId);
  delete store.progress[questId];
  applyDungeonEffects(play, questId, "done");
  markQuestWon(play);
  const chapters = tryChapters(play);
  if (chapters) piecesAfterQuest(play, chapters, questId);
  onQuestCompletedForWarden(play, questId);
};

/**
 * Applies effects in order until one needs a pick or the list ends; then the quest is done.
 * True when a `leave` effect left the quest open instead (DEC-838).
 */
const runEffects = (play: PlayState, groupId: string, def: QuestDef): boolean => {
  const store = ensureQuests(play);
  const progress = store.progress[def.id];
  const option = optionOf(def.scene, progress?.optionId ?? null);
  if (!progress || !option) return false;
  // An option with a battle must win it before its effects apply (MEC-077 .6).
  if (option.battle && !progress.won) return false;
  const picks = ensurePicks(play);
  while (progress.next < option.effects.length) {
    const effect = option.effects[progress.next];
    if (!effect || effect.kind === "item") return false;
    if (effect.kind === "leave") {
      delete store.progress[def.id];
      store.log.push(`leave:${def.id}`);
      applyDungeonEffects(play, def.id, "left");
      return true;
    }
    if (effect.kind === "gold") {
      // A gain goes to the heroes present; a spend is a priced choice the pool pays (DEC-944, DEC-911).
      if (effect.amount >= 0) earnGold(play, groupId, effect.amount);
      else spendGold(play, groupId, Math.min(-effect.amount, picks.purse[groupId] ?? 0));
      store.log.push(`gold:${effect.amount}`);
    } else if (effect.kind === "heal-full") {
      for (const hero of presentHeroes(play, groupId)) {
        // An unknown hit-point total is left alone, never read as zero.
        const hp = picks.hp[hero];
        if (hp) hp.hp = hp.max;
      }
      store.log.push("heal-full");
    } else {
      if (!store.flags.includes(effect.flag)) store.flags.push(effect.flag);
      store.log.push(`flag:${effect.flag}`);
    }
    progress.next += 1;
  }
  completeQuest(play, groupId, def.id);
  return false;
};

const payCost = (play: PlayState, groupId: string, option: SceneOption): boolean => {
  const store = ensureQuests(play);
  const picks = ensurePicks(play);
  const heroes = presentHeroes(play, groupId);
  const cost = option.cost;
  if (!cost) return true;
  const cutHitPoints = (amount: number): void => {
    for (const hero of heroes) {
      const hp = picks.hp[hero];
      // DEC-714: stop at 1. An unknown hit-point total is left alone, never read as zero.
      if (hp) hp.hp = Math.max(Math.min(hp.hp, 1), hp.hp - amount);
    }
  };
  if (cost.kind === "gold") {
    spendGold(play, groupId, cost.amount);
    store.log.push(`cost-gold:${cost.amount}`);
  } else if (cost.kind === "hp") {
    cutHitPoints(cost.amount);
    store.log.push(`cost-hp:${cost.amount}`);
  } else if (cost.kind === "toll") {
    // DEC-944: the toll stays with the heroes present (Q-C3-22): their own gold pays it, or all of it
    // goes and each loses hit points. The pool's other heroes are never asked.
    const purse = presentGold(play, groupId);
    const toll = store.tuning.tollGold;
    if (purse >= toll) {
      spendGold(play, groupId, toll);
    } else {
      spendGold(play, groupId, purse);
      cutHitPoints(store.tuning.tollHitPoints);
    }
    store.log.push("cost-toll");
  } else {
    return false;
  }
  return true;
};

/** Enter the quest at the group's space or by id. Progress from an earlier visit resumes. */
export const beginQuest = (play: PlayState, groupId: string, questId: string): QuestResult => {
  if (!groupById(play, groupId)) return { ok: false, reason: "unknown-group" };
  // DEC-957: a group with no hero present takes no quest, whoever calls.
  if (presentHeroes(play, groupId).length === 0) return { ok: false, reason: "no-heroes" };
  const store = ensureQuests(play);
  const def = defOf(store, questId);
  if (!def) return { ok: false, reason: "unknown-quest" };
  if (store.done.includes(questId)) return { ok: false, reason: "already-done" };
  store.progress[questId] ??= { optionId: null, costPaid: false, next: 0 };
  return { ok: true, view: viewOf(play, groupId, def) };
};

/** The group takes an option. A corruption cost or an item then waits for a hero pick. */
export const chooseOption = (
  play: PlayState,
  groupId: string,
  questId: string,
  optionId: string,
): QuestResult => {
  if (!groupById(play, groupId)) return { ok: false, reason: "unknown-group" };
  if (presentHeroes(play, groupId).length === 0) return { ok: false, reason: "no-heroes" };
  const store = ensureQuests(play);
  const def = defOf(store, questId);
  const progress = store.progress[questId];
  if (!def || !progress) return { ok: false, reason: "unknown-quest" };
  const option = offeredOptions(play, def.scene).find((o) => o.id === optionId);
  if (!option) return { ok: false, reason: "not-offered" };
  if (progress.optionId) return { ok: false, reason: "not-offered" };
  if (!option.battle && isDisabled(play, store, groupId, option)) {
    return { ok: false, reason: "disabled" };
  }
  progress.optionId = option.id;
  progress.costPaid = payCost(play, groupId, option);
  const left = progress.costPaid && runEffects(play, groupId, def);
  return { ok: true, view: { ...viewOf(play, groupId, def), ...(left ? { left } : {}) } };
};

/** The hero the group picked takes the corruption (DEC-693) or the item (DEC-653). */
export const pickHero = (
  play: PlayState,
  groupId: string,
  questId: string,
  heroId: string,
  seed: string,
): QuestResult => {
  if (!groupById(play, groupId)) return { ok: false, reason: "unknown-group" };
  const store = ensureQuests(play);
  const def = defOf(store, questId);
  const progress = store.progress[questId];
  if (!def || !progress) return { ok: false, reason: "unknown-quest" };
  const option = optionOf(def.scene, progress.optionId);
  if (!option) return { ok: false, reason: "not-chosen" };
  const pending = pendingOf(store, def, presentHeroes(play, groupId));
  if (!pending) return { ok: false, reason: "nothing-to-pick" };
  if (!pending.heroes.includes(heroId)) return { ok: false, reason: "not-pickable" };
  if (pending.kind === "corruption") {
    const gained = gainCorruption(play, seed, heroId);
    progress.costPaid = true;
    store.log.push(`cost-corruption:${heroId}:${gained.id}`);
    // DEC-676: the third corruption loses at once. No later effect, reward or drop runs.
    if (gained.lost) return { ok: true, view: viewOf(play, groupId, def) };
  } else {
    const effect = option.effects[progress.next];
    if (effect?.kind !== "item") return { ok: false, reason: "nothing-to-pick" };
    store.items[heroId] = [...(store.items[heroId] ?? []), effect.item];
    store.log.push(`item:${effect.item}:${heroId}`);
    progress.next += 1;
  }
  runEffects(play, groupId, def);
  return { ok: true, view: viewOf(play, groupId, def) };
};

/**
 * The taken option's battle ended (MEC-077 .5). Won: its effects apply, once. A retreat or a fall
 * keeps the option and the standing foe with the quest, so the next pick resumes the battle
 * (DEC-685, DEC-151). A retreat is the quest left; a fall is the quest failed (MEC-037).
 */
export const endQuestBattle = (
  play: PlayState,
  groupId: string,
  questId: string,
  end: { won: true } | { won: false; fallen?: boolean; foe: { level: number; wounds: number } },
): QuestResult => {
  if (!groupById(play, groupId)) return { ok: false, reason: "unknown-group" };
  const store = ensureQuests(play);
  const def = defOf(store, questId);
  const progress = store.progress[questId];
  if (!def || !progress) return { ok: false, reason: "unknown-quest" };
  if (!battleOf(def, progress)) return { ok: false, reason: "not-chosen" };
  if (end.won) {
    progress.won = true;
    delete progress.foe;
    store.log.push(`battle-won:${questId}`);
    runEffects(play, groupId, def);
  } else {
    progress.foe = { ...end.foe };
    store.log.push(`battle-left:${questId}`);
    applyDungeonEffects(play, questId, end.fallen ? "failed" : "left");
  }
  return { ok: true, view: viewOf(play, groupId, def) };
};

/** Leave mid-quest: progress stays where it is. The board never moved (DEC-084). */
export const leaveQuest = (play: PlayState, questId: string): boolean => {
  if (!ensureQuests(play).progress[questId]) return false;
  applyDungeonEffects(play, questId, "left");
  return true;
};

/** The quest marker at a space, if it is still open. */
export const openQuestAt = (play: PlayState, spaceId: string): string | null => {
  const store = ensureQuests(play);
  const id = store.bySpace[spaceId];
  return id && !store.done.includes(id) ? id : null;
};
