// The Node-only pack-v3 compiler: `@dark-tower/pack-core/compiler`. It reads and writes files, so
// it is never exported from the package root; engine, web and stage-player code read compiled
// packs only (scripts/check-imports.mjs enforces this).
export type { CompileMode } from "./checks.ts";
export {
  type CompileOptions,
  type CompileResult,
  checkSources,
  compilePack,
  MANIFEST_FILE,
  SOURCE_FILE,
  type SourceCheck,
} from "./compile.ts";
export { assetCycles } from "./cycles.ts";
export { type ImageSize, imageSize } from "./image-size.ts";
export type { CompileIssue, Severity } from "./issues.ts";
export { CACHE_FILE, MEDIA_EXTENSIONS, type MediaSync } from "./media.ts";
export { type MergedPack, mergePacks } from "./merge.ts";
