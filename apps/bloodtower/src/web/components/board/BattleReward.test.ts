import {
  battleSceneSchema,
  type DeviceView,
  type BattleScene as Scene,
} from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HELP_LINES, helpScreenFor } from "../device/gearMenu.ts";
import { RewardTaker, showsBattleEnd } from "../device/RewardTaker.tsx";
import { BattleScene } from "./BattleScene.tsx";
import { retreatCost } from "./RetreatResult.tsx";

/** C4/11: the battle's end on the Story board (BattleReward, RetreatResult) and the iPad (RewardTaker). */

const hero = (id: string, name: string) => ({
  heroId: id,
  name,
  hp: { hp: 10, max: 10 },
  out: false,
  corruptions: 0,
  picked: false,
  pickLabel: null,
  canGuard: false,
  spells: [],
  cursed: null,
  marked: false,
});

type End = NonNullable<Scene["end"]>;
type Beat = NonNullable<Scene["beat"]>;

const end = (over: Partial<End> = {}): End => ({
  kind: "won",
  gold: 4,
  card: { id: "potion", name: "Healing potion", placeholder: true },
  takenBy: null,
  give: [
    { heroId: "hero-a", name: "Hero A", promptId: "battle-give--hero-a--r1" },
    { heroId: "hero-b", name: "Hero B", promptId: "battle-give--hero-b--r1" },
  ],
  lost: 0,
  lastHit: null,
  moveSpent: false,
  fallen: [],
  foeLevel: null,
  purse: [
    { heroId: "hero-a", gold: 2 },
    { heroId: "hero-b", gold: 2 },
  ],
  ...over,
});

const scene = (kind: Beat["kind"], endOver: Partial<End> = {}, waitsForPick = false): Scene =>
  battleSceneSchema.parse({
    battleId: "hero-a-day-1",
    groupId: "hero-a",
    stage: "beat",
    round: 1,
    canRetreat: true,
    guard: null,
    foe: { id: "foe-level-2", name: "Barrow Wights", level: 2, wounds: 3, start: 9, traits: [] },
    heroes: [hero("hero-a", "Hero A"), hero("hero-b", "Hero B")],
    waiting: [],
    choice: null,
    warn: [],
    pickFor: [],
    beat: {
      kind,
      round: 1,
      heroId: kind === "taken" ? (endOver.takenBy ?? null) : null,
      cut: null,
      hit: null,
      holdMs: 4000,
      lineId: null,
      waitsForPick,
    },
    end: end(endOver),
    horn: true,
    lastRound: null,
  });

const board = (s: Scene) => renderToStaticMarkup(createElement(BattleScene, { scene: s }));
const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const view = (s: Scene, open = true): DeviceView =>
  ({
    screen: "play",
    heroes: [{ id: "hero-a", name: "Hero A", held: true }],
    actions: s.end?.give.map((row) => ({
      promptId: row.promptId,
      actionId: "battle",
      label: `Give to ${row.name}`,
      open,
    })),
    table: { battle: s },
  }) as unknown as DeviceView;

const pad = (s: Scene, open = true) =>
  renderToStaticMarkup(
    createElement(RewardTaker, { view: view(s, open), scene: s, live: true, onAct: () => {} }),
  );

describe("EV-01 the reward Reveal shows the gold and the card", () => {
  it("a card win: the victory line, who takes it, the gold and the card", () => {
    const markup = board(scene("reward", {}, true));
    expect(text(markup)).toContain("Victory. You found 4 gold and a card.");
    expect(text(markup)).toContain("Who takes Healing potion?");
    expect(markup).toContain('data-reveal-gold="4"');
    expect(markup).toContain('data-reveal-card="potion"');
    // The Reveal waits for the pick: no "Moves on by itself." under it (EV-12).
    expect(text(markup)).not.toContain("Moves on by itself.");
  });

  it("a level-3 win shows the gold and no card", () => {
    const markup = board(scene("reward", { gold: 6, card: null, give: [] }));
    expect(text(markup)).toContain("Victory. You found 6 gold.");
    expect(markup).not.toContain("data-reveal-card");
    expect(text(markup)).toContain("Moves on by itself.");
  });

  it("Card taken reads `{hero} takes {item}.` and moves on by itself", () => {
    const markup = board(scene("taken", { takenBy: "hero-b", give: [] }));
    expect(text(markup)).toContain("Hero B takes Healing potion.");
    expect(text(markup)).toContain("Moves on by itself.");
  });
});

describe("EV-02, EV-06 who takes the card is picked on the iPad", () => {
  it("one Give to per present hero while the pick is open", () => {
    const markup = pad(scene("reward", {}, true));
    expect(markup).toContain('data-reward-taker="give"');
    expect(text(markup)).toContain("Give to Hero A");
    expect(text(markup)).toContain("Give to Hero B");
  });

  it("a closed pick's buttons are disabled", () => {
    const markup = pad(scene("reward", {}, true), false);
    expect(markup.match(/disabled=""/g)?.length).toBe(2);
  });

  it("no pick (a lone hero, or Card taken): no button, the board and the tick", () => {
    for (const s of [
      scene("reward", { takenBy: "hero-a", give: [] }),
      scene("taken", { takenBy: "hero-a" }),
    ]) {
      const markup = pad(s);
      expect(markup).not.toContain("<button");
      expect(text(markup)).toContain("See the Story board.");
      expect(text(markup)).toContain("Moves on by itself.");
    }
  });
});

describe("EV-03, EV-05 the retreat and fall results show their cost", () => {
  it("a retreat with a step-up: the cost, the step-up line and `[data-foe-level]` 2 → 3", () => {
    const markup = board(
      scene("retreat", {
        kind: "retreated",
        gold: 0,
        card: null,
        give: [],
        lastHit: 2,
        foeLevel: { from: 2, to: 3 },
      }),
    );
    expect(text(markup)).toContain("You fell back. It cost 2 hit points.");
    expect(text(markup)).toContain("The foe grows stronger.");
    expect(markup).toContain('data-foe-level="2 → 3"');
    expect(text(markup)).toContain("Foe level 2 → 3");
    expect(markup).toContain("data-foe-painting");
  });

  it("no step-up: no step-up line and no level chip", () => {
    const markup = board(
      scene("retreat", {
        kind: "retreated",
        gold: 0,
        card: null,
        give: [],
        lastHit: 1,
        foeLevel: { from: 2, to: 2 },
      }),
    );
    expect(text(markup)).toContain("You fell back. It cost 1 hit point.");
    expect(text(markup)).not.toContain("The foe grows stronger.");
    expect(markup).not.toContain("data-foe-level");
  });

  it("a fall names each fallen hero and what it cost; the heroes show their gold", () => {
    const markup = board(
      scene("fall", {
        kind: "fallen",
        gold: 0,
        card: null,
        give: [],
        lost: 5,
        fallen: ["hero-a", "hero-b"],
        foeLevel: { from: 3, to: 3 },
        purse: [
          { heroId: "hero-a", gold: 22 },
          { heroId: "hero-b", gold: 0 },
        ],
      }),
    );
    expect(text(markup)).toContain("Hero A and Hero B fell. It cost 5 gold.");
    expect(markup).toContain('data-hero-gold="hero-a" data-gold="22"');
    expect(markup).toContain('data-hero-gold="hero-b" data-gold="0"');
  });

  it("the retreat's cost names a spent move (DEC-313)", () => {
    expect(retreatCost(3, true)).toBe("3 hit points and a move");
    expect(retreatCost(null, true)).toBe("a move");
  });
});

describe("EV-07, EV-09 every C4/11 state shows the reward-and-retreat help sheet", () => {
  it("the help screen and its exact line", () => {
    for (const kind of ["reward", "taken", "retreat", "fall"] as const) {
      expect(showsBattleEnd(scene(kind))).toBe(true);
    }
    expect(helpScreenFor({ screen: "play" }, false, "reward-and-retreat")).toBe(
      "reward-and-retreat",
    );
    expect(HELP_LINES["reward-and-retreat"]).toBe(
      "Tap Give to {hero} on an iPad to choose who takes the card.",
    );
  });
});
