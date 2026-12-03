import { describe, expect, it } from "vitest";
import { ensureClock } from "../day/clock.ts";
import { ensurePicks, setHeroHp } from "../encounter/picks.ts";
import { AMBUSH, questPlay } from "../quest/fixtures.ts";
import { beginQuest, chooseOption } from "../quest/quest.ts";
import { configureQuests, ensureQuests } from "../quest/store.ts";
import { lintScene, type PlainScene, visibleOptions } from "./scene.ts";

/** C4 / 04 and 14: a plain scene's battle option, with `fight_enabled` on and off (Q-C4-02). */

const fightOn = <T extends ReturnType<typeof questPlay>>(made: T): T => {
  made.play.content = { ...made.play.content, tuning: { fight_enabled: true } };
  return made;
};

const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
};

/** Option B holds a level-2 battle and pays 5 gold when it is won. */
const ROAD: PlainScene = {
  id: "road",
  options: [
    { id: "slip", label: "Slip past", effects: [{ kind: "flag", flag: "slipped" }] },
    {
      id: "stand",
      label: "Stand and face them",
      battle: true,
      foeLevel: 2,
      effects: [{ kind: "gold", amount: 5 }],
    },
  ],
};

describe("C4/14 a plain scene's battle option reads Fight (Q-C4-02)", () => {
  it("with Fight on it is offered in its place as Fight; off, it stays hidden", () => {
    expect(visibleOptions(ROAD, true).map((o) => [o.id, o.label])).toEqual([
      ["slip", "Slip past"],
      ["stand", "Fight"],
    ]);
    expect(visibleOptions(ROAD, false).map((o) => o.id)).toEqual(["slip"]);
  });

  it("a battle option whose only effect is the battle is a sound scene (DEC-692)", () => {
    expect(
      lintScene({
        id: "gate",
        options: [
          { id: "hold", label: "Hold", battle: true, effects: [] },
          { id: "back", label: "Fall back", effects: [{ kind: "flag", flag: "back" }] },
        ],
      }),
    ).toEqual([]);
  });
});

describe("C4/04 EV-06 picking a battle option waits on the battle", () => {
  it("no effect applies and the quest stays open until the battle is won", () => {
    const { play, groupId } = fightOn(questPlay(["h1", "h2"], 0));
    configureQuests(play, { defs: [{ id: "road", chapter: 1, scene: ROAD }] });
    ok(beginQuest(play, groupId, "road"));
    const view = ok(chooseOption(play, groupId, "road", "stand")).view;
    expect(view.battle).toEqual({ foeLevel: 2 });
    expect(view.done).toBe(false);
    expect(ensurePicks(play).purse[groupId]).toBe(0);
    expect(ensureQuests(play).done).toEqual([]);
    expect(ensureClock(play).questsWon).toBe(0);
  });

  it("Fight is never disabled: an empty purse and 1 hit point still offer it (Q-C4-02)", () => {
    const { play, groupId } = fightOn(questPlay(["h1", "h2"], 0));
    for (const hero of ["h1", "h2"]) setHeroHp(play, hero, 1, 10);
    const view = ok(beginQuest(play, groupId, "ambush")).view;
    expect(view.options.map((o) => [o.id, o.label, o.disabled, o.fight === true])).toEqual([
      ["fight", "Fight", false, true],
      ["toll", "Pay the toll", false, false],
    ]);
  });
});

describe("C4/04 EV-03 The Ambush keeps the short-purse toll with Fight on (Q-C4-04)", () => {
  it("purse 4, three heroes at 10: the whole purse goes, each hero is at 8, the quest is done", () => {
    const { play, groupId } = fightOn(questPlay(["h1", "h2", "h3"], 4));
    for (const hero of ["h1", "h2", "h3"]) setHeroHp(play, hero, 10, 10);
    ok(beginQuest(play, groupId, "ambush"));
    ok(chooseOption(play, groupId, "ambush", "toll"));
    // The toll took all 4; the purse then holds only the won quest's 10 (DEC-827).
    expect(ensurePicks(play).purse[groupId]).toBe(10);
    expect(["h1", "h2", "h3"].map((h) => ensurePicks(play).hp[h]?.hp)).toEqual([8, 8, 8]);
    expect(ensureQuests(play).done).toEqual(["ambush"]);
    expect(AMBUSH.options).toHaveLength(2);
  });
});
