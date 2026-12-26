// The Node-only part that works on a pack's files: `@dark-tower/pack-core/studio`. It reads and writes
// pack-v3 Source Pack folders, so it is never exported from the package root. Nothing in it
// approves an asset: every take it records is a draft (DEC-384).

export {
  type AddLayer,
  type AddPlace,
  type AddRequest,
  type AddResult,
  addPiece,
} from "./beat/add.ts";
export { type BeatCheck, checkBeat } from "./beat/check.ts";
export { BEAT_USAGE, type BeatIo, beatArgs, parseMs, runBeat } from "./beat/cli.ts";
export { draftGuard, type GuardItem, type GuardReport } from "./beat/draft-guard.ts";
export { soundMs } from "./beat/duration.ts";
export { compilerErrors, timelineId } from "./beat/edit.ts";
export {
  addEffect,
  addTowerCue,
  type ClipResult,
  type EffectRequest,
  type EndingRequest,
  setEnding,
  type TowerRequest,
  type TowerResult,
} from "./beat/living.ts";
export {
  type BeatClip,
  type BeatPart,
  type BeatPiece,
  type BeatReport,
  beatIds,
  beatText,
  endingWords,
  findBeat,
  reportBeat,
  towerWords,
} from "./beat/report.ts";
export { adoptGlow, attachGlow, type Glow, glowId, glowOf } from "./glow.ts";
export {
  buildJob,
  isMakeable,
  JOB_FORMAT,
  type JobItem,
  type JobSlot,
  type JobSpeaker,
  KIND_DIR,
  type StudioJob,
  targetFor,
} from "./job.ts";
export {
  type LineJson,
  lineJsonSchema,
  lineTimingFile,
  MOUTH_SHAPES,
  parseLineJson,
  readLineJson,
} from "./line.ts";
export { findNeeds, type Gap, type Need } from "./needs.ts";
export {
  errorText,
  loadStudioPack,
  ownsAsset,
  STUDIO_CODE,
  StudioError,
  type StudioPack,
  saveStudioPack,
} from "./pack.ts";
export { AI_SIZES } from "./picture-profile.ts";
export { type RedoResult, recordRedo } from "./redo.ts";
export { type Renderer, type RenderRequest, renderAsset, type SingleResult } from "./single.ts";
