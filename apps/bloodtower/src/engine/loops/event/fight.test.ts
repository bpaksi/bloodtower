import { describe, expect, it } from "vitest";
import { configureChapters } from "../chapter/chapters.ts";
import { ensureClock, heroSheet } from "../day/clock.ts";
import type { ShellState } from "../session/state.ts";
import {
  battleOf,
  closeBattle,
  eventOf,
  HEROES,
  pressOn,
  reachEvent,
  winBattle,
} from "./fightKit.ts";
import { eventTuningFrom } from "./rules.ts";

/** C4 / 04: Fight on a foes or a disaster event, through the shell (DEC-023, DEC-028). */

/** A chapter whose foes are level 2. */
const inLevel2Chapter = (state: ShellState): ShellState => {
  if (!state.play) throw new Error("No play state.");
  configureChapters(state.play, {
    chapters: [{ id: "one", index: 1, kingdoms: ["N"], quests: [] } as never],
    seals: [],
    c3EndAfterChapter1: false,
    sealBreakMin: 0,
    foeLevel: { chapter1: 2, perChapter: 1 },
  });
  return state;
};

const sheetOf = (state: ShellState, heroId: string) => {
  if (!state.play) throw new Error("No play state.");
  return heroSheet(ensureClock(state.play), heroId);
};

describe("C4/04 EV-01 Fight on a foes or disaster event starts the event's battle", () => {
  it("a foes event fights the chapter's foe, level 2 here", () => {
    const state = pressOn(inLevel2Chapter(reachEvent("foes")), "--fight");
    expect(state.loops.stack.at(-1)?.loopId).toBe("battle");
    expect(battleOf(state)?.foe.level).toBe(2);
  });

  it("the won battle ends the event and the day goes on", () => {
    let state = reachEvent("foes", "~test-battle:wounds=1+rolls=w+step=no");
    state = winBattle(pressOn(state, "--fight"));
    expect(eventOf(state)).toBeNull();
    expect(state.loops.stack.some((row) => row.loopId === "battle")).toBe(false);
  });

  it.each(["foes", "disaster"] as const)("%s: Go around and Pay them off still resolve", (type) => {
    const around = pressOn(reachEvent(type), "--go-around");
    expect(eventOf(around)?.result).toEqual({ kind: "went-around", amount: -2 });
    expect(HEROES.map((id) => sheetOf(around, id).hp?.hp)).toEqual([7, 7, 7, 7]);
    const paid = pressOn(reachEvent(type, "~test-gold:hero-a=10"), "--pay-off");
    expect(eventOf(paid)?.result).toEqual({ kind: "paid", gold: 5 });
  });
});

describe("C4/04 EV-02 the disaster's foe is level 4 (Q-C4-03)", () => {
  it("whatever the chapter's foe level", () => {
    const state = pressOn(reachEvent("disaster"), "--fight");
    expect(battleOf(state)?.foe.level).toBe(4);
    const later = pressOn(inLevel2Chapter(reachEvent("disaster")), "--fight");
    expect(battleOf(later)?.foe.level).toBe(4);
  });

  it("the level is `events.disaster_foe_level`, 4 when the tuning names none", () => {
    expect(eventTuningFrom().disasterFoeLevel).toBe(4);
    expect(eventTuningFrom({ events: { disaster_foe_level: 5 } }).disasterFoeLevel).toBe(5);
  });

  it("a foe already standing on the space is not the disaster's, and stays through its retreat", () => {
    const state = reachEvent("disaster", "~test-battle:step=no");
    const spaceId = state.play?.groups[0]?.spaceId ?? "";
    if (!state.play) throw new Error("No play state.");
    state.play.standingFoes = [{ id: "foe-level-1", level: 1, wounds: 3, spaceId }];
    const fought = pressOn(state, "--fight");
    expect(battleOf(fought)?.foe.level).toBe(4);
    const after = closeBattle(pressOn(fought, "--r0--retreat"));
    expect(after.play?.standingFoes?.map((foe) => foe.level)).toEqual([1, 4]);
  });
});

describe("C4/04 EV-07 the engine never disables Fight (Q-C4-02)", () => {
  it("purse 0 and every hero at 1 hit point: Fight is offered enabled", () => {
    const hp = HEROES.map((id) => `${id}=1/9`).join(",");
    const gold = HEROES.map((id) => `${id}=0`).join(",");
    const state = reachEvent("foes", `~test-hp:${hp}~test-gold:${gold}`);
    expect(eventOf(state)?.options.map((o) => [o.optionId, o.enabled])).toEqual([
      ["fight", true],
      ["go-around", true],
      ["pay-off", false],
    ]);
  });
});
