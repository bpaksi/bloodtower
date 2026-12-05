import { describe, expect, it } from "vitest";
import { ensurePicks, setHeroHp } from "../encounter/picks.ts";
import { questPlay } from "./fixtures.ts";
import { beginQuest, chooseOption, openQuestAt } from "./quest.ts";
import { configureQuests, ensureQuests } from "./store.ts";

/* #650 item 6: Rest at the altar heals the taking group to full (DEC-837), Fall back leaves (DEC-838). */

const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
};

const restPlay = () => {
  const { play, groupId } = questPlay(["h1", "h2"], 0);
  configureQuests(play, {
    defs: [
      {
        id: "shrine",
        chapter: 2,
        scene: {
          id: "shrine",
          options: [
            { id: "rest", label: "Rest at the altar", effects: [{ kind: "heal-full" }] },
            { id: "pray", label: "Pray", effects: [{ kind: "flag", flag: "prayed" }] },
          ],
        },
      },
      {
        id: "last-stand",
        chapter: 3,
        scene: {
          id: "last-stand",
          options: [
            { id: "fall-back", label: "Fall back", effects: [{ kind: "leave" }] },
            { id: "talk", label: "Talk", effects: [{ kind: "flag", flag: "talked" }] },
          ],
        },
      },
    ],
  });
  return { play, groupId };
};

describe("Rest at the altar (DEC-837)", () => {
  it("heals each present hero of the taking group to full, and the quest still finishes and pays", () => {
    const { play, groupId } = restPlay();
    setHeroHp(play, "h1", 1, 10);
    setHeroHp(play, "h2", 4, 12);
    setHeroHp(play, "h3", 2, 9);
    ok(beginQuest(play, groupId, "shrine"));
    const view = ok(chooseOption(play, groupId, "shrine", "rest")).view;
    expect(view.done).toBe(true);
    expect(ensurePicks(play).hp.h1).toEqual({ hp: 10, max: 10 });
    expect(ensurePicks(play).hp.h2).toEqual({ hp: 12, max: 12 });
    // A hero of another group is not healed.
    expect(ensurePicks(play).hp.h3).toEqual({ hp: 2, max: 9 });
    expect(ensurePicks(play).purse[groupId]).toBe(10);
  });

  it("leaves unknown hit points unknown, never zero", () => {
    const { play, groupId } = restPlay();
    delete ensurePicks(play).hp.h2;
    ok(beginQuest(play, groupId, "shrine"));
    ok(chooseOption(play, groupId, "shrine", "rest"));
    expect(ensurePicks(play).hp.h2).toBeUndefined();
  });
});

describe("Fall back (DEC-838)", () => {
  it("pays nothing, leaves the quest open and clears the option, so it can be taken again", () => {
    const { play, groupId } = restPlay();
    configureQuests(play, { bySpace: { "N-egans-end": "last-stand" } });
    ok(beginQuest(play, groupId, "last-stand"));
    const view = ok(chooseOption(play, groupId, "last-stand", "fall-back")).view;
    expect(view).toMatchObject({ done: false, left: true });
    const store = ensureQuests(play);
    expect(store.done).not.toContain("last-stand");
    expect(store.progress["last-stand"]).toBeUndefined();
    expect(ensurePicks(play).purse[groupId]).toBe(0);
    expect(openQuestAt(play, "N-egans-end")).toBe("last-stand");
    ok(beginQuest(play, groupId, "last-stand"));
    expect(ok(chooseOption(play, groupId, "last-stand", "talk")).view.done).toBe(true);
  });

  it("leaves the scene's other options unchanged: they still finish the quest", () => {
    const { play, groupId } = restPlay();
    ok(beginQuest(play, groupId, "last-stand"));
    expect(ok(chooseOption(play, groupId, "last-stand", "talk")).view).toMatchObject({
      done: true,
    });
  });
});
