import type { TowerTuning } from "./deal.ts";

/** The base tuning's `tower` block, for tests (packs/base/tuning.yaml). */
export const TOWER_TUNING: TowerTuning = {
  rooms: { kinds: ["guard", "trap", "shrine"], each: { n: 1, d: 3 }, third: "stair_guard" },
  guard: { level_offset: -2 },
  shrine: { hit_points: 2, once: true },
  trap: { hit_points: -2 },
  warden: { level: 5, counts_as: "any_foe" },
};
