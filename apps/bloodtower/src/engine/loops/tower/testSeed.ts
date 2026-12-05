import { tryChapters } from "../chapter/chapters.ts";
import { type PlayState, TEST_TOWER_WARDEN } from "../chapter/playState.ts";
import { openTower, roomsOf } from "./record.ts";

/**
 * TEST ONLY (C5/02): `~test-tower-warden`. The Tower is unlocked and dealt from the game's seed, and
 * every room below the adversary's is cleared, so the next door is theirs. No marker, no change.
 */
export const applyTowerTestSeed = (play: PlayState, markers: string, gameSeed: string): void => {
  if (!markers.includes(TEST_TOWER_WARDEN)) return;
  const chapters = tryChapters(play);
  if (!chapters) throw new Error("The test Warden seed needs a running game with chapters.");
  chapters.towerUnlocked = true;
  const record = openTower(play, gameSeed);
  record.cleared = roomsOf(record)
    .filter((room) => room.kind !== "warden")
    .map((room) => room.key);
};
