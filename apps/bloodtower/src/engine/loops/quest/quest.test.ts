import { describe, expect, it } from "vitest";
import { bindPlayState } from "../chapter/playState.ts";
import { handleQuestPick } from "../encounter/loop.ts";
import { ensurePicks } from "../encounter/picks.ts";
import { configureStoryPlay } from "../session/storyPlay.ts";
import { questPlay } from "./fixtures.ts";
import { beginQuest, chooseOption, leaveQuest, openQuestAt, pickHero } from "./quest.ts";
import {
  chapterProgress,
  configureQuests,
  ensureQuests,
  heroItems,
  restoreQuests,
  snapshotQuests,
} from "./store.ts";

const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => {
  if (!r.ok) throw new Error(`refused: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
};

describe("a won quest pays the group, not each hero (BE-03, DEC-827, R06)", () => {
  const heroSets: string[][] = [["h1"], ["h1", "h2"], ["h1", "h2", "h3"], ["h1", "h2", "h3", "h4"]];

  for (const heroes of heroSets) {
    it(`pays the base 10 gold once to a group of ${heroes.length}`, () => {
      const { play, groupId } = questPlay(heroes, 7);
      ok(beginQuest(play, groupId, "herald"));
      // "Take the job" has no gold effect of its own, so the purse change is the base payout alone.
      ok(chooseOption(play, groupId, "herald", "job"));
      ok(pickHero(play, groupId, "herald", "h1", "seed"));
      expect(ensureQuests(play).done).toContain("herald");
      expect(ensurePicks(play).purse[groupId]).toBe(7 + 10);
    });
  }

  it("pays the base once for the quest, not again when the same quest is entered", () => {
    const { play, groupId } = questPlay(["h1", "h2"], 0);
    ok(beginQuest(play, groupId, "herald"));
    ok(chooseOption(play, groupId, "herald", "job"));
    ok(pickHero(play, groupId, "herald", "h1", "seed"));
    expect(beginQuest(play, groupId, "herald")).toEqual({ ok: false, reason: "already-done" });
    expect(ensurePicks(play).purse[groupId]).toBe(10);
  });
});

describe("the quest gold comes from the pack's won_quest (#692)", () => {
  it("a pack that pays 7 pays 7 in the game", () => {
    const { play, groupId } = questPlay(["h1", "h2"], 0);
    configureStoryPlay(play, {
      quests: { chapters: [{ index: 1, quests: [] }] },
      chapters: null,
      tuning: { gold: { won_quest: 7 } },
    });
    configureQuests(play, {
      defs: [
        {
          id: "errand",
          chapter: 1,
          scene: { id: "errand", options: [{ id: "go", label: "Go", effects: [] }] },
        },
      ],
    });
    ok(beginQuest(play, groupId, "errand"));
    ok(chooseOption(play, groupId, "errand", "go"));
    expect(ensureQuests(play).done).toContain("errand");
    expect(ensurePicks(play).purse[groupId]).toBe(7);
  });

  it("a pack tuning with no won_quest is refused, never read as the built-in 10", () => {
    const { play } = questPlay(["h1"], 0);
    expect(() =>
      configureStoryPlay(play, {
        quests: { chapters: [{ index: 1, quests: [] }] },
        chapters: null,
        tuning: {},
      }),
    ).toThrow(/gold\.won_quest/);
  });
});

describe("a group with no hero present takes no quest (DEC-957, #692)", () => {
  const refused = { ok: false, reason: "no-heroes" };

  it("beginQuest refuses it and records no progress", () => {
    const { play, groupId } = questPlay([], 7);
    expect(beginQuest(play, groupId, "herald")).toEqual(refused);
    expect(ensureQuests(play).progress.herald).toBeUndefined();
  });

  it("chooseOption refuses a group emptied after it entered, and pays nothing", () => {
    const { play, groupId } = questPlay(["h1"], 7);
    ok(beginQuest(play, groupId, "herald"));
    const group = play.groups.find((row) => row.id === groupId);
    if (!group) throw new Error("No group.");
    group.heroIds = [];
    expect(chooseOption(play, groupId, "herald", "job")).toEqual(refused);
    expect(ensureQuests(play).progress.herald?.optionId).toBeNull();
    expect(ensureQuests(play).done).toEqual([]);
    expect(ensurePicks(play).purse[groupId]).toBe(7);
  });
});

describe("C4/07 EV-05 The Lock needs its story item, per group (DEC-662, DEC-674)", () => {
  /** Group A holds the signet; group B stands on the same space without it. */
  const splitParty = () => {
    const { play, groupId } = questPlay(["h1", "h2"]);
    const first = play.groups.find((row) => row.id === groupId);
    if (!first) throw new Error("No group.");
    first.heroIds = ["h1"];
    play.groups.push({ ...first, id: "group-b", heroIds: ["h2"] });
    return { play, a: groupId, b: "group-b" };
  };
  const openOption = (play: ReturnType<typeof splitParty>["play"], groupId: string) =>
    ok(beginQuest(play, groupId, "lock")).view.options.find((row) => row.id === "open");

  it("without the item the option is disabled and says why", () => {
    const { play, a } = splitParty();
    expect(openOption(play, a)).toMatchObject({
      disabled: true,
      reason: "needs the Warden's Signet",
    });
  });

  it("only the group that holds it can take it", () => {
    const { play, a, b } = splitParty();
    ensureQuests(play).items.h1 = ["signet"];
    expect(openOption(play, b)).toMatchObject({
      disabled: true,
      reason: "needs the Warden's Signet",
    });
    expect(chooseOption(play, b, "lock", "open")).toMatchObject({ ok: false });
    leaveQuest(play, "lock");
    const mine = openOption(play, a);
    expect(mine?.disabled).toBe(false);
    expect(mine?.reason).toBeUndefined();
    ok(chooseOption(play, a, "lock", "open"));
    expect(ensureQuests(play).done).toContain("lock");
  });
});

describe("quest survival", () => {
  it("EV-09: Continue keeps a done quest and its item", () => {
    const { play, groupId } = questPlay(["h1", "h2"]);
    ok(beginQuest(play, groupId, "herald"));
    ok(chooseOption(play, groupId, "herald", "job"));
    ok(pickHero(play, groupId, "herald", "h2", "seed"));
    const saved = snapshotQuests(play);

    const again = questPlay(["h1", "h2"]);
    restoreQuests(again.play, saved);
    expect(ensureQuests(again.play).done).toContain("herald");
    expect(heroItems(again.play, "h2")).toEqual(["tomas-map"]);
    expect(heroItems(again.play, "h1")).toEqual([]);
    expect(beginQuest(again.play, again.groupId, "herald")).toEqual({
      ok: false,
      reason: "already-done",
    });
    expect(chapterProgress(again.play, 1).done).toBe(1);
  });

  it("EV-10: Continue keeps a part-done quest and resumes at its step", () => {
    const { play, groupId } = questPlay(["h1", "h2"]);
    ok(beginQuest(play, groupId, "herald"));
    ok(chooseOption(play, groupId, "herald", "job")); // waits on the item pick
    expect(leaveQuest(play, "herald")).toBe(true);
    const saved = snapshotQuests(play);

    const again = questPlay(["h1", "h2"]);
    restoreQuests(again.play, saved);
    const store = ensureQuests(again.play);
    expect(store.done).not.toContain("herald");
    expect(chapterProgress(again.play, 1).done).toBe(0);
    expect(store.progress.herald).toEqual({ optionId: "job", costPaid: true, next: 0 });
    const view = ok(beginQuest(again.play, again.groupId, "herald")).view;
    expect(view.pending).toEqual({ kind: "item", heroes: ["h1", "h2"] });
    ok(pickHero(again.play, again.groupId, "herald", "h1", "seed"));
    expect(heroItems(again.play, "h1")).toEqual(["tomas-map"]);
    expect(ensureQuests(again.play).done).toContain("herald");
  });

  it("the Quest pick enters the open quest at the group's space", () => {
    const { play, groupId } = questPlay(["h1"]);
    const space = play.groups[0]?.spaceId ?? "";
    configureQuests(play, { bySpace: { [space]: "herald" } });
    bindPlayState(play);
    try {
      expect(openQuestAt(play, space)).toBe("herald");
      const result = ok(handleQuestPick(groupId));
      expect(result.view.questId).toBe("herald");
      ok(chooseOption(play, groupId, "herald", "pay"));
      expect(handleQuestPick(groupId)).toEqual({ ok: false, reason: "unknown-quest" });
      // The option's 10 gold, then the base 10 for the group (DEC-827).
      expect(ensurePicks(play).purse[groupId]).toBe(20);
    } finally {
      bindPlayState(null);
    }
  });
});
