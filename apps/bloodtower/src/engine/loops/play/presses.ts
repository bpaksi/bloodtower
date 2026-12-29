import type { LoopFrame } from "../../loop/types.ts";
import { BATTLE_ACTION, type BattleLocal, handleBattlePress } from "../battle/play.ts";
import { CAVE_ACTION, type CaveLocal, handleCavePress } from "../cave/loop.ts";
import { type ChapterLocal, handleChapterPress } from "../chapter/loop.ts";
import type { DayLocal } from "../day/loop.ts";
import { handleDayPress } from "../day/press.ts";
import { CAMP_ACTION, type CampLocal, handleCampPress } from "../encampment/loop.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import { handleBuildingPress, handleEncounterLeave } from "../encounter/loop.ts";
import { FORTRESS_ACTION, type FortressLocal, handleFortressPress } from "../fortress/loop.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import { handleGroupTurnPress } from "../group-turn/loop.ts";
import { handleRuinsPress, RUINS_ACTION, type RuinsLocal } from "../ruins/loop.ts";
import { LAST_CHOICE_ACTION } from "../scene/vote.ts";
import { handleShrinePress, SHRINE_ACTION, type ShrineLocal } from "../shrine/loop.ts";
import { handleTombPress, TOMB_ACTION, type TombLocal } from "../tomb/loop.ts";
import {
  handleLastChoicePress,
  handleTowerPress,
  TOWER_ACTION,
  type TowerLocal,
} from "../tower/loop.ts";

export const updatePlayFrameOnPress = (
  stack: LoopFrame[],
  promptId: string,
  actionId: string,
  deviceId?: string,
): void => {
  const top = stack.at(-1);
  if (!top) return;

  if (top.loopId === "battle") {
    // C4: Fight or Retreat, a hero's pick, a change of pick and "Pick for" (first press wins).
    if (actionId === BATTLE_ACTION) {
      top.local = handleBattlePress(top.local as BattleLocal, promptId, deviceId);
    }
    return;
  }

  if (top.loopId === "tomb") {
    // C4/06: listen, a corridor, Leave, who takes the fall and who takes the guardian's item.
    if (actionId === TOMB_ACTION) top.local = handleTombPress(top.local as TombLocal, promptId);
    return;
  }

  if (top.loopId === "encampment") {
    // MEC-028: a choice, Calm them, Leave, the die's face and who takes what.
    if (actionId === CAMP_ACTION) top.local = handleCampPress(top.local as CampLocal, promptId);
    return;
  }

  if (top.loopId === "ruins") {
    // MEC-030: a search, a hint, an answer, and the vault's own presses.
    if (actionId === RUINS_ACTION) {
      top.local = handleRuinsPress(top.local as RuinsLocal, promptId);
    }
    return;
  }

  if (top.loopId === "shrine") {
    // MEC-031: an altar, Offer or Back, who pays and who carries, Leave.
    if (actionId === SHRINE_ACTION) {
      top.local = handleShrinePress(top.local as ShrineLocal, promptId);
    }
    return;
  }

  if (top.loopId === "cave") {
    // MEC-027: Track, Advance, Lure, Leave and who takes the prize.
    if (actionId === CAVE_ACTION) top.local = handleCavePress(top.local as CaveLocal, promptId);
    return;
  }

  if (top.loopId === "fortress") {
    // MEC-029: an assault, the rush, a key, a breach, Leave and who takes the prize.
    if (actionId === FORTRESS_ACTION) {
      top.local = handleFortressPress(top.local as FortressLocal, promptId);
    }
    return;
  }

  if (top.loopId === "tower") {
    // C5/01: open, climb, rest, retreat.
    if (actionId === TOWER_ACTION) top.local = handleTowerPress(top.local as TowerLocal, promptId);
    // C5/03: one hero's vote in the end hook's scene.
    if (actionId === LAST_CHOICE_ACTION) {
      top.local = handleLastChoicePress(top.local as TowerLocal, promptId, deviceId);
    }
    return;
  }

  if (top.loopId === "group-turn") {
    top.local = handleGroupTurnPress(top.local as GroupTurnLocal, promptId, actionId);
    return;
  }

  if (top.loopId === "encounter") {
    const local = top.local as EncounterLocal;
    if (actionId === "leave" && promptId === `leave--${local.groupId}`) {
      handleEncounterLeave(local.groupId);
      top.local = { ...local, left: true, awaitingPress: false };
    } else if (actionId === "build") {
      top.local = handleBuildingPress(local, promptId);
    }
    return;
  }

  if (top.loopId === "chapter") {
    // Set the table's Done, or a freed skull placed (C3/15, PT-21).
    top.local = handleChapterPress(top.local as ChapterLocal, promptId, actionId);
    return;
  }

  if (top.loopId === "day") {
    top.local = handleDayPress(top.local as DayLocal, promptId, actionId);
  }
};
