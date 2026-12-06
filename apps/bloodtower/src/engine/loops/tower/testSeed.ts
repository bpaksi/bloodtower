import { tryChapters } from "../chapter/chapters.ts";
import { type PlayState, TEST_TOWER_WARDEN } from "../chapter/playState.ts";
import { openTower, roomsOf } from "./record.ts";

/**
 * TEST ONLY (C5/02): `~test-tower-warden`. The running chapter becomes the finale, the Tower is
 * unlocked and dealt from the game's seed, and every room below The Warden's is cleared, so the
 * next door is his and his fall ends the game. No marker, no change.
 *
 * `markers` and `gameSeed` are separate because a start seed carries its markers inside itself:
 * `stepShell` passes the one seed string as both when a story starts, where the markers come from
 * the seed and the Tower is dealt from the same seed. The marker check is a substring test, so a
 * seed that holds `~test-tower-warden` is both.
 */
export const applyTowerTestSeed = (play: PlayState, markers: string, gameSeed: string): void => {
  if (!markers.includes(TEST_TOWER_WARDEN)) return;
  const chapters = tryChapters(play);
  if (!chapters) throw new Error("The test Warden seed needs a running game with chapters.");
  const current = chapters.plan.chapters.find((row) => row.index === chapters.current);
  if (!current) throw new Error("The test Warden seed finds no running chapter.");
  chapters.plan = {
    ...chapters.plan,
    chapters: [current],
    c3EndAfterChapter1: false,
    c4EndAfterChapter3: false,
  };
  chapters.towerUnlocked = true;
  const record = openTower(play, gameSeed);
  record.cleared = roomsOf(record)
    .filter((room) => room.kind !== "warden")
    .map((room) => room.key);
};
