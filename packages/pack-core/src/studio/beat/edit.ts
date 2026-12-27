// What every `pnpm beat` command that changes a pack shares (#1315, #1328): find the one timeline a
// beat plays, and save an edit once when the compiler has nothing new to say about it, or not at all.
import { checkSources } from "../../compiler/compile.ts";
import type { CompileIssue } from "../../compiler/issues.ts";
import { sourcePackSchema } from "../../source.ts";
import type { Timeline } from "../../timeline.ts";
import { STUDIO_CODE, StudioError, type StudioPack, saveStudioPack } from "../pack.ts";
import { findBeat } from "./report.ts";

export type Json = Record<string, unknown>;

export const bad = (message: string) => new StudioError(STUDIO_CODE.badAdd, message);
export const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A copy to edit, so the caller's pack stays as it is on disk until the save. */
export const editable = (opened: StudioPack): StudioPack => ({
  ...opened,
  raw: structuredClone(opened.raw),
});

/** The one timeline a beat plays, by its own id or by its binding's. */
export function timelineId(pack: StudioPack, beat: string): string {
  const timelines = findBeat(pack, beat).refs.filter(
    (ref) => pack.merged.assets[ref]?.type === "timeline",
  );
  const [ref, ...more] = timelines;
  if (ref === undefined) {
    throw bad(`${beat} is not a timeline yet. Its first edit in ArtDesign makes it one.`);
  }
  if (more.length > 0) {
    throw bad(`${beat} draws one of ${timelines.join(", ")}. Name the one you mean.`);
  }
  return ref;
}

export interface OwnTimeline {
  ref: string;
  /** As it was read. */
  timeline: Timeline;
  /** This pack's own words for it, to edit in place. */
  raw: Json & { clips: Json[] };
}

/** The timeline a beat plays, when this pack is the one that writes it. */
export function ownTimeline(pack: StudioPack, beat: string): OwnTimeline {
  const ref = timelineId(pack, beat);
  const own = isJson(pack.raw.assets) ? pack.raw.assets[ref] : undefined;
  const overrides = isJson(pack.raw.overrides) ? pack.raw.overrides.assets : undefined;
  const change = isJson(overrides) ? overrides[ref] : undefined;
  const raw = own ?? (isJson(change) && change.op === "replace" ? change.value : undefined);
  if (!isJson(raw) || !Array.isArray(raw.clips)) {
    throw bad(`${ref} belongs to the base pack, and a story never writes to its base.`);
  }
  return {
    ref,
    timeline: pack.merged.assets[ref] as Timeline,
    raw: raw as OwnTimeline["raw"],
  };
}

/** The stem, or the stem with the first number no clip has. */
export function freeClipId(clips: readonly Json[], stem: string): string {
  const used = new Set(clips.map((clip) => clip.id));
  let id = stem;
  for (let n = 2; used.has(id); n++) id = `${stem}-${n}`;
  return id;
}

/** What the compiler would refuse in this pack, as it is in memory. */
export async function compilerErrors(pack: StudioPack, raw: Json): Promise<CompileIssue[]> {
  const parsed = sourcePackSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new StudioError(
      STUDIO_CODE.refused,
      `the pack would not be valid: ${first?.path.map(String).join(".")}: ${first?.message}`,
    );
  }
  const { issues } = await checkSources(parsed.data, pack.base, pack.dirs, "dev");
  return issues.filter((item) => item.severity === "error");
}

/** Save the edit, unless the compiler refuses something in it that it did not refuse before. */
export async function saveEdit(opened: StudioPack, pack: StudioPack): Promise<void> {
  const key = (item: CompileIssue) => `${item.rule} ${item.path} ${item.message}`;
  const old = new Set((await compilerErrors(opened, opened.raw)).map(key));
  const fresh = (await compilerErrors(pack, pack.raw)).filter((item) => !old.has(key(item)));
  if (fresh.length > 0) {
    throw new StudioError(
      STUDIO_CODE.refused,
      `the compiler would refuse this, so nothing was saved:\n  ${fresh.map((item) => item.message).join("\n  ")}`,
    );
  }
  await saveStudioPack(pack);
}
