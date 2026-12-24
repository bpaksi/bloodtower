import { z } from "zod";
import type { RuntimeAsset, SourceAsset } from "./assets.ts";
import { assetIdSchema, idSchema } from "./ids.ts";
import { STACK_DRIFT_SPARE, STACK_SPARE } from "./stack.ts";

/*
 * A beat as a timeline (decision 0006): clips with a start and a length in milliseconds, on tracks.
 * The schema checks shape only. How clips fit together is `timelineIssues`, a pure function, so an
 * editor can open and save a half-made beat and show the same problems the compiler refuses.
 */

export const TRACKS = [
  "picture",
  "camera",
  "dialogue",
  "mouth",
  "ambience",
  "music",
  "effects",
  "tower",
] as const;
export type Track = (typeof TRACKS)[number];

/** The tracks that may have more than one row, so two sounds of one kind can play together. */
export const ROW_TRACKS: ReadonlySet<Track> = new Set(["ambience", "effects"]);

/** An hour: far past any beat, and small enough that a typing mistake is caught. */
export const TIMELINE_MAX_MS = 3_600_000;
export const TIMELINE_CLIPS_MAX = 200;

const startMs = z.number().int().nonnegative().max(TIMELINE_MAX_MS);
const durationMs = z.number().int().positive().max(TIMELINE_MAX_MS);
const fadeMs = z.number().int().nonnegative().max(TIMELINE_MAX_MS);

/** Which row of its track a clip is on. Only ambience and effects may use one past 0. */
const base = { id: idSchema, row: z.number().int().nonnegative().max(15).optional() };
const timed = { startMs, durationMs };

export const PICTURE_TRANSITIONS = ["cut", "crossfade", "through-black", "flash", "wipe"] as const;
export type PictureTransition = (typeof PICTURE_TRANSITIONS)[number];

/** How a picture comes in. A cut takes no time, and is what a picture with no `in` does. */
export const pictureInSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cut") }),
  z.strictObject({ kind: z.enum(["crossfade", "through-black", "flash", "wipe"]), durationMs }),
]);

const pictureClipSchema = z.strictObject({
  ...base,
  ...timed,
  track: z.literal("picture"),
  ref: assetIdSchema,
  in: pictureInSchema.optional(),
});

export const CAMERA_MOVES = ["drift-right", "drift-left", "push-in", "pull-out", "rise"] as const;
export type CameraMoveKind = (typeof CAMERA_MOVES)[number];

/** A movement of one picture. With no times (or `fit`) it lasts as long as that picture. */
const cameraClipSchema = z.strictObject({
  ...base,
  track: z.literal("camera"),
  /** The id of the picture clip it moves. */
  picture: idSchema,
  fit: z.boolean().optional(),
  startMs: startMs.optional(),
  durationMs: durationMs.optional(),
  move: z.enum(CAMERA_MOVES),
  /** 0 is still, 1 is the full move. It can only make a move smaller. */
  strength: z.number().min(0).max(1).default(1),
  /** How far each image of a stack travels in this move, in place of the stack's own numbers. */
  travel: z.array(z.number().nonnegative().max(1)).min(3).max(4).optional(),
});

/** A line: a voice, a caption, or both. */
const dialogueClipSchema = z.strictObject({
  ...base,
  ...timed,
  track: z.literal("dialogue"),
  caption: assetIdSchema.optional(),
  voice: assetIdSchema.optional(),
});

/** A mouth moves with its line, so it has no time of its own. */
const mouthClipSchema = z.strictObject({
  ...base,
  track: z.literal("mouth"),
  /** The id of the dialogue clip it follows. */
  follows: idSchema,
  character: idSchema,
  mood: idSchema.optional(),
});

const soundClip = {
  ...base,
  ...timed,
  ref: assetIdSchema,
  fadeInMs: fadeMs.optional(),
  fadeOutMs: fadeMs.optional(),
};
const ambienceClipSchema = z.strictObject({ ...soundClip, track: z.literal("ambience") });
const musicClipSchema = z.strictObject({ ...soundClip, track: z.literal("music") });
const effectsClipSchema = z.strictObject({ ...soundClip, track: z.literal("effects") });

const towerClipSchema = z.strictObject({
  ...base,
  ...timed,
  track: z.literal("tower"),
  ref: assetIdSchema,
});

export const timelineClipSchema = z.discriminatedUnion("track", [
  pictureClipSchema,
  cameraClipSchema,
  dialogueClipSchema,
  mouthClipSchema,
  ambienceClipSchema,
  musicClipSchema,
  effectsClipSchema,
  towerClipSchema,
]);
export type TimelineClip = z.infer<typeof timelineClipSchema>;
export type ClipOf<T extends Track> = Extract<TimelineClip, { track: T }>;

export const timelineSchema = z.strictObject({
  type: z.literal("timeline"),
  /** The length of the beat. */
  durationMs,
  clips: z.array(timelineClipSchema).max(TIMELINE_CLIPS_MAX),
});
export type Timeline = z.infer<typeof timelineSchema>;

/** The clips of one track, earliest first. */
export function clipsOn<T extends Track>(
  timeline: { readonly clips: readonly TimelineClip[] },
  track: T,
): ClipOf<T>[] {
  const start = (clip: TimelineClip) => ("startMs" in clip ? (clip.startMs ?? 0) : 0);
  return timeline.clips
    .filter((clip): clip is ClipOf<T> => clip.track === track)
    .sort((a, b) => start(a) - start(b));
}

export interface ClipWindow {
  startMs: number;
  endMs: number;
}

/**
 * When a clip runs. A movement with no times runs as long as its picture, and a mouth as long as
 * its line. `undefined` when the clip it depends on is missing or its times are incomplete.
 */
export function clipWindow(
  timeline: { readonly clips: readonly TimelineClip[] },
  clip: TimelineClip,
): ClipWindow | undefined {
  if (clip.track === "mouth") {
    const line = clipsOn(timeline, "dialogue").find((other) => other.id === clip.follows);
    return line && { startMs: line.startMs, endMs: line.startMs + line.durationMs };
  }
  if (clip.startMs !== undefined && clip.durationMs !== undefined) {
    return { startMs: clip.startMs, endMs: clip.startMs + clip.durationMs };
  }
  if (clip.track !== "camera" || clip.fit === false) return undefined;
  if (clip.startMs !== undefined || clip.durationMs !== undefined) return undefined;
  const picture = clipsOn(timeline, "picture").find((other) => other.id === clip.picture);
  return picture && { startMs: picture.startMs, endMs: picture.startMs + picture.durationMs };
}

/** How long a picture takes to come in: 0 for a cut. */
export const transitionMs = (clip: ClipOf<"picture">): number =>
  clip.in === undefined || clip.in.kind === "cut" ? 0 : clip.in.durationMs;

/** Every asset id a timeline points at. */
export function timelineRefs(timeline: { readonly clips: readonly TimelineClip[] }): string[] {
  return timeline.clips.flatMap((clip) => {
    if (clip.track === "dialogue") {
      return [clip.caption, clip.voice].filter((ref): ref is string => ref !== undefined);
    }
    return "ref" in clip ? [clip.ref] : [];
  });
}

/** What `timelineIssues` finds. `path` is inside the timeline, such as `clips.3`. */
export interface TimelineIssue {
  rule: string;
  /** A stable kebab-case code (decision 0003). */
  code: string;
  /** The clip it is about, when it is about one. */
  clip?: string | undefined;
  path: string;
  message: string;
}

type Asset = SourceAsset | RuntimeAsset;
type Lookup = (id: string) => Asset | undefined;
type Atomic = Extract<Asset, { type: "atomic" }>;

/** The kinds each track plays. */
export const TRACK_KINDS = {
  picture: ["image", "portrait"],
  caption: ["caption"],
  voice: ["voice"],
  ambience: ["ambient"],
  music: ["music"],
  effects: ["sfx"],
  tower: ["tower_cue"],
} as const satisfies Record<string, readonly Atomic["kind"][]>;

/** Everything a ref can turn out to be, through any pools on the way. Missing ids are skipped. */
function reached(lookup: Lookup, ref: string, seen = new Set<string>()): [string, Asset][] {
  if (seen.has(ref)) return [];
  seen.add(ref);
  const asset = lookup(ref);
  if (asset === undefined) return [];
  if (asset.type !== "pool") return [[ref, asset]];
  return asset.refs.flatMap((id) => reached(lookup, id, seen));
}

const seconds = (ms: number): string => `${Number((ms / 1000).toFixed(3))} s`;

/** Every rule about how a timeline's clips fit together (decision 0006 lists them). */
export function timelineIssues(timeline: Timeline, lookup: Lookup): TimelineIssue[] {
  const issues: TimelineIssue[] = [];
  const indexOf = new Map(timeline.clips.map((clip, index) => [clip, index]));
  const add = (rule: string, code: string, clip: TimelineClip | undefined, text: string): void => {
    issues.push({
      rule,
      code: `timeline-${code}`,
      ...(clip === undefined ? {} : { clip: clip.id }),
      path: clip === undefined ? "clips" : `clips.${indexOf.get(clip)}`,
      message: `${rule}: ${clip === undefined ? "" : `clip ${clip.id} `}${text}`,
    });
  };

  if (timeline.clips.length === 0) {
    add("TL-1", "clips", undefined, "a timeline needs at least one clip.");
  }
  const ids = new Set<string>();
  for (const clip of timeline.clips) {
    if (ids.has(clip.id)) add("TL-1", "clips", clip, "has the same id as another clip.");
    ids.add(clip.id);
  }

  const kinds = (clip: TimelineClip, ref: string, allowed: readonly string[]): void => {
    for (const [id, asset] of reached(lookup, ref)) {
      if (asset.type === "timeline") {
        add("TL-9", "nested", clip, `plays ${id}, which is itself a timeline.`);
      } else if (asset.type !== "atomic" || !allowed.includes(asset.kind)) {
        const what = asset.type === "atomic" ? asset.kind : asset.type;
        add(
          "TL-2",
          "track",
          clip,
          `is on the ${clip.track} track, but ${id} is a ${what}, not ${allowed.join(" or ")}.`,
        );
      }
    }
  };

  const pictures = clipsOn(timeline, "picture");
  for (const clip of timeline.clips) {
    if ((clip.row ?? 0) > 0 && !ROW_TRACKS.has(clip.track)) {
      add("TL-4", "row", clip, `is on a second row, and ${clip.track} has only one.`);
    }
    switch (clip.track) {
      case "dialogue":
        if (clip.caption === undefined && clip.voice === undefined) {
          add("TL-10", "line", clip, "is a line with no caption and no voice.");
        }
        if (clip.caption !== undefined) kinds(clip, clip.caption, TRACK_KINDS.caption);
        if (clip.voice !== undefined) kinds(clip, clip.voice, TRACK_KINDS.voice);
        break;
      case "mouth":
        if (!clipsOn(timeline, "dialogue").some((line) => line.id === clip.follows)) {
          add("TL-6", "mouth", clip, `follows ${clip.follows}, which is not a line in this beat.`);
        }
        break;
      case "camera":
        cameraIssues(clip);
        break;
      default:
        kinds(clip, clip.ref, TRACK_KINDS[clip.track]);
    }
    const window = clipWindow(timeline, clip);
    if (window !== undefined && window.endMs > timeline.durationMs && clip.track !== "mouth") {
      add(
        "TL-8",
        "length",
        clip,
        `ends at ${seconds(window.endMs)}, after the beat ends at ${seconds(timeline.durationMs)}.`,
      );
    }
    if ("fadeInMs" in clip || "fadeOutMs" in clip) {
      const fades = (clip.fadeInMs ?? 0) + (clip.fadeOutMs ?? 0);
      if (fades > clip.durationMs) {
        add("TL-8", "length", clip, `fades for ${seconds(fades)}, longer than it plays.`);
      }
    }
  }

  function cameraIssues(clip: ClipOf<"camera">): void {
    const picture = pictures.find((other) => other.id === clip.picture);
    if (picture === undefined) {
      add("TL-7", "movement", clip, `moves ${clip.picture}, which is not a picture in this beat.`);
      return;
    }
    const times = [clip.startMs, clip.durationMs].filter((value) => value !== undefined).length;
    if (clip.fit === true && times > 0) {
      add("TL-7", "movement", clip, "fits its picture, so it cannot have times of its own.");
    } else if (times === 1 || (clip.fit === false && times === 0)) {
      add("TL-7", "movement", clip, "needs both a start and a length, or neither.");
    }
    const window = clipWindow(timeline, clip);
    if (
      window !== undefined &&
      (window.startMs < picture.startMs || window.endMs > picture.startMs + picture.durationMs)
    ) {
      add("TL-7", "movement", clip, `runs outside its picture ${picture.id}.`);
    }
    if (clip.travel === undefined) return;
    for (const [id, asset] of reached(lookup, picture.ref)) {
      const stack = asset.type === "atomic" ? asset.stack : undefined;
      if (stack === undefined || stack.length !== clip.travel.length) {
        add(
          "TL-7",
          "movement",
          clip,
          `gives a travel for ${clip.travel.length} images, and ${id} has ${stack?.length ?? 1}.`,
        );
        continue;
      }
      stack.forEach((layer, index) => {
        const spare = STACK_SPARE - (layer.drift === undefined ? 0 : STACK_DRIFT_SPARE);
        if ((clip.travel?.[index] ?? 0) <= spare) return;
        add("TL-7", "movement", clip, `moves "${layer.name}" past its spare width of ${spare}.`);
      });
    }
  }

  // Pictures: one may cover the one before it only while it comes in.
  pictures.forEach((clip, index) => {
    const before = pictures.slice(0, index);
    const length = transitionMs(clip);
    const kind = clip.in?.kind ?? "cut";
    if (before.length === 0 && kind !== "cut" && kind !== "through-black") {
      add("TL-5", "transition", clip, `starts with a ${kind}, and no picture comes before it.`);
    }
    const covered = Math.max(0, ...before.map((other) => other.startMs + other.durationMs));
    if (before.some((other) => other.startMs === clip.startMs)) {
      add("TL-3", "overlap", clip, "starts at the same moment as another picture.");
    } else if (covered - clip.startMs > length) {
      add(
        "TL-3",
        "overlap",
        clip,
        `overlaps the picture before it for ${seconds(covered - clip.startMs)}, longer than its transition of ${seconds(length)}.`,
      );
    }
    const next = pictures[index + 1];
    if (length > clip.durationMs) {
      add("TL-8", "length", clip, "is shorter than its own transition.");
    } else if (next !== undefined && next.startMs < clip.startMs + length) {
      add("TL-8", "length", clip, `is still coming in when ${next.id} begins.`);
    }
  });

  // Every other track: one clip at a time on a row. Movements are held to one per picture, since
  // the movements of two pictures overlap for as long as their pictures do.
  const rows = new Map<string, { clip: TimelineClip; window: ClipWindow }[]>();
  for (const clip of timeline.clips) {
    const window = clipWindow(timeline, clip);
    if (window === undefined || clip.track === "picture") continue;
    const key =
      clip.track === "camera"
        ? `camera:${clip.picture}`
        : `${clip.track}:${ROW_TRACKS.has(clip.track) ? (clip.row ?? 0) : 0}`;
    rows.set(key, [...(rows.get(key) ?? []), { clip, window }]);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.window.startMs - b.window.startMs);
    let last = row[0];
    for (const entry of row.slice(1)) {
      if (last !== undefined && entry.window.startMs < last.window.endMs) {
        add("TL-3", "overlap", entry.clip, `overlaps ${last.clip.id} on the same row.`);
      }
      if (last === undefined || entry.window.endMs > last.window.endMs) last = entry;
    }
  }
  return issues;
}

/** TL-9: a chain or composite that plays a timeline. Only a binding, or a pool it draws, may. */
export function nestedTimelineIssues(
  assets: Readonly<Record<string, Asset>>,
): { id: string; issue: TimelineIssue }[] {
  const lookup: Lookup = (id) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
  return Object.entries(assets).flatMap(([id, asset]) => {
    const refs =
      asset.type === "chain"
        ? asset.steps.map((step) => step.ref)
        : asset.type === "composite"
          ? [asset.layers.backdrop, asset.layers.voice, asset.layers.sfx, asset.layers.tower_cue]
          : [];
    const inner = refs
      .flatMap((ref) => (ref === undefined ? [] : reached(lookup, ref)))
      .find(([, target]) => target.type === "timeline");
    if (inner === undefined) return [];
    return [
      {
        id,
        issue: {
          rule: "TL-9",
          code: "timeline-nested",
          path: "",
          message: `TL-9: ${asset.type} ${id} plays ${inner[0]}, a timeline. Bind the beat to the timeline itself.`,
        },
      },
    ];
  });
}
