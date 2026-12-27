// The living parts of a beat from a terminal (#1328): an effect on a picture, a cue for the Tower, and
// how the beat ends. Each is held to the compiler's own rules and saved once, or not at all. Nothing
// here talks to a Tower: a cue is only written down.
import {
  type ClipOf,
  type Ending,
  freeVisualRow,
  pictureInSchema,
  type Timeline,
  timelineClipSchema,
} from "../../timeline.ts";
import { type TowerPiece, towerPieceOf, towerPieceSchema } from "../../tower-piece.ts";
import type { Place, VisualKind } from "../../visual.ts";
import type { StudioPack } from "../pack.ts";
import { bad, editable, freeClipId, isJson, ownTimeline, saveEdit, timelineId } from "./edit.ts";
import { towerWords } from "./report.ts";

/** The length of a clip for a Tower sound, which has no known length: it only marks the start. */
export const TOWER_SOUND_CLIP_MS = 1_000;

export interface EffectRequest {
  /** A binding's id, or a timeline's. */
  beat: string;
  kind: VisualKind;
  /** The id of the picture clip it is on. */
  picture: string;
  over?: number | undefined;
  mask?: string | undefined;
  art?: string | undefined;
  place?: Place | undefined;
  foot?: number | undefined;
  color?: string | undefined;
  strength?: number | undefined;
  speed?: number | undefined;
  everyMs?: number | undefined;
  /** The one time a figure passes. */
  passMs?: number | undefined;
  /** Left out with `forMs`, it lasts as long as its picture. */
  startMs?: number | undefined;
  /** Left out, it goes on until its picture ends. */
  forMs?: number | undefined;
  /** Left out, the first row that is free. */
  row?: number | undefined;
}

export interface ClipResult {
  timeline: string;
  id: string;
  row: number;
  /** Left out for an effect that lasts as long as its picture. */
  startMs?: number | undefined;
  durationMs?: number | undefined;
}

const defined = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** Put an effect on one picture of a beat. */
export async function addEffect(opened: StudioPack, request: EffectRequest): Promise<ClipResult> {
  const pack = editable(opened);
  const { ref, timeline, raw } = ownTimeline(pack, request.beat);
  const pictures = timeline.clips.filter((clip) => clip.track === "picture");
  const picture = pictures.find((clip) => clip.id === request.picture);
  if (picture === undefined) {
    const there = pictures.map((clip) => clip.id).join(", ") || "none";
    throw bad(`${ref} has no picture clip ${request.picture}. Its pictures are: ${there}.`);
  }
  const { startMs, passMs, beat: _beat, forMs, row: asked, ...fields } = request;
  if (startMs === undefined && forMs !== undefined) {
    throw bad(
      "a length also needs a start: add --at. With neither, the effect lasts as long as its picture.",
    );
  }
  const left = startMs === undefined ? undefined : picture.startMs + picture.durationMs - startMs;
  if (left !== undefined && left <= 0) {
    throw bad(`the picture ${picture.id} has ended by ${Number(startMs) / 1000} s.`);
  }
  const written = {
    id: freeClipId(raw.clips, request.kind),
    track: "visual",
    ...defined({ ...fields, startMs, durationMs: forMs ?? left, atMs: passMs }),
  };
  const parsed = timelineClipSchema.safeParse(written);
  if (!parsed.success) {
    const [first] = parsed.error.issues;
    throw bad(`the effect's ${first?.path.map(String).join(".") || "fields"}: ${first?.message}`);
  }
  const clip = parsed.data as ClipOf<"visual">;
  const row = asked ?? freeVisualRow(timeline, clip);
  if (row === undefined) throw bad(`${picture.id} has as many rows of effects as it can hold.`);
  raw.clips.push({ ...written, ...(row === 0 ? {} : { row }) });
  await saveEdit(opened, pack);
  return { timeline: ref, id: clip.id, row, startMs: clip.startMs, durationMs: clip.durationMs };
}

export interface TowerRequest {
  beat: string;
  /** The `tower_cue` to play: one that is there, or a new id together with `piece`. */
  cue: string;
  piece?: TowerPiece | undefined;
  startMs: number;
  forMs?: number | undefined;
}

export interface TowerResult extends ClipResult {
  cue: string;
  /** What it does, in words. */
  what: string;
  /** The cue is new, and a draft. */
  made: boolean;
}

/** Put a Tower cue on a beat, and write the cue when it is new. One that is there is never changed. */
export async function addTowerCue(opened: StudioPack, request: TowerRequest): Promise<TowerResult> {
  const pack = editable(opened);
  const { ref, timeline, raw } = ownTimeline(pack, request.beat);
  const { cue, startMs } = request;
  const there = Object.hasOwn(pack.merged.assets, cue) ? pack.merged.assets[cue] : undefined;
  if (there !== undefined && request.piece !== undefined) {
    throw bad(`${cue} is there already and is not changed. Give the new cue an id of its own.`);
  }
  if (there === undefined && request.piece === undefined) {
    throw bad(`${cue} is new, so say what it does with --sound, --sequence or --lights.`);
  }
  let { piece } = request;
  if (there === undefined) {
    const parsed = towerPieceSchema.safeParse(piece);
    if (!parsed.success) throw bad(parsed.error.issues[0]?.message ?? "the cue cannot be read.");
    piece = parsed.data;
    pack.raw.assets = {
      ...(isJson(pack.raw.assets) ? pack.raw.assets : {}),
      [cue]: { type: "atomic", kind: "tower_cue", status: "draft", tower: piece },
    };
  } else if (there.type === "atomic" && there.kind === "tower_cue") {
    piece = towerPieceOf(there);
  } else {
    throw bad(`${cue} is a ${there.type === "atomic" ? there.kind : there.type}, not a tower_cue.`);
  }
  if (startMs >= timeline.durationMs) {
    throw bad(`${ref} is ${timeline.durationMs / 1000} s long, and ends before that.`);
  }
  if (request.forMs === undefined && piece?.kind !== "sound") {
    throw bad("say how long it lasts with --for. Only a sound goes without.");
  }
  const durationMs = request.forMs ?? Math.min(TOWER_SOUND_CLIP_MS, timeline.durationMs - startMs);
  const id = freeClipId(
    raw.clips,
    cue.replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "") || "tower",
  );
  raw.clips.push({ id, track: "tower", ref: cue, startMs, durationMs });
  await saveEdit(opened, pack);
  const what = towerWords(piece);
  return { timeline: ref, id, row: 0, startMs, durationMs, cue, what, made: there === undefined };
}

export interface EndingRequest {
  beat: string;
  kind: Ending["kind"];
  /** For `go-to`: a binding's id, or a timeline's. */
  to?: string | undefined;
  in?: { kind: string; durationMs?: number | undefined } | undefined;
}

/** Say what happens at the end of a beat. Returns the timeline and its new ending. */
export async function setEnding(
  opened: StudioPack,
  request: EndingRequest,
): Promise<{ timeline: string; ending: Ending; before: Timeline["ending"] }> {
  const pack = editable(opened);
  const { ref, timeline, raw } = ownTimeline(pack, request.beat);
  let ending: Ending;
  if (request.kind === "go-to") {
    if (request.to === undefined) throw bad("say which beat it goes to.");
    const parsed =
      request.in === undefined ? undefined : pictureInSchema.safeParse(defined(request.in));
    if (parsed?.success === false) {
      throw bad(
        "a transition is a cut, or a crossfade, through-black, flash or wipe with its length: --in crossfade --in-for 1s.",
      );
    }
    ending = {
      kind: "go-to",
      beat: timelineId(pack, request.to),
      ...(parsed === undefined ? {} : { in: parsed.data }),
    };
  } else {
    if (request.to !== undefined || request.in !== undefined) {
      throw bad(`"${request.kind}" goes to no other beat, so it takes no beat and no --in.`);
    }
    ending = { kind: request.kind };
  }
  raw.ending = ending;
  await saveEdit(opened, pack);
  return { timeline: ref, ending, before: timeline.ending };
}
