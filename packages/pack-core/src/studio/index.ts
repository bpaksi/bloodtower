// The Node-only headless asset studio: `@dark-tower/pack-core/studio`. It reads and writes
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
export {
  type BeatClip,
  type BeatPart,
  type BeatPiece,
  type BeatReport,
  beatIds,
  beatText,
  findBeat,
  reportBeat,
  towerWords,
} from "./beat/report.ts";
export { COMMANDS, RENDERER_ENV, runStudio, type StudioIo } from "./cli.ts";
export { adoptGlow, attachGlow, type Glow, glowId, glowOf } from "./glow.ts";
export {
  buildJob,
  isMakeable,
  JOB_FORMAT,
  type JobItem,
  type JobSlot,
  type JobSpeaker,
  KIND_DIR,
  ONLY_KINDS,
  type Only,
  type StudioJob,
  targetFor,
  writeJob,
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
export { type QaIssue, type QaReport, qaPack } from "./qa.ts";
export { type RedoResult, recordRedo } from "./redo.ts";
export {
  commandRenderer,
  type Failure,
  importMedia,
  type MakeResult,
  makeableItems,
  type Renderer,
  type RenderRequest,
  renderPack,
} from "./render.ts";
export { renderAsset, type SingleResult } from "./single.ts";
