import type { CaveLocal } from "../cave/loop.ts";
import type { ChapterLocal } from "../chapter/loop.ts";
import type { DayLocal } from "../day/loop.ts";
import type { CampLocal } from "../encampment/loop.ts";
import type { EncounterLocal } from "../encounter/loop.ts";
import type { FortressLocal } from "../fortress/loop.ts";
import type { GroupTurnLocal } from "../group-turn/loop.ts";
import type { RuinsLocal } from "../ruins/loop.ts";
import type { ShrineLocal } from "../shrine/loop.ts";
import type { TombLocal } from "../tomb/loop.ts";
import type { TowerLocal } from "../tower/loop.ts";
import type { ShellState } from "./state.ts";

/**
 * Binding the shell wipes the offers, and a pause or a piece check replaces them. Every play loop
 * that offers once and waits has its flag cleared here, so it offers again on its next pass.
 * Nothing is pressed for the table. A battle offers on every pass and needs no flag.
 */
export const reofferLoopPrompts = (state: ShellState): void => {
  for (const frame of state.loops.stack) {
    if (frame.loopId === "group-turn") {
      frame.local = { ...(frame.local as GroupTurnLocal), awaitingPress: false };
    } else if (frame.loopId === "encounter") {
      frame.local = {
        ...(frame.local as EncounterLocal),
        awaitingLeave: false,
        awaitingPress: false,
      };
    } else if (frame.loopId === "tomb") {
      frame.local = { ...(frame.local as TombLocal), awaitingPress: false };
    } else if (frame.loopId === "encampment") {
      frame.local = { ...(frame.local as CampLocal), awaitingPress: false };
    } else if (frame.loopId === "ruins") {
      frame.local = { ...(frame.local as RuinsLocal), awaitingPress: false };
    } else if (frame.loopId === "shrine") {
      frame.local = { ...(frame.local as ShrineLocal), awaitingPress: false };
    } else if (frame.loopId === "cave") {
      frame.local = { ...(frame.local as CaveLocal), awaitingPress: false };
    } else if (frame.loopId === "fortress") {
      frame.local = { ...(frame.local as FortressLocal), awaitingPress: false };
    } else if (frame.loopId === "tower") {
      frame.local = { ...(frame.local as TowerLocal), awaitingPress: false };
    } else if (frame.loopId === "chapter") {
      // Set the table's Done or a freed skull's prompt (C3/15, EV-23).
      frame.local = { ...(frame.local as ChapterLocal), awaitingPress: false };
    } else if (frame.loopId === "day") {
      const local = frame.local as DayLocal;
      if (local.phase !== "groups" && local.phase !== "done" && local.phase !== "check") {
        frame.local = { ...local, awaitingPress: false };
      }
    }
  }
};
