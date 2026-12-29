import type { DungeonType } from "@dark-tower/pack-core";

/** What the encounter needs to start a dungeon: the loop, which is also its menu step's kind. */
export type DungeonLoop = { loopId: "tomb" };

/**
 * The quest types that play as their own dungeon loop. A new dungeon adds its entry here, its
 * member to `DungeonRecord`, and its loop. A type with no entry plays as its plain scene.
 */
export const DUNGEON_LOOPS: Partial<Record<DungeonType, DungeonLoop>> = {
  tomb: { loopId: "tomb" },
};
