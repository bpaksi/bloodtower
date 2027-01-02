import type { DeviceView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { helpScreenFor } from "./gearMenu.ts";
import { PlaceMenu, questCostLine, questGainLine } from "./PlaceMenu.tsx";

type Building = NonNullable<NonNullable<DeviceView["table"]>["building"]>;
type QuestOption = NonNullable<Building["quest"]>["options"][number];

const option = (over: Partial<QuestOption>): QuestOption => ({
  promptId: "p1",
  optionId: "o",
  needsItem: null,
  held: true,
  cost: null,
  gains: [],
  ...over,
});

const building = (quest: Building["quest"], options: Building["options"]): Building => ({
  title: "Village",
  step: "quest",
  heroIds: ["hero-a"],
  prompt: null,
  options,
  result: null,
  holdMs: 4000,
  skulls: 0,
  movesLeft: 1,
  quest,
});

const render = (b: Building) =>
  renderToStaticMarkup(
    createElement(PlaceMenu, {
      building: b,
      heldHeroIds: ["hero-a"],
      live: true,
      offered: true,
      onAct: () => {},
    }),
  );

describe("C3/14 the quest on the iPad", () => {
  it("EV-01: each option is a button with its gain; the prompt is 'Will you help?'", () => {
    const html = render(
      building(
        {
          questId: "herald",
          phase: "choose",
          track: { done: 0, total: 1 },
          optionId: null,
          options: [
            option({
              promptId: "a",
              optionId: "ask-pay-first",
              gains: [{ kind: "gold", amount: 10 }],
            }),
            option({
              promptId: "b",
              optionId: "take-the-job",
              gains: [{ kind: "item", item: "tomas-map" }],
            }),
          ],
          pending: null,
          reveal: null,
          rewards: null,
        },
        [
          { promptId: "a", label: "Ask for pay first", detail: null, enabled: true, reason: null },
          { promptId: "b", label: "Take the job", detail: null, enabled: true, reason: null },
        ],
      ),
    );
    expect(html).toContain("Will you help?");
    expect(html).toContain("+10 gold");
    expect(html).toContain("Tomas&#x27;s Map");
    expect(html.match(/data-building-option/g)).toHaveLength(2);
  });

  it("EV-02: a missing item greys the option with its name; a held one says Use", () => {
    const quest = (held: boolean): Building["quest"] => ({
      questId: "lock",
      phase: "choose",
      track: { done: 0, total: 1 },
      optionId: null,
      options: [option({ promptId: "a", needsItem: "signet", held })],
      pending: null,
      reveal: null,
      rewards: null,
    });
    const row = (enabled: boolean): Building["options"] => [
      { promptId: "a", label: "Turn the Signet", detail: null, enabled, reason: null },
    ];
    const missing = render(building(quest(false), row(false)));
    expect(missing).toContain("Needs The Warden&#x27;s Signet");
    expect(missing).toContain('data-building-enabled="false"');
    expect(render(building(quest(true), row(true)))).toContain("Use The Warden&#x27;s Signet");
  });

  it("EV-06: the toll reads 10 gold, or the purse and the hit points when short", () => {
    const toll = (purse: number | null) =>
      option({ cost: { kind: "toll", amount: 10, hitPoints: 2, purse } });
    expect(questCostLine(toll(12))).toBe("10 gold");
    expect(questCostLine(toll(null))).toBe("10 gold");
    expect(questCostLine(toll(6))).toBe("6 gold · 2 hit points each");
    expect(
      questCostLine(option({ cost: { kind: "gold", amount: 2, hitPoints: 0, purse: 5 } })),
    ).toBe("cost: 2 gold");
    expect(questGainLine(option({}))).toBeNull();
  });

  it("the rewards step keeps only the tick on the iPad, and the help sheet is the quest's", () => {
    const html = render({
      ...building(
        {
          questId: "herald",
          phase: "rewards",
          track: { done: 1, total: 1 },
          optionId: "ask-pay-first",
          options: [],
          pending: null,
          reveal: null,
          rewards: { gold: 10, questGold: 10, items: [], tollShort: false },
        },
        [],
      ),
      step: "result",
      result: { pick: "quest", line: "The quest is done.", detail: null, badge: null, auto: true },
    });
    expect(html).toContain("Moves on by itself.");
    expect(html).toContain("● ● ○");
    expect(html.indexOf("data-quest-ticks")).toBeLessThan(html.indexOf("data-building-auto"));
    expect(html).not.toContain("The quest is done.");
    expect(html).not.toContain("data-building-option");
    expect(helpScreenFor({ table: { building: { quest: {} } } }, false)).toBe("quest-scene");
    expect(helpScreenFor({ table: { building: {} }, gear: { helpScreen: "play" } }, false)).toBe(
      "play",
    );
  });

  it("EV-06: the Ambush shows the toll as the one primary button and no Fight", () => {
    const html = render(
      building(
        {
          questId: "ambush",
          phase: "choose",
          track: { done: 0, total: 1 },
          optionId: null,
          options: [
            option({
              promptId: "t",
              optionId: "pay-the-toll",
              cost: { kind: "toll", amount: 10, hitPoints: 2, purse: 6 },
            }),
          ],
          pending: null,
          reveal: null,
          rewards: null,
        },
        [
          {
            promptId: "t",
            label: "Pay the toll (10 gold)",
            detail: null,
            enabled: true,
            reason: null,
          },
        ],
      ),
    );
    expect(html.match(/bt-primary/g)).toHaveLength(1);
    expect(html).toMatch(
      /class="bt-primary"[^>]*data-prompt-id="t"|data-prompt-id="t"[^>]*class="bt-primary"/,
    );
    expect(html).toContain("6 gold · 2 hit points each");
    expect(html).not.toContain("Fight");
    // Two options: neither is primary (no label decides it).
    const two = render(
      building(
        {
          questId: "herald",
          phase: "choose",
          track: { done: 0, total: 1 },
          optionId: null,
          options: [option({ promptId: "a" }), option({ promptId: "b" })],
          pending: null,
          reveal: null,
          rewards: null,
        },
        [
          { promptId: "a", label: "Next", detail: null, enabled: true, reason: null },
          { promptId: "b", label: "Take the job", detail: null, enabled: true, reason: null },
        ],
      ),
    );
    expect(two).not.toContain("bt-primary");
  });
});

describe("#850 the Fight screens are headed by the quest's name, never 'Scene'", () => {
  const fightScreen = (questId: string, optionId: string) =>
    render(
      building(
        {
          questId,
          phase: "choose",
          track: { done: 0, total: 1 },
          optionId: null,
          options: [option({ promptId: "f", optionId, fight: true })],
          pending: null,
          reveal: null,
          rewards: null,
        },
        [{ promptId: "f", label: "Fight", detail: null, enabled: true, reason: null }],
      ),
    );

  it.each([
    ["ambush", "fight", "Ambush", "The Ambush"],
    ["last-stand", "hold-the-gate", "Last Stand", "The Last Stand"],
  ])("%s: label %s, title %s", (questId, optionId, label, title) => {
    const html = fightScreen(questId, optionId);
    expect(html).toContain(`data-fight-label="">${label}<`);
    expect(html).toContain(`data-fight-title="">${title}<`);
    expect(html).not.toContain(">Scene<");
  });

  it("a quest with no name of its own still falls back to Scene", () => {
    const html = fightScreen("road", "fight");
    expect(html).toContain('data-fight-title="">Scene<');
  });
});

describe("#1528 building arrival acknowledgement and status on the iPad", () => {
  it("shows arrival, remaining moves, and confirmed skull count in the building menu", () => {
    const html = render({
      title: "Village",
      step: "menu",
      heroIds: ["hero-a"],
      prompt: "What will you do here?",
      options: [
        {
          promptId: "r",
          label: "Rest",
          detail: "tavern · +3 HP per move",
          enabled: true,
          reason: null,
        },
      ],
      result: null,
      holdMs: 4000,
      skulls: 0,
      movesLeft: 3,
      quest: null,
    });
    expect(html).toContain("data-building-status");
    expect(html).toContain("Inside Village");
    expect(html).toContain("3 moves left");
    expect(html).toContain("0 skulls");
  });

  it("shows unavailable (never 0) when moves or skulls are unknown", () => {
    const html = render({
      title: "Village",
      step: "menu",
      heroIds: ["hero-a"],
      prompt: "What will you do here?",
      options: [],
      result: null,
      holdMs: 4000,
      skulls: null,
      movesLeft: null,
      quest: null,
    });
    expect(html).toContain("Moves unavailable");
    expect(html).toContain("Skulls unavailable");
    expect(html).not.toContain("0 moves");
    expect(html).not.toContain("0 skulls");
  });
});
