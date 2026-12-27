import { describe, expect, it } from "vitest";
import { tuningRoot } from "../../loops/battle/fixtures.ts";
import {
  type BattleTuning,
  battleTuningFrom,
  DEFAULT_ODDS_BANDS,
  fallGoldLoss,
  foeWounds,
  oddsBandsOf,
  rewardGold,
  roughOdds,
  roundOdds,
  wonRoundCut,
} from "./index.ts";

describe("battle rules (DEC-703 placeholders)", () => {
  const t = battleTuningFrom(tuningRoot(30));
  it("foe count is 4 a level, +1 per hero after the first", () => {
    expect(foeWounds(t, 2, 1)).toBe(8);
    expect(foeWounds(t, 4, 2)).toBe(17);
  });
  it("round odds are strength / (strength + level x heroes / 2), kept between 10% and 90%", () => {
    expect(roundOdds(t, 3, 2, 2)).toBeCloseTo(3 / 5);
    expect(roundOdds(t, 0, 2, 2)).toBeCloseTo(0.1);
    expect(roundOdds(t, 100, 1, 1)).toBeCloseTo(0.9);
  });
  it("rough odds read Grim, Even or Good from tunable cutoffs (DEC-312, #1399)", () => {
    expect(t.oddsBands).toEqual(DEFAULT_ODDS_BANDS);
    expect(roughOdds(t, 0.41)).toBe("Grim");
    expect(roughOdds(t, 0.42)).toBe("Even");
    expect(roughOdds(t, 0.63)).toBe("Even");
    expect(roughOdds(t, 0.64)).toBe("Good");

    const custom = battleTuningFrom({
      battle: {
        silent_seat_seconds: 30,
        round_odds: { grim_max_percent: 35, even_max_percent: 70 },
      },
    });
    expect(custom.oddsBands).toEqual({ grimMax: 0.35, evenMax: 0.7 });
    expect(roughOdds(custom, 0.36)).toBe("Even");
    expect(roughOdds(custom, 0.69)).toBe("Even");
    expect(roughOdds(custom, 0.7)).toBe("Good");
  });
  it("throws on invalid explicit odds bands and falls back safely for pre-PR checkpoints", () => {
    for (const round_odds of [
      { grim_max_percent: 64, even_max_percent: 64 },
      { grim_max_percent: 70, even_max_percent: 60 },
      { grim_max_percent: 0, even_max_percent: 60 },
      { grim_max_percent: 40, even_max_percent: 100 },
      { grim_max_percent: 42.5, even_max_percent: 64 },
    ]) {
      expect(() => battleTuningFrom({ battle: { silent_seat_seconds: 30, round_odds } })).toThrow(
        /round_odds/,
      );
    }
    const legacy = { ...t } as Partial<BattleTuning>;
    delete legacy.oddsBands;
    expect(oddsBandsOf(legacy as BattleTuning)).toEqual(DEFAULT_ODDS_BANDS);
    expect(roughOdds(legacy as BattleTuning, 0.5)).toBe("Even");
  });
  it("a won round cuts half, rounded up, at least 2", () => {
    expect(wonRoundCut(t, 3)).toBe(2);
    expect(wonRoundCut(t, 9)).toBe(5);
    expect(wonRoundCut(t, 1)).toBe(2);
  });
  it("gold: 2 a level won (double for a disaster), 2 a level lost", () => {
    expect(rewardGold(t, 3, false)).toBe(6);
    expect(rewardGold(t, 3, true)).toBe(12);
    expect(fallGoldLoss(t, 2)).toBe(4);
  });
  it("the silent-seat seconds come from the file's battle block, never from the engine", () => {
    expect(t.silentSeatSeconds).toBe(30);
    expect(battleTuningFrom(tuningRoot(10)).silentSeatSeconds).toBe(10);
    expect(() => battleTuningFrom(tuningRoot(null))).toThrow(/silent_seat_seconds/);
  });
});
