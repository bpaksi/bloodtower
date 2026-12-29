import type { LoopRegistry } from "../../loop/types.ts";
import { battleLoop } from "../battle/play.ts";
import { caveLoop } from "../cave/loop.ts";
import { chapterLoop } from "../chapter/loop.ts";
import { dayLoop } from "../day/loop.ts";
import { campLoop } from "../encampment/loop.ts";
import { encounterLoop } from "../encounter/loop.ts";
import { fortressLoop } from "../fortress/loop.ts";
import { gameLoop } from "../game/loop.ts";
import { groupTurnLoop } from "../group-turn/loop.ts";
import { ruinsLoop } from "../ruins/loop.ts";
import { shrineLoop } from "../shrine/loop.ts";
import { tombLoop } from "../tomb/loop.ts";
import { towerLoop } from "../tower/loop.ts";
import { sessionLoop } from "./loop.ts";

export const SESSION_ROOT_LOOP_ID = "session";

export const createShellRegistry = (): LoopRegistry => ({
  session: sessionLoop as LoopRegistry[string],
  game: gameLoop as LoopRegistry[string],
  chapter: chapterLoop as LoopRegistry[string],
  day: dayLoop as LoopRegistry[string],
  "group-turn": groupTurnLoop as LoopRegistry[string],
  encounter: encounterLoop as LoopRegistry[string],
  battle: battleLoop as LoopRegistry[string],
  tomb: tombLoop as LoopRegistry[string],
  encampment: campLoop as LoopRegistry[string],
  ruins: ruinsLoop as LoopRegistry[string],
  cave: caveLoop as LoopRegistry[string],
  fortress: fortressLoop as LoopRegistry[string],
  shrine: shrineLoop as LoopRegistry[string],
  tower: towerLoop as LoopRegistry[string],
});
