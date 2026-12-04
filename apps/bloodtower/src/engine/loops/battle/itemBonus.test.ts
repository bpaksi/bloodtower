import { describe, expect, it } from "vitest";
import { project } from "../../views/project.ts";
import { buildingOf, offer, offers, pressOn, reachEvent, reachQuest } from "../event/fightKit.ts";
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

  it("stays in the hand when the pick is changed before the round runs", () => {
    let state = questFight("tomas-map");
    state = pressOn(state, "battle-act--hero-b--r1--spend-tomas-map", "hero-b");
    state = pressOn(state, "battle-change--hero-b--r1", "hero-b");
    state = attack(state, "hero-a", "hero-b", "hero-c", "hero-d");
    expect(strengthOfRound(state)).toBe(4 * 2);
    expect(heroItems(state.play as never, "hero-b")).toEqual(["tomas-map"]);
  });

  it("is not offered in a battle outside a quest or a Tower room", () => {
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
