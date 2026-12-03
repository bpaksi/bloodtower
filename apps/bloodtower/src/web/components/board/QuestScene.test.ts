import type { BoardView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestScene, questWords } from "./QuestScene.tsx";

type Quest = NonNullable<NonNullable<NonNullable<BoardView["table"]>["building"]>["quest"]>;

const base: Quest = {
  questId: "herald",
  phase: "choose",
  track: { done: 0, total: 1 },
  optionId: null,
  options: [],
  pending: null,
  reveal: null,
  rewards: null,
};
const render = (quest: Quest) => renderToStaticMarkup(createElement(QuestScene, { quest }));

describe("#825 the quest scene's pictures", () => {
  it.each([
    ["herald", "painting.quest-herald"],
    ["ambush", "painting.quest-ambush"],
    ["shrine", "painting.quest-shrine"],
    ["last-stand", "painting.quest-last-stand"],
    ["lock", "painting.keep-sealed-door"],
  ])("shows the %s quest's painting in place of the placeholder", (questId, asset) => {
    const html = render({ ...base, questId });
    expect(html).toMatch(new RegExp(`<img[^>]* src="[^"]*/packs/test/assets/${asset}\\.webp"`));
    expect(html).not.toContain("PLACEHOLDER");
    expect(html).toContain("Will you help?");
  });

  it.each([
    ["tomas-map", "item.tomas-map"],
    ["signet", "item.signet"],
    ["oath-blade", "item.oath-blade"],
  ])("shows the %s art on the item Reveal in place of the placeholder", (item, asset) => {
    const html = render({ ...base, phase: "hero", pending: "item", reveal: item });
    expect(html).toMatch(new RegExp(`<img[^>]* src="[^"]*/packs/test/assets/${asset}\\.webp"`));
    expect(html).not.toContain("PLACEHOLDER");
  });

  it("keeps the placeholder for a quest and an item with no art", () => {
    const quest = render({ ...base, questId: "curse" });
    expect(quest).toContain("PLACEHOLDER: quest painting: curse (no art)");
    expect(quest).not.toContain("<img");
    const item = render({ ...base, phase: "hero", pending: "item", reveal: "not-an-item" });
    expect(item).toContain("PLACEHOLDER: item art: none");
    expect(item).not.toContain("<img");
  });
});

describe("C3/14 the quest scene's words (Copy table)", () => {
  it("EV-01: the Herald's opening, with one step to come (EV-08)", () => {
    const html = render(base);
    expect(questWords(base)).toEqual([
      'Tomas the herald meets you at the well. "They take a cart a week now. Will you go?"',
    ]);
    expect(html).toContain("The Herald");
    expect(html).toContain('data-track-done="0"');
    expect(html).toContain('data-track-total="1"');
  });

  it("EV-03: the hero pick shows the Reveal and the reward question", () => {
    const html = render({ ...base, phase: "hero", pending: "item", reveal: "tomas-map" });
    expect(html).toContain("Who takes the reward?");
    expect(html).toContain('data-reveal-item="tomas-map"');
    expect(html).toContain("Tomas&#x27;s Map");
    expect(render({ ...base, phase: "hero", pending: "corruption" })).toContain(
      "Who takes the corruption?",
    );
  });

  it("EV-04: the rewards step lists the quest's gold to the group once, and moves on by itself", () => {
    const html = render({
      ...base,
      phase: "rewards",
      optionId: "ask-pay-first",
      track: { done: 1, total: 1 },
      rewards: { gold: 10, questGold: 10, items: [], presentHeroes: 1, tollShort: false },
    });
    expect(html).toContain("Tomas counts ten gold out of the village box.");
    // DEC-827 (BE-03): the quest pays the group 10 gold, not an amount a hero.
    expect(html).toContain("You gain: 10 gold, 10 gold shared by the group");
    expect(html).not.toContain("gold each");
    expect(html.match(/data-badge="quest-gold"/g)).toHaveLength(1);
    expect(html).toContain("quest +10");
    expect(html).toContain("Moves on by itself.");
    expect(html).toContain('data-track-done="1"');
    // An item reward is a red badge naming the item.
    const item = render({
      ...base,
      phase: "rewards",
      optionId: "take-the-job",
      rewards: { gold: 0, questGold: 5, items: ["tomas-map"], presentHeroes: 1, tollShort: false },
    });
    expect(item).toMatch(/data-badge="item"[^>]*>Tomas&#x27;s Map</);
  });

  it("the Ambush words a paid toll and a short one apart, and ends on its hook", () => {
    const paid: Quest = {
      ...base,
      questId: "ambush",
      phase: "rewards",
      optionId: "pay-the-toll",
      rewards: { gold: 0, questGold: 5, items: [], presentHeroes: 1, tollShort: false },
    };
    expect(questWords(paid)[0]).toContain("Ten gold, and you walk.");
    const short = { ...paid, rewards: { ...(paid.rewards as object), tollShort: true } } as Quest;
    expect(questWords(short)[0]).toBe(
      "You don't have ten. They take what you have, and a beating for the rest.",
    );
    expect(questWords({ ...paid, phase: "end" })).toEqual([
      "The road is clear. Past the trees, the old keep stands on its hill.",
    ]);
    expect(questWords({ ...base, phase: "end" })).toEqual([
      '"The forest road," Tomas says. "That\'s where they wait."',
    ]);
  });
});
