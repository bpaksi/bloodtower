import { describe, expect, it } from "vitest";
import {
  battleOf,
  buildingOf,
  closeBattle,
  goldOf,
  offers,
  pickQuestRow,
  pressOn,
  reachQuest,
  winBattle,
} from "../event/fightKit.ts";
import { ensureQuests } from "../quest/store.ts";
import type { ShellState } from "../session/state.ts";
import { refreshOffersAfterRestore } from "../session/stepShell.ts";

/** C4 / 04: a plain scene's battle through the shell: quest, Fight, battle loop, back to the quest. */

const questsOf = (state: ShellState) => {
  if (!state.play) throw new Error("No play state.");
  return ensureQuests(state.play);
};
const gold = (state: ShellState) => state.play && goldOf(state);

const WIN = "~test-battle:wounds=1+rolls=w+step=no";

describe("C4/04 EV-04 The Ambush won by Fight", () => {
  it("Fight starts the battle; the win finishes the quest and pays its reward", () => {
    let state = reachQuest("ambush", WIN);
    const before = goldOf(state);
    state = pressOn(state, "--qopt--fight");
    expect(state.loops.stack.at(-1)?.loopId).toBe("battle");
    expect(battleOf(state)?.foe.level).toBe(1);
    expect(questsOf(state).done).toEqual([]);
    state = winBattle(state);
    expect(questsOf(state).done).toEqual(["ambush"]);
    expect(buildingOf(state)?.quest?.phase).toBe("rewards");
    // The level-1 battle's 2 gold and the quest's 10 (DEC-120, DEC-827).
    expect(gold(state)).toBe(before + 2 + 10);
  });
});

describe("C4/04 EV-06 a plain scene's level-2 battle option", () => {
  it("starts a level-2 battle, and the option's effect applies once, on the win", () => {
    let state = reachQuest("road", WIN);
    const before = goldOf(state);
    state = pressOn(state, "--qopt--fight");
    expect(battleOf(state)?.foe.level).toBe(2);
    expect(gold(state)).toBe(before);
    state = winBattle(state);
    // The battle's 4, the option's 5 and the quest's 10.
    expect(gold(state)).toBe(before + 4 + 5 + 10);
    expect(questsOf(state).log.filter((row) => row === "gold:5")).toHaveLength(1);
    expect(questsOf(state).done).toEqual(["road"]);
  });
});

describe("DEC-685 a retreat from a scene battle", () => {
  const retreated = () => {
    let state = reachQuest("road", "~test-battle:wounds=5+step=no");
    state = pressOn(state, "--qopt--fight");
    return closeBattle(pressOn(state, "--r0--retreat"));
  };

  it("leaves the quest open with its foe, applies nothing and puts no token on the board", () => {
    const state = retreated();
    expect(questsOf(state).done).toEqual([]);
    expect(questsOf(state).progress.road).toMatchObject({
      optionId: "fight",
      foe: { level: 2, wounds: 5 },
    });
    expect(state.play?.standingFoes ?? []).toEqual([]);
    // The turn ended with the quest left (DEC-821): the building menu, with Leave open.
    expect(buildingOf(state)?.quest ?? null).toBeNull();
    expect(offers(state).some((row) => row.actionId === "leave")).toBe(true);
  });

  it("the next pick skips the choice and resumes the battle at the kept count", () => {
    let state = retreated();
    const group = state.play?.groups[0];
    if (!state.play || !group) throw new Error("No group.");
    // A later visit: the group has a move again.
    const frame = state.loops.stack.find((row) => row.loopId === "encounter");
    frame!.local = { ...(frame!.local as object), movesLeft: 1, awaitingPress: false };
    refreshOffersAfterRestore(state);
    state = pickQuestRow(state);
    expect(battleOf(state)?.foe).toMatchObject({ level: 2, wounds: 5 });
  });
});
