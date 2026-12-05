import { createRng } from "@dark-tower/rng";
import { tuningSchema } from "../../../protocols/pack-v2/base.ts";

/*
 * MEC-076 .4 (DEC-566, DEC-702): the Tower's three levels of three rooms, dealt from the game's seed
 * on the first visit and then kept (Q-C5-11). Every number comes from the base tuning's `tower`.
 */

export const TOWER_LEVELS = ["basement", "main", "tower"] as const;
export type TowerLevel = (typeof TOWER_LEVELS)[number];

export type TowerRoomKind = "guard" | "trap" | "shrine" | "stair_guard" | "warden";

export type TowerTuning = ReturnType<typeof tuningSchema.shape.tower.parse>;

export type TowerLayout = {
  /** Three rooms per level, in the order they are opened. */
  levels: TowerRoomKind[][];
  /** Every guard and stair guard: the adversary's level less 2 (DEC-702). */
  guardLevel: number;
};

/** The base tuning's `tower` block, or an error that names the missing piece. */
export const towerTuningFrom = (tuning: unknown): TowerTuning => {
  const parsed = tuningSchema.shape.tower.safeParse((tuning as { tower?: unknown } | null)?.tower);
  if (!parsed.success) {
    throw new Error(
      `The Tower needs the base tuning's "tower" numbers, which the story did not give: ${parsed.error.message}`,
    );
  }
  return parsed.data;
};

export const dealTower = (seed: string, tuning: TowerTuning): TowerLayout => {
  const rng = createRng(seed);
  const { kinds, each, third } = tuning.rooms;
  if (kinds.length * each.n !== each.d) {
    throw new Error(
      `The Tower's room odds ${each.n} in ${each.d} do not cover its ${kinds.length}.`,
    );
  }
  const dealt = (): TowerRoomKind => {
    const kind = kinds[Math.floor((rng.int(1, each.d) - 1) / each.n)];
    if (!kind) throw new Error("The Tower's room deal landed on no kind.");
    return kind;
  };
  return {
    levels: TOWER_LEVELS.map((_, at) => [
      dealt(),
      dealt(),
      // The last level's last room is the adversary (DEC-566).
      at === TOWER_LEVELS.length - 1 ? "warden" : third,
    ]),
    guardLevel: tuning.warden.level + tuning.guard.level_offset,
  };
};
