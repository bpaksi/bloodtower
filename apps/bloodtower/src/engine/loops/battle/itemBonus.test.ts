import { describe, expect, it } from "vitest";
import { project } from "../../views/project.ts";
import { openDayWait } from "../day/wait.ts";
import {
  buildingOf,
  offer,
  offers,
  pressOn,
  reachEvent,
  reachQuest,
  step,
} from "../event/fightKit.ts";
import { configureQuests, ensureQuests, heroItems } from "../quest/store.ts";
import type { ShellState } from "../session/state.ts";
import { projectShellView } from "../session/view.ts";
import type { BattleLocal } from "./play.ts";

/* #650 item 6: Tomas's Map (DEC-461, DEC-484) and the oath-blade (DEC-673) in battle. */

const BONUSES = {
  "tomas-map": { use: "spend", wild: 5 },
  "oath-blade": { use: "passive", wild: 3, against: "warden" },
} as const;

const give = (state: ShellState, heroId: string, item: string): ShellState => {
  if (!state.play) throw new Error("No play state.");
  configureQuests(state.play, { itemBonuses: { ...BONUSES } });
  ensureQuests(state.play).items[heroId] = [item];
  return state;
};

const battle = (state: ShellState) => {
  const frame = state.loops.stack.find((row) => row.loopId === "battle");
  if (!frame) throw new Error("No battle on the stack.");
  return (frame.local as BattleLocal).battle;
};

const strengthOfRound = (state: ShellState): number => {
  const row = battle(state).log.find((entry) => entry.kind === "round.result");
  if (!row) throw new Error("No round result.");
  return Number(row.data.strength);
};

/** The Ambush's Fight, five wounds so one won round does not end the battle. */
const questFight = (item: string, markers = "~test-battle:wounds=30+rolls=w+step=no") => {
  const state = give(reachQuest("ambush", markers), "hero-b", item);
  return pressOn(pressOn(state, "--qopt--fight"), "--r0--fight");
};

const lastStrength = (state: ShellState): number => {
  const row = battle(state).log.findLast((entry) => entry.kind === "round.result");
  if (!row) throw new Error("No round result.");
  return Number(row.data.strength);
};

/** Ends the round's result beats, then takes the next round's Fight. */
const pastBeats = (state: ShellState): ShellState => {
  let next = state;
  for (let guard = 0; guard < 8; guard += 1) {
    const wait = openDayWait(next.loops.stack);
    if (!wait) return pressOn(next, "--r1--fight");
    next = step(next, { kind: "wait-end", v: 1, waitId: wait.id, cause: "timeout" });
  }
  throw new Error("The round's beats never ended.");
};

const attack = (state: ShellState, ...heroes: string[]) =>
  heroes.reduce(
    (next, heroId) => pressOn(next, `battle-act--${heroId}--r1--attack`, heroId),
    state,
  );

describe("Tomas's Map in a quest battle round (DEC-461)", () => {
  it("is a Spend button on the holder's iPad only", () => {
    const state = questFight("tomas-map");
    const spend = offer(state, "--r1--spend-tomas-map");
    expect(spend.promptId).toBe("battle-act--hero-b--r1--spend-tomas-map");
    // The first battle's hint holds every button until it ends.
    const shown = projectShellView({ ...state, hint: null });
    const label = project(shown, {
      kind: "device",
      deviceId: state.holdings["hero-b"] ?? "",
    }).actions.find((row) => row.promptId === spend.promptId)?.label;
    expect(label).toBe("Spend Tomas's Map");
    expect(offers(state).filter((row) => row.promptId.includes("--spend-"))).toHaveLength(1);
  });

  it("adds 5 Wild for the round, costs the spender their own fight number, and is used up", () => {
    let state = questFight("tomas-map");
    state = pressOn(state, "battle-act--hero-b--r1--spend-tomas-map", "hero-b");
    state = attack(state, "hero-a", "hero-c", "hero-d");
    // Three attackers at fight 2, plus the Map's 5; hero B's own 2 is out (DEC-484).
    expect(strengthOfRound(state)).toBe(3 * 2 + 5);
    expect(heroItems(state.play as never, "hero-b")).toEqual([]);
    expect(battle(state).heroes.find((h) => h.id === "hero-b")?.spendable).toEqual([]);
  });

  it("C4/10 EV-24, EV-25: gives nothing the next round and is not offered again", () => {
    let state = questFight("tomas-map");
    state = pressOn(state, "battle-act--hero-b--r1--spend-tomas-map", "hero-b");
    state = attack(state, "hero-a", "hero-c", "hero-d");
    // The round's result moves on by itself; the next round's picks follow.
    state = pastBeats(state);
    expect(offers(state).filter((row) => row.promptId.includes("--spend-"))).toEqual([]);
    for (const heroId of ["hero-a", "hero-b", "hero-c", "hero-d"]) {
      state = pressOn(state, `battle-act--${heroId}--r2--attack`, heroId);
    }
    expect(lastStrength(state)).toBe(4 * 2);
  });

  it("C4/10 EV-27: the view lists the card for its holder, then the round total with its Wild", () => {
    const start = questFight("tomas-map");
    const before = projectShellView(start).table?.battle;
    expect(before?.heroes.filter((h) => h.spendable).map((h) => [h.heroId, h.spendable])).toEqual([
      ["hero-b", [{ id: "tomas-map", name: "Tomas's Map", wild: 5 }]],
    ]);
    expect(before?.spendTotal ?? null).toBeNull();
    let state = pressOn(start, "battle-act--hero-b--r1--spend-tomas-map", "hero-b");
    // Three other heroes at fight 2; the spender's own number is out (DEC-484).
    expect(projectShellView(state).table?.battle?.spendTotal).toEqual({
      fight: 6,
      wild: 5,
      heroIds: ["hero-b"],
    });
    state = attack(state, "hero-a");
    expect(projectShellView(state).table?.battle?.spendTotal).toMatchObject({ fight: 6 });
  });

  it("stays in the hand when the pick is changed before the round runs", () => {
    let state = questFight("tomas-map");
    state = pressOn(state, "battle-act--hero-b--r1--spend-tomas-map", "hero-b");
    state = pressOn(state, "battle-change--hero-b--r1", "hero-b");
    state = attack(state, "hero-a", "hero-b", "hero-c", "hero-d");
    expect(strengthOfRound(state)).toBe(4 * 2);
    expect(heroItems(state.play as never, "hero-b")).toEqual(["tomas-map"]);
  });

  it("C4/10 EV-26: is not offered against a foe standing on the map, nor to anyone there", () => {
    const start = give(reachEvent("foes"), "hero-b", "tomas-map");
    const play = start.play;
    const spaceId = play?.groups[0]?.spaceId;
    if (!play || !spaceId) throw new Error("No group on the board.");
    play.standingFoes = [{ id: "foe-level-3", level: 3, wounds: 9, spaceId }];
    const state = pressOn(pressOn(start, "--fight"), "--r0--fight");
    // The battle is the map's foe, met where it stands, and the holder is in it.
    expect(battle(state).foe).toMatchObject({ level: 3, wounds: 9 });
    expect(state.play?.standingFoes).toEqual([]);
    expect(battle(state).heroes.find((h) => h.id === "hero-b")?.spendable ?? []).toEqual([]);
    expect(offers(state).filter((row) => row.promptId.includes("--spend-"))).toEqual([]);
    expect(offers(state).some((row) => row.promptId === "battle-act--hero-b--r1--attack")).toBe(
      true,
    );
  });

  it("C4/10 EV-26: is not offered in an event's battle, which is the day-close kind", () => {
    let state = give(reachEvent("foes"), "hero-b", "tomas-map");
    state = pressOn(state, "--fight");
    state = pressOn(state, "--r0--fight");
    expect(buildingOf(state)).toBeNull();
    expect(offers(state).filter((row) => row.promptId.includes("--spend-"))).toEqual([]);
  });
});

describe("the oath-blade (DEC-673)", () => {
  const against = (foeId: string | null) => {
    const state = give(
      reachQuest("ambush", "~test-battle:wounds=30+rolls=w+step=no"),
      "hero-b",
      "oath-blade",
    );
    if (foeId && state.play?.testBattle) state.play.testBattle.foeId = foeId;
    const fought = pressOn(pressOn(state, "--qopt--fight"), "--r0--fight");
    return attack(fought, "hero-a", "hero-b", "hero-c", "hero-d");
  };

  it("adds 3 Wild each round against The Warden", () => {
    expect(strengthOfRound(against("warden"))).toBe(4 * 2 + 3);
  });

  it("adds nothing against any other foe", () => {
    expect(strengthOfRound(against(null))).toBe(4 * 2);
  });
});
