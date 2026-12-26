import { describe, expect, it } from "vitest";
import { POTION, useItem } from "../../rules/items/index.ts";
import { tuningRoot } from "../battle/fixtures.ts";
import { battleLoop } from "../battle/play.ts";
import { buildBoardGraph } from "../chapter/board.ts";
import { type ChapterPlan, configureChapters } from "../chapter/chapters.ts";
import { chapterLoop } from "../chapter/loop.ts";
import { bindPlayState, initPlayState, type PlayState } from "../chapter/playState.ts";
import {
  configureDayClock,
  ensureClock,
  heroSheet,
  recordVisit,
  setHeroSheet,
} from "../day/clock.ts";
import { configureQuests } from "../quest/store.ts";
import { TEST_STORY } from "../session/pack.ts";
import { bindShellState } from "../session/shellRef.ts";
import { initialShellState } from "../session/state.ts";
import { buildingModel, COPY } from "./menu.ts";
import {
  applyPick,
  bazaarStockAt,
  commitLive,
  ensurePicks,
  loadLive,
  openMenu,
  pickPrice,
  picksSaved,
  refreshBazaarStock,
  restorePicksStore,
} from "./picks.ts";

const makeBazaarPlay = (
  heroes: {
    id: string;
    role?: string;
    gold: number;
    hp?: number;
    max?: number;
    named?: string[];
  }[],
  tuningGold?: Record<string, unknown>,
): PlayState => {
  const board = buildBoardGraph({
    kingdoms: [{ id: "N", name: "North", label: "North" }],
    spaces: [
      {
        id: "N-bazaar",
        name: "North Bazaar",
        kingdom: "N",
        terrain: "plains",
        building: "bazaar",
        adjacent: ["N-citadel"],
      },
      {
        id: "N-citadel",
        name: "North Citadel",
        kingdom: "N",
        terrain: "plains",
        building: "citadel",
        adjacent: ["N-bazaar"],
      },
    ],
  });
  const play = initPlayState("bazaar-seed", {
    board,
    tuning: tuningGold ? { gold: tuningGold } : undefined,
    start: {
      mode: "all-same",
      space: "N-bazaar",
      assignments: heroes.map((h) => ({ hero: h.id, kingdom: "N" as const })),
    },
  });
  play.dayNumber = 1;
  configureDayClock(play, { supply: 10 });
  const roles: Record<string, string> = {};
  for (const h of heroes) {
    setHeroSheet(play, h.id, {
      helpingVirtues: 0,
      corruptions: h.named?.length ?? 0,
      ...(h.named ? { named: h.named } : {}),
      gold: h.gold,
      hp: { hp: h.hp ?? 6, max: h.max ?? 10 },
    });
    if (h.role) roles[h.id] = h.role;
  }
  ensurePicks(play).heroRoles = roles;
  return play;
};

describe("Bazaar 1.0 Healing potion (DEC-975, DEC-1037, #1162, #1163)", () => {
  it("sells Healing potion only at 8g flat, 2 stock/chapter, 1 move, refreshes at chapter start, and works in battle", () => {
    const play = makeBazaarPlay([
      { id: "hero-a", role: "fighter", gold: 20, hp: 5, max: 10 },
      { id: "hero-b", role: "healer", gold: 0, hp: 10, max: 10 },
      { id: "hero-c", role: "scout", gold: 0, hp: 10, max: 10 },
    ]);
    const groupId = play.groups[0]!.id;
    loadLive(play, groupId, 3);

    // 3 heroes still pay flat 8 gold in 1.0 (per_hero_above_two = 0).
    expect(pickPrice(play, groupId, "buy-potion")).toBe(8);
    expect(bazaarStockAt(play, "N-bazaar")).toBe(2);

    const model = buildingModel(play, { groupId, movesLeft: 3 }, (id) => id);
    const potionOpt = model.options.find((o) => o.label === COPY.buyPotion);
    expect(potionOpt?.enabled).toBe(true);
    expect(potionOpt?.detail).toBe("8 gold · 1 move · 2 left");

    // Buy 1st potion.
    const buy1 = applyPick(play, "seed-1", groupId, "buy-potion", { heroId: "hero-a" });
    expect(buy1.ok).toBe(true);
    expect(bazaarStockAt(play, "N-bazaar")).toBe(1);
    expect(heroSheet(ensureClock(play), "hero-a").items).toEqual([POTION]);
    expect(commitLive(play, groupId)).toBe(2);
    expect(heroSheet(ensureClock(play), "hero-a").gold).toBe(12);

    // Buy 2nd potion -> Sold out.
    loadLive(play, groupId, 2);
    const buy2 = applyPick(play, "seed-1", groupId, "buy-potion", { heroId: "hero-a" });
    expect(buy2.ok).toBe(true);
    expect(bazaarStockAt(play, "N-bazaar")).toBe(0);

    const soldModel = buildingModel(play, { groupId, movesLeft: 1 }, (id) => id);
    const soldOpt = soldModel.options.find((o) => o.label === COPY.buyPotion);
    expect(soldOpt?.enabled).toBe(false);
    expect(soldOpt?.detail).toBe(COPY.buyPotionSoldOut);
    expect(soldOpt?.reason).toBe(COPY.buyPotionSoldOut);

    const buy3 = applyPick(play, "seed-1", groupId, "buy-potion", { heroId: "hero-a" });
    expect(buy3).toEqual({ ok: false, reason: "sold-out" });

    // Drink bought potion -> heals hero-a.
    const used = useItem(play, groupId, "hero-a", POTION);
    expect(used.ok).toBe(true);
    if (used.ok) expect(used.hp).toBeGreaterThan(5);

    // Chapter-start refresh restores stock to 2.
    refreshBazaarStock(play);
    expect(bazaarStockAt(play, "N-bazaar")).toBe(2);
  });

  it("applies Silver Tongue (6g), Tempted + Silver Tongue (8g), disables on short gold, and respects DEC-093 1-skull", () => {
    const play = makeBazaarPlay([{ id: "hero-f", role: "bard", gold: 5, named: ["tempted"] }]);
    const groupId = play.groups[0]!.id;
    loadLive(play, groupId, 2);

    // Silver Tongue (6g) + Tempted (+2g) = 8g.
    expect(pickPrice(play, groupId, "buy-potion")).toBe(8);
    const shortModel = buildingModel(play, { groupId, movesLeft: 2 }, (id) => id);
    const opt = shortModel.options.find((o) => o.label === COPY.buyPotion);
    expect(opt?.enabled).toBe(false);
    expect(opt?.reason).toBe(COPY.buyPotionShortGold);

    // Without Tempted, Silver Tongue is 6g.
    setHeroSheet(play, "hero-f", {
      helpingVirtues: 0,
      corruptions: 0,
      gold: 6,
      hp: { hp: 8, max: 10 },
    });
    loadLive(play, groupId, 2);
    expect(pickPrice(play, groupId, "buy-potion")).toBe(6);

    // DEC-093: 1 skull on the Bazaar removes its single pick above Cleanse.
    recordVisit(play, groupId, "N-bazaar", 1);
    const menuWithSkull = openMenu(play, groupId);
    expect(menuWithSkull.ok).toBe(true);
    if (menuWithSkull.ok) {
      expect(menuWithSkull.entries.some((e) => e.id === "buy-potion")).toBe(false);
      expect(menuWithSkull.entries.some((e) => e.id === "cleanse")).toBe(true);
    }
  });

  it("reads pack tuning and restores old saves without NaN prices while preserving stock across Continue", () => {
    // 1. Default stock (2) -> buy 1 -> stock is 1 -> restore onto a fresh play -> must stay 1 (not reset to default 2).
    const defaultPlay = makeBazaarPlay([{ id: "hero-a", role: "fighter", gold: 20 }]);
    const defaultGroup = defaultPlay.groups[0]!.id;
    loadLive(defaultPlay, defaultGroup, 2);
    expect(bazaarStockAt(defaultPlay, "N-bazaar")).toBe(2);
    expect(
      applyPick(defaultPlay, "seed-c", defaultGroup, "buy-potion", { heroId: "hero-a" }).ok,
    ).toBe(true);
    expect(bazaarStockAt(defaultPlay, "N-bazaar")).toBe(1);

    const savedDefault = picksSaved(defaultPlay);
    const freshPlay = makeBazaarPlay([{ id: "hero-a", role: "fighter", gold: 12 }]);
    restorePicksStore(freshPlay, savedDefault);
    expect(bazaarStockAt(freshPlay, "N-bazaar")).toBe(1);

    // 2. Pack tuning + old save lacking new tuning keys restores cleanly without NaN.
    const play = makeBazaarPlay([{ id: "hero-a", role: "fighter", gold: 20 }], {
      bazaar_potion: 9,
      bazaar_stock: 3,
      per_hero_above_two: 0,
    });
    const groupId = play.groups[0]!.id;
    loadLive(play, groupId, 2);
    expect(pickPrice(play, groupId, "buy-potion")).toBe(9);
    expect(bazaarStockAt(play, "N-bazaar")).toBe(3);

    applyPick(play, "seed-2", groupId, "buy-potion", { heroId: "hero-a" });
    const saved = picksSaved(play);
    const oldSaved = structuredClone(saved) as unknown as Record<string, unknown>;
    const oldTuning = { ...(saved.tuning as Record<string, unknown>) };
    delete oldTuning.bazaarPotion;
    delete oldTuning.bazaarStock;
    delete oldTuning.perHeroAboveTwo;
    oldSaved.tuning = oldTuning;

    restorePicksStore(play, oldSaved as typeof saved);
    expect(Number.isNaN(pickPrice(play, groupId, "buy-potion"))).toBe(false);
    expect(pickPrice(play, groupId, "buy-potion")).toBe(8);
    expect(bazaarStockAt(play, "N-bazaar")).toBe(2);
  });

  it("refreshes Bazaar stock in chapterLoop.enter (fresh chapter only, not resumed) and allows drinking bought potion in battle", () => {
    const play = makeBazaarPlay([{ id: "hero-a", role: "fighter", gold: 20, hp: 5, max: 10 }]);
    const groupId = play.groups[0]!.id;
    const shell = initialShellState({ sessionId: "s-bazaar", seed: "seed-bazaar" });
    shell.boundStoryId = TEST_STORY.card.id;
    shell.stories = [
      {
        ...TEST_STORY,
        heroes: TEST_STORY.heroes.map((h) => ({
          ...h,
          card: { ...(h.card ?? { role: "fighter", summary: "" }), fight: 2 },
        })),
      },
    ];
    shell.play = play;
    bindShellState(shell);
    bindPlayState(play);
    try {
      configureQuests(play, {});
      const plan: ChapterPlan = {
        chapters: [
          { id: "c1", index: 1, kingdoms: ["N"], quests: [] },
          { id: "c2", index: 2, kingdoms: ["N"], quests: [] },
        ],
        seals: [],
        sealBreakMin: 0,
        foeLevel: { chapter1: 1, perChapter: 1 },
      };
      const store = configureChapters(play, plan, { startChapter: 1 });
      store.entered = [1];

      // Buy both potions in chapter 1 -> stock hits 0.
      loadLive(play, groupId, 2);
      expect(applyPick(play, "seed-bazaar", groupId, "buy-potion", { heroId: "hero-a" }).ok).toBe(
        true,
      );
      expect(applyPick(play, "seed-bazaar", groupId, "buy-potion", { heroId: "hero-a" }).ok).toBe(
        true,
      );
      expect(bazaarStockAt(play, "N-bazaar")).toBe(0);

      // Resumed chapter 1 does NOT refresh stock.
      store.resumed = true;
      chapterLoop.enter({} as never);
      expect(bazaarStockAt(play, "N-bazaar")).toBe(0);

      // Fresh chapter 2 enter DOES refresh stock back to 2.
      store.current = 2;
      store.resumed = false;
      chapterLoop.enter({} as never);
      expect(bazaarStockAt(play, "N-bazaar")).toBe(2);

      // Enter a real battle and drink the bought Healing potion.
      play.content.tuning = tuningRoot();
      play.childInput = { kind: "battle", groupId, canRetreat: true, disaster: false };
      const battleLocal = battleLoop.enter({} as never);
      expect(battleLocal.groupId).toBe(groupId);
      const drank = useItem(play, groupId, "hero-a", POTION);
      expect(drank.ok).toBe(true);
      if (drank.ok) expect(drank.hp).toBeGreaterThan(5);
    } finally {
      bindPlayState(null);
    }
  });
});
