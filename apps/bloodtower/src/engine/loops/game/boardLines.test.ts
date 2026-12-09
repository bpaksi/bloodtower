import { describe, expect, it } from "vitest";
import {
  BOARD_LINE_IDS,
  BOSS_LINES,
  bossBeatLine,
  LAST_CHOICE_LINES,
  lastChoiceLine,
  packedLine,
  QUEST_OPENING_LINES,
  QUEST_RESULT_LINES,
  questResultLine,
} from "./boardLines.ts";

/** #463: the Ruined Keep's voiced board lines and when the engine names each one. */

const ALL = { lines: BOARD_LINE_IDS, clips: BOARD_LINE_IDS };
const NONE = { lines: BOARD_LINE_IDS, clips: [] };

describe("#463 the board's voiced lines", () => {
  it("names a line only when the board has its file, and never for an old save", () => {
    expect(packedLine(ALL, BOSS_LINES.opening)).toBe("boss.opening~vo-01");
    expect(packedLine(NONE, BOSS_LINES.opening)).toBeNull();
    expect(packedLine(undefined, BOSS_LINES.opening)).toBeNull();
    expect(packedLine(ALL, undefined)).toBeNull();
  });

  it("C5/08: the Warden's phase beat and his fall speak; his other beats do not", () => {
    expect(bossBeatLine(ALL, "boss-phase")).toBe("board.phase~vo-01");
    expect(bossBeatLine(ALL, "victory")).toBe("board.falls~vo-01");
    for (const kind of ["round-won", "round-lost", "reward", "taken", "retreat", "fall"]) {
      expect(bossBeatLine(ALL, kind)).toBeNull();
    }
    expect(bossBeatLine(NONE, "boss-phase")).toBeNull();
  });

  it("C3/14: each result line follows its quest and option; the short toll stays a caption", () => {
    expect(questResultLine(ALL, "ambush", "fight", false)).toBe("ambush.fight-won~vo-01");
    expect(questResultLine(ALL, "lock", "walk-away", false)).toBe("lock.walked-away~vo-01");
    expect(questResultLine(ALL, "last-stand", "hold-the-gate", false)).toBe(
      "last-stand.fight-won~vo-01",
    );
    expect(questResultLine(ALL, "ambush", "pay-the-toll", false)).toBeNull();
    expect(questResultLine(ALL, "ambush", "fight", true)).toBeNull();
    expect(questResultLine(ALL, "last-stand", "rally-the-guard", false)).toBeNull();
    expect(questResultLine(ALL, "herald", "take-the-job", false)).toBeNull();
    expect(questResultLine(ALL, "lock", null, false)).toBeNull();
    expect(Object.keys(QUEST_RESULT_LINES).sort()).toEqual(["ambush", "last-stand", "lock"]);
    expect(QUEST_OPENING_LINES).toEqual({
      lock: "lock.opening~vo-01",
      "last-stand": "last-stand.opening~vo-01",
    });
  });

  it("C5/09: the first vote speaks the last choice's line, the second the tie's", () => {
    expect(lastChoiceLine(ALL, 1)).toBe(LAST_CHOICE_LINES.ask);
    expect(lastChoiceLine(ALL, 2)).toBe(LAST_CHOICE_LINES.tie);
    expect(lastChoiceLine(NONE, 1)).toBeNull();
  });
});
