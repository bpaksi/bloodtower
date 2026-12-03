import type { TombTuning } from "./layout.ts";

/** packs/base/tuning.yaml `tomb`, for tests. */
export const TOMB_TUNING: TombTuning = {
  rooms: { short: { min: 4, max: 5 }, standard: { min: 6, max: 7 }, guardian_included: true },
  deal: { nothing: 40, battle: 30, trap: 30, at_least_battle: 1, at_least_trap: 1 },
  guardian: { level_up: 1 },
  listen_wrong: { n: 1, d: 5 },
};
