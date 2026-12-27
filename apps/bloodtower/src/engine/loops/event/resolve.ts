import { eventRng } from "@dark-tower/rng";
import {
  type GoldMap,
  gainPresent,
  payPool,
  poolSides,
  poolTotal,
} from "../../rules/purse/index.ts";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import { groupById } from "../chapter/playState.ts";
import { availableDetours } from "../chapter/route.ts";
import { ensureClock, heroSheet, setHeroSheet } from "../day/clock.ts";
import { tryShellState } from "../session/shellRef.ts";
import type { EventTuning } from "./rules.ts";
import {
  type EventOption,
  type EventResult,
  eventState,
  HAZARD_COUNTER,
  type HeroLedger,
  type OpenEvent,
  type OptionId,
} from "./state.ts";

const openEventOf = (play: PlayState): OpenEvent => {
  const open = eventState(play).open;
  if (open?.status !== "open") throw new Error("No event is open.");
  return open;
};

const presentHeroes = (play: PlayState, event: OpenEvent): [string, HeroLedger][] => {
  const group = groupById(play, event.groupId);
  if (!group) throw new Error(`Unknown group ${event.groupId}.`);
  const state = eventState(play);
  return group.heroIds.map((id) => {
    const ledger = state.heroes[id];
    if (!ledger) throw new Error(`Hit points and gold for ${id} are unknown.`);
    return [id, ledger];
  });
};

/** The pool: the present heroes' gold on the ledger plus every other seated hero's sheet gold (DEC-911, DEC-944). */
export const purseOf = (play: PlayState, groupId: string): number => {
  const group = groupById(play, groupId);
  if (!group) throw new Error(`Unknown group ${groupId}.`);
  const heroes = eventState(play).heroes;
  const present = group.heroIds.reduce((sum, id) => {
    const ledger = heroes[id];
    if (!ledger) throw new Error(`Hit points and gold for ${id} are unknown.`);
    return sum + (ledger.gold ?? 0);
  }, 0);
  const clock = ensureClock(play);
  const absent = poolSides(play, groupId).absent.reduce(
    (sum, id) => sum + (heroSheet(clock, id).gold ?? 0),
    0,
  );
  return present + absent;
};

/** True when every present hero's gold is known, so a pay-off can be checked (never as zero). */
export const purseKnown = (play: PlayState, groupId: string): boolean => {
  const group = groupById(play, groupId);
  const heroes = eventState(play).heroes;
  return Boolean(group?.heroIds.every((id) => heroes[id] && heroes[id].gold !== null));
};

/**
 * A gain goes to the heroes present, equal shares, each odd coin to a hero holding the least (DEC-178,
 * DEC-646). A hero whose gold is unknown stays unknown: their part is not written.
 */
const earn = (heroes: [string, HeroLedger][], amount: number): void => {
  const held: GoldMap = Object.fromEntries(heroes.map(([id, h]) => [id, h.gold ?? 0]));
  const next = gainPresent(
    held,
    heroes.map(([id]) => id),
    amount,
  );
  for (const [id, hero] of heroes) if (hero.gold !== null) hero.gold = next[id] ?? hero.gold;
};

/**
 * A cost is a priced choice the pool pays (DEC-911, DEC-944): the heroes present first, in DEC-911's
 * order; the heroes elsewhere only for what the present heroes together lack. The present part is
 * written on the ledger (`commitLedger` carries it to the sheets); the absent part goes straight to
 * their sheets, which `commitLedger` never touches.
 */
const spend = (
  play: PlayState,
  groupId: string,
  heroes: [string, HeroLedger][],
  amount: number,
) => {
  const clock = ensureClock(play);
  const sides = poolSides(play, groupId);
  const presentGold: GoldMap = {};
  for (const [id, hero] of heroes) if (hero.gold !== null) presentGold[id] = hero.gold;
  const absentGold: GoldMap = {};
  for (const id of sides.absent) {
    const gold = heroSheet(clock, id).gold;
    if (gold !== undefined) absentGold[id] = gold;
  }
  const before = { ...presentGold, ...absentGold };
  if (poolTotal(before) < amount) throw new Error("The purse is short.");
  const paid = payPool(
    before,
    sides.present.filter((id) => id in presentGold),
    sides.absent.filter((id) => id in absentGold),
    amount,
  );
  for (const [id, hero] of heroes) if (hero.gold !== null) hero.gold = paid.gold[id] ?? hero.gold;
  for (const id of sides.absent) {
    const gold = paid.gold[id];
    if (gold !== undefined && gold !== absentGold[id]) {
      setHeroSheet(play, id, { ...heroSheet(clock, id), gold });
    }
  }
};

/** No event can lose the game by itself: hit points never drop below `minimum` here (MEC-013). */
const hurt = (heroes: [string, HeroLedger][], delta: number, minimum: number): void => {
  for (const [, hero] of heroes) {
    // A hero whose hit points the game does not know is left as it is: never changed from 0.
    if (hero.hitPoints === null) continue;
    hero.hitPoints = Math.max(Math.min(hero.hitPoints, minimum), hero.hitPoints + delta);
  }
};

/** The present hero whose class counters this hazard, or null (DEC-027). A class is never spent. */
const counterHero = (play: PlayState, event: OpenEvent): string | null => {
  if (!event.hazard) return null;
  const counter = HAZARD_COUNTER[event.hazard];
  if (counter === null) return null;
  return presentHeroes(play, event).find(([, h]) => h.role === counter)?.[0] ?? null;
};

const counterHeld = (play: PlayState, event: OpenEvent): boolean =>
  counterHero(play, event) !== null;

/** The choices the present heroes see now. Empty when the event needs no choice. */
export const eventOptions = (play: PlayState, tuning: EventTuning): EventOption[] => {
  const event = openEventOf(play);
  if (event.type === "foes" || event.type === "disaster") {
    const purse = purseOf(play, event.groupId);
    const options: EventOption[] = [];
    // Fight stays hidden until C4 flips `fight_enabled` (Q-C3-02).
    if (tuning.fightEnabled) options.push({ id: "fight", enabled: true });
    options.push({ id: "go-around", enabled: true });
    options.push({
      id: "pay-off",
      enabled: purseKnown(play, event.groupId) && purse >= tuning.payOff,
    });
    return options;
  }
  if (event.hazard && !counterHeld(play, event)) {
    return [
      { id: "hit-points", enabled: true },
      { id: "lose-turn", enabled: true },
    ];
  }
  return [];
};

const done = (event: OpenEvent, line: string, result: EventResult): void => {
  event.log.push(line);
  event.status = "resolved";
  event.result = result;
};

/** Default 1.0 Ruined Keep rumour copy (#1147, DEC-974) used when pack.json omits `rumours`. */
export const DEFAULT_RUINED_KEEP_RUMOURS = {
  detours: {
    shrine:
      "A pilgrim whispers of a cracked shrine at Greater Tombstones — full healing there, or a blade sworn against the Warden.",
    "last-stand":
      "Riders speak of the Warden's sworn guard massing on the Grass Sea. Break them before the Tower, if you dare.",
  } as Record<string, string>,
  fallback: "A stranger leans close, then shakes their head. The roads hold no fresh word.",
} as const;

const resolveRumour = (
  play: PlayState,
  event: OpenEvent,
): { kind: "rumour"; detourId?: string | null; line?: string | null } => {
  const hasRoute = Boolean(tryChapters(play)?.plan.route);
  const packRumours = play.content.rumours;
  if (!hasRoute && !packRumours) return { kind: "rumour" };

  const open = availableDetours(play);
  if (open.length === 0) {
    const fallback = packRumours?.fallback ?? DEFAULT_RUINED_KEEP_RUMOURS.fallback;
    return { kind: "rumour", detourId: null, line: fallback };
  }
  const seed = tryShellState()?.seed ?? "rumour";
  const rng = eventRng(`${seed}:rumour:${event.day}:${event.groupId}`, 0);
  const chosen = open.length === 1 ? open[0] : rng.pick(open);
  if (!chosen) {
    return {
      kind: "rumour",
      detourId: null,
      line: packRumours?.fallback ?? DEFAULT_RUINED_KEEP_RUMOURS.fallback,
    };
  }
  const line =
    packRumours?.detours?.[chosen.id] ??
    DEFAULT_RUINED_KEEP_RUMOURS.detours[chosen.id] ??
    packRumours?.fallback ??
    DEFAULT_RUINED_KEEP_RUMOURS.fallback;
  return { kind: "rumour", detourId: chosen.id, line };
};

/** Resolves an event that needs no choice: quiet, windfall, rumour, or a countered hazard. */
export const settleEvent = (play: PlayState, tuning: EventTuning): OpenEvent => {
  const event = openEventOf(play);
  if (eventOptions(play, tuning).length > 0) throw new Error("This event needs a choice.");
  if (event.type === "windfall") {
    earn(presentHeroes(play, event), tuning.windfallGold);
    done(event, `windfall ${tuning.windfallGold} gold`, {
      kind: "windfall",
      gold: tuning.windfallGold,
    });
  } else if (event.hazard) {
    const saver = counterHero(play, event);
    if (saver === null) throw new Error("A hazard with no counter needs a choice.");
    done(event, "cancelled by counter", { kind: "saved", counterHeroId: saver });
  } else if (event.offer === "rumour") {
    const rumour = resolveRumour(play, event);
    done(event, rumour.detourId ? `rumour:${rumour.detourId}` : "rumour", rumour);
  } else {
    done(event, event.offer ?? "quiet", { kind: "quiet" });
  }
  return event;
};

/** The present heroes pick one option. A disabled or unoffered option is refused. */
export const chooseOption = (play: PlayState, tuning: EventTuning, id: OptionId): OpenEvent => {
  const event = openEventOf(play);
  const option = eventOptions(play, tuning).find((o) => o.id === id);
  if (!option) throw new Error(`The event does not offer ${id}.`);
  if (!option.enabled) throw new Error(`${id} is not available.`);
  const heroes = presentHeroes(play, event);
  switch (id) {
    case "hit-points":
      hurt(heroes, tuning.hazardHitPoints, 1);
      done(event, "hazard cost: hit points", {
        kind: "hit-points",
        amount: tuning.hazardHitPoints,
      });
      break;
    case "lose-turn":
      eventState(play).lostTurns.push(event.groupId);
      done(event, "hazard cost: lost turn", { kind: "lose-turn" });
      break;
    case "go-around":
      hurt(heroes, tuning.goAroundHitPoints, tuning.goAroundMinimum);
      done(event, "went around", { kind: "went-around", amount: tuning.goAroundHitPoints });
      break;
    case "pay-off":
      spend(play, event.groupId, heroes, tuning.payOff);
      done(event, `paid ${tuning.payOff} gold`, { kind: "paid", gold: tuning.payOff });
      break;
    case "fight":
      // The battle loop is C4's; the event waits for it.
      event.status = "battle";
      event.log.push("fight");
      break;
  }
  return event;
};

/** True when a present hero is down; an event alone must never cause it (MEC-013). */
export const groupLost = (play: PlayState, groupId: string): boolean => {
  const group = groupById(play, groupId);
  const heroes = eventState(play).heroes;
  return Boolean(group?.heroIds.some((id) => (heroes[id]?.hitPoints ?? 1) < 1));
};
