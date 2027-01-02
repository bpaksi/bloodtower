import { describe, expect, it } from "vitest";
import { knownItemName, questItemName, showPackItemNames } from "../../views/questItems.ts";
import { initPlayState } from "../chapter/playState.ts";
import { questName } from "../session/boardCheck.ts";
import { questLeads } from "../session/leads.ts";
import { PROVING_GROUNDS_PLAY } from "../session/playContent.ts";
import {
  configureQuestsFromPack,
  playItemName,
  type QuestPackData,
  restoreQuests,
  snapshotQuests,
} from "./store.ts";

/** #1481: a pack's own item and quest names, kept with the game. */

const PACK: QuestPackData = {
  chapters: [
    {
      index: 1,
      quests: [
        {
          id: "prince-cave",
          label: "The Beast's Den",
          quest_type: "cave",
          place: { space: "N-muted-forest" },
        },
      ],
    },
  ],
  items: [
    { id: "sun-sigil", label: "The Sun Sigil" },
    { id: "signet", label: "The Prince's Seal" },
    { id: "oath-blade", label: "The oath-blade" },
    { id: "long", label: "x".repeat(200) },
  ],
};

const game = (pack: QuestPackData = PACK) => {
  const play = initPlayState("pack-names", PROVING_GROUNDS_PLAY);
  configureQuestsFromPack(play, pack, 1);
  return play;
};

describe("pack names", () => {
  it("names items and quests from the pack, through a save and Continue", () => {
    const saved = snapshotQuests(game());
    const play = initPlayState("pack-names", PROVING_GROUNDS_PLAY);
    restoreQuests(play, saved);
    expect(playItemName(play, "sun-sigil")).toBe("The Sun Sigil");
    expect(playItemName(play, "signet")).toBe("The Prince's Seal");
    expect(questName(play, "prince-cave")).toBe("The Beast's Den");
    expect(questLeads(play, null).map((lead) => lead.name)).toEqual(["The Beast's Den"]);
  });

  it("keeps The Ruined Keep's wording of the oath-blade", () => {
    expect(playItemName(game(), "oath-blade")).toBe("The Warden's oath-blade");
  });

  it("cuts a label too long for a view's name", () => {
    const name = playItemName(game(), "long");
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.endsWith("…")).toBe(true);
  });

  it("reads a save from before names as it always did", () => {
    const play = game({ chapters: [] });
    expect(playItemName(play, "signet")).toBe("The Warden's Signet");
    expect(playItemName(play, "sun-sigil")).toBe("unavailable");
    expect(questName(play, "barrow")).toBe("The Keep Below");
    expect(questName(play, "prince-cave")).toBe("prince-cave");
  });

  it("names a page's scene items from the last view, and never a prototype key", () => {
    showPackItemNames({ "sun-sigil": "The Sun Sigil" });
    // `map` passes an index; it must not be read as the names.
    expect(["sun-sigil", "signet"].map(questItemName)).toEqual([
      "The Sun Sigil",
      "The Warden's Signet",
    ]);
    showPackItemNames(undefined);
    expect(questItemName("sun-sigil")).toBe("unavailable");
    expect(knownItemName({}, "constructor")).toBeNull();
  });
});
