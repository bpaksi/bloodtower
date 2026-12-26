import { describe, expect, it } from "vitest";
import { POTION, useItem } from "../../rules/items/index.ts";
import { buildBoardGraph } from "../chapter/board.ts";
import { initPlayState, type PlayState } from "../chapter/playState.ts";
import {
  configureDayClock,
  ensureClock,
  heroSheet,
  recordVisit,
  setHeroSheet,
} from "../day/clock.ts";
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

  it("reads pack tuning and restores old saves without NaN prices while preserving stock", () => {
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
    // Simulate an old save lacking the new tuning fields.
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
});
