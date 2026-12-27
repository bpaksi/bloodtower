import { z } from "zod";
import type { RuntimeAsset, SourceAsset } from "./assets.ts";
import { assetIdSchema, idSchema } from "./ids.ts";
import { rootedText, rootedTravel, sameTravel, travelLimit } from "./stack.ts";
import { TOWER_SOUND_GAP_MS, type TowerPiece, towerPieceOf } from "./tower-piece.ts";
import {
  foeSlotSchema,
  visualFields,
  visualLayer,
  visualShapeProblems,
  visualStands,
} from "./visual.ts";

/*
 * A beat as a timeline (decision 0006): clips with a start and a length in milliseconds, on tracks.
 * The schema checks shape only. How clips fit together is `timelineIssues`, a pure function, so an
 * editor can open and save a half-made beat and show the same problems the compiler refuses.
 */

export const TRACKS = [
  "picture",
  "camera",
  "visual",
  "dialogue",
  "mouth",
  "ambience",
  "music",
  "effects",
  "tower",
] as const;
export type Track = (typeof TRACKS)[number];

/** The tracks that may have more than one row, so two of one kind can play together. */
export const ROW_TRACKS: ReadonlySet<Track> = new Set(["visual", "ambience", "effects"]);

/** An hour: far past any beat, and small enough that a typing mistake is caught. */
export const TIMELINE_MAX_MS = 3_600_000;
export const TIMELINE_CLIPS_MAX = 200;

const startMs = z.number().int().nonnegative().max(TIMELINE_MAX_MS);
const durationMs = z.number().int().positive().max(TIMELINE_MAX_MS);
const fadeMs = z.number().int().nonnegative().max(TIMELINE_MAX_MS);

/** Which row of its track a clip is on. Only `ROW_TRACKS` may use one past 0. */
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
  /** Optional dynamic foe compositing anchor, scale, shadow and lighting tint for this scene. */
  foeSlot: foeSlotSchema.optional(),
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

/** An effect you see, on one picture. With no times it lasts as long as that picture. */
const visualClipSchema = z.strictObject({
  ...base,
  track: z.literal("visual"),
  /** The id of the picture clip it belongs to. */
  picture: idSchema,
  startMs: startMs.optional(),
  durationMs: durationMs.optional(),
  ...visualFields,
});

/** A line: a voice, a caption, or both. */
const dialogueClipSchema = z.strictObject({
  ...base,
  ...timed,
  track: z.literal("dialogue"),
  caption: assetIdSchema.optional(),
  voice: assetIdSchema.optional(),
  /** The author keeps every mouth still for this line. */
  still: z.literal(true).optional(),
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
  visualClipSchema,
  dialogueClipSchema,
  mouthClipSchema,
  ambienceClipSchema,
  musicClipSchema,
  effectsClipSchema,
  towerClipSchema,
]);
export type TimelineClip = z.infer<typeof timelineClipSchema>;
export type ClipOf<T extends Track> = Extract<TimelineClip, { track: T }>;

/** What happens at the end of a beat (decision 0007). Left out, it holds. */
export const endingSchema = z.discriminatedUnion("kind", [
  /** The camera stops. The effects and the ambience go on. */
  z.strictObject({ kind: z.literal("hold") }),
  /** The beat starts again. */
  z.strictObject({ kind: z.literal("loop") }),
  /** Another timeline plays, and then its own ending. */
  z.strictObject({
    kind: z.literal("go-to"),
    beat: assetIdSchema,
    in: pictureInSchema.optional(),
  }),
]);
export type Ending = z.infer<typeof endingSchema>;

/** A loop, or a ring of beats, lasts at least this long, so it cannot spin with no time in it. */
export const RING_MIN_MS = 1_000;

export const timelineSchema = z.strictObject({
  type: z.literal("timeline"),
  /** The length of the beat. */
  durationMs,
  clips: z.array(timelineClipSchema).max(TIMELINE_CLIPS_MAX),
  ending: endingSchema.optional(),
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
 * When a clip runs. A movement or an effect with no times runs as long as its picture, and a mouth as long as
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
  if (clip.track !== "camera" && clip.track !== "visual") return undefined;
  if (clip.track === "camera" && clip.fit === false) return undefined;
  if (clip.startMs !== undefined || clip.durationMs !== undefined) return undefined;
  const picture = clipsOn(timeline, "picture").find((other) => other.id === clip.picture);
  return picture && { startMs: picture.startMs, endMs: picture.startMs + picture.durationMs };
}

/** Rows of effects on one picture. */
const VISUAL_ROWS = 16;

/** The first row of its picture where no other effect is in the way, or `undefined` when all are taken. */
export function freeVisualRow(
  timeline: { readonly clips: readonly TimelineClip[] },
  clip: ClipOf<"visual">,
): number | undefined {
  const window = clipWindow(timeline, clip);
  if (window === undefined) return 0;
  const taken = new Set(
    clipsOn(timeline, "visual").flatMap((other) => {
      const at = clipWindow(timeline, other);
      return other.id !== clip.id &&
        other.picture === clip.picture &&
        at !== undefined &&
        at.startMs < window.endMs &&
        at.endMs > window.startMs
        ? [other.row ?? 0]
        : [];
    }),
  );
  for (let row = 0; row < VISUAL_ROWS; row++) if (!taken.has(row)) return row;
  return undefined;
}

/** How long a picture takes to come in: 0 for a cut. */
export const transitionMs = (clip: ClipOf<"picture">): number =>
  clip.in === undefined || clip.in.kind === "cut" ? 0 : clip.in.durationMs;

/**
 * Every asset id a timeline plays. The beat it goes to next is not one: two beats that lead to each
 * other are fine, and must not count as assets inside each other.
 */
export function timelineRefs(timeline: { readonly clips: readonly TimelineClip[] }): string[] {
  return timeline.clips.flatMap((clip) => {
    if (clip.track === "dialogue") {
      return [clip.caption, clip.voice].filter((ref): ref is string => ref !== undefined);
    }
    if (clip.track === "visual") {
      return [clip.mask, clip.art].filter((ref): ref is string => ref !== undefined);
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

/** The pieces a Tower clip can play, and the old words among them that stand for none. */
function towerPieces(
  lookup: Lookup,
  clip: ClipOf<"tower">,
): { pieces: TowerPiece[]; words: string[] } {
  const cues = reached(lookup, clip.ref).flatMap(([, asset]) =>
    asset.type === "atomic" && asset.kind === "tower_cue" ? [asset] : [],
  );
  return {
    pieces: cues.flatMap((cue) => towerPieceOf(cue) ?? []),
    words: cues.flatMap((cue) =>
      towerPieceOf(cue) === undefined && cue.cue !== undefined ? [cue.cue] : [],
    ),
  };
}

/** A Tower clip's row: lights, sounds and drum moves each have one. An old word has its own. */
const towerLane = (lookup: Lookup, clip: ClipOf<"tower">): TowerPiece["kind"] | "word" =>
  towerPieces(lookup, clip).pieces[0]?.kind ?? "word";

const seconds = (ms: number): string => `${Number((ms / 1000).toFixed(3))} s`;

/** Every rule about how a timeline's clips fit together (decisions 0006 and 0007 list them). */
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
      case "visual":
        visualIssues(clip);
        break;
      default:
        kinds(clip, clip.ref, TRACK_KINDS[clip.track]);
        if (clip.track === "picture" && clip.foeSlot?.over !== undefined) {
          for (const [id, asset] of reached(lookup, clip.ref)) {
            const stack = asset.type === "atomic" ? asset.stack : undefined;
            if (clip.foeSlot.over >= (stack?.length ?? 0)) {
              add(
                "EF-3",
                "foe-slot",
                clip,
                stack === undefined
                  ? `places its foe in front of image ${clip.foeSlot.over}, and ${id} is one picture. Leave \`foeSlot.over\` out.`
                  : `places its foe in front of image ${clip.foeSlot.over}, and ${id} has ${stack.length}, counted from 0.`,
              );
            }
          }
        }
    }
    if (clip.track === "tower") {
      const lanes = new Set(towerPieces(lookup, clip).pieces.map((piece) => piece.kind));
      if (lanes.size > 1) {
        add(
          "TW-5",
          "tower-row",
          clip,
          `can draw ${[...lanes].join(" or ")} from ${clip.ref}. Each has its own row, so a pool holds one kind.`,
        );
      }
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
        const spare = travelLimit(layer);
        const travel = clip.travel?.[index] ?? 0;
        if (travel > spare) {
          add("TL-7", "movement", clip, `moves "${layer.name}" past its spare width of ${spare}.`);
        }
        const rooted = rootedTravel(stack, layer);
        if (rooted !== undefined && !sameTravel(travel, rooted)) {
          issues.push({
            rule: "ST-8",
            code: "stack-rooted",
            clip: clip.id,
            path: `clips.${indexOf.get(clip)}`,
            message: `ST-8: clip ${clip.id} moves "${layer.name}", which ${rootedText(travel, rooted)}`,
          });
        }
      });
    }
  }

  function visualIssues(clip: ClipOf<"visual">): void {
    const effect = (rule: string, text: string) => add(rule, "effect", clip, text);
    for (const text of visualShapeProblems(clip)) effect("EF-5", text);
    if (clip.art !== undefined) image(clip, clip.art, "takes its fire from");
    const mask = clip.mask === undefined ? undefined : image(clip, clip.mask, "has the mask");
    const picture = pictures.find((other) => other.id === clip.picture);
    if (picture === undefined) {
      effect("EF-1", `is on ${clip.picture}, which is not a picture in this beat.`);
      return;
    }
    const end = picture.startMs + picture.durationMs;
    const window = clipWindow(timeline, clip);
    if (window === undefined) {
      effect("EF-2", "needs both a start and a length, or neither.");
    } else {
      if (window.startMs < picture.startMs || window.endMs > end) {
        effect("EF-2", `runs outside its picture ${picture.id}.`);
      }
      if (clip.atMs !== undefined && (clip.atMs < window.startMs || clip.atMs >= window.endMs)) {
        effect("EF-2", `passes at ${seconds(clip.atMs)}, when it is not playing.`);
      }
    }
    if (mask !== undefined && mask.mask_of !== picture.ref) {
      effect(
        "EF-4",
        lookup(picture.ref)?.type === "pool"
          ? `has a mask, and ${picture.ref} is a pool. A mask fits one painting.`
          : mask.mask_of === undefined
            ? `has the mask ${clip.mask}, which does not say which painting it is for (\`mask_of\`).`
            : `has the mask ${clip.mask}, which is for ${mask.mask_of} and not ${picture.ref}.`,
      );
    }
    for (const [id, asset] of reached(lookup, picture.ref)) {
      const stack = asset.type === "atomic" ? asset.stack : undefined;
      if (clip.over !== undefined && clip.over >= (stack?.length ?? 0)) {
        effect(
          "EF-3",
          stack === undefined
            ? `is in front of image ${clip.over}, and ${id} is one picture. Leave \`over\` out.`
            : `is in front of image ${clip.over}, and ${id} has ${stack.length}, counted from 0.`,
        );
        continue;
      }
      const layer = stack?.[visualLayer(clip, stack.length)];
      if (clip.foot !== undefined && visualStands(clip) && layer?.ground === undefined) {
        effect("EF-5", `has a \`foot\`, and it is not in front of a ground in ${id}.`);
      }
    }
  }

  /** The image an effect names, or an EF-4 issue. A missing id is reported with the pack's refs. */
  function image(clip: TimelineClip, id: string, what: string): Atomic | undefined {
    const asset = lookup(id);
    if (asset === undefined) return undefined;
    if (asset.type === "atomic" && asset.kind === "image") return asset;
    const kind = asset.type === "atomic" ? asset.kind : asset.type;
    add("EF-4", "effect", clip, `${what} ${id}, which is a ${kind} and not an image.`);
    return undefined;
  }

  const { ending } = timeline;
  if (ending?.kind === "go-to") {
    const next = lookup(ending.beat);
    if (next?.type !== "timeline") {
      issues.push({
        rule: "EN-1",
        code: "timeline-ending",
        path: "ending",
        message: `EN-1: goes to ${ending.beat}, ${next === undefined ? "which does not exist" : `which is a ${next.type === "atomic" ? next.kind : next.type}, not a timeline`}.`,
      });
    }
  }
  if (ending?.kind === "loop" && timeline.durationMs < RING_MIN_MS) {
    issues.push({
      rule: "EN-2",
      code: "timeline-ring",
      path: "ending",
      message: `EN-2: loops every ${seconds(timeline.durationMs)}. A loop lasts at least a second.`,
    });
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

  // Every other track: one clip at a time on a row. Movements and
  // effects are held to a row of their own picture, since those of two pictures overlap for as long
  // as their pictures do.
  const rows = new Map<string, { clip: TimelineClip; window: ClipWindow }[]>();
  for (const clip of timeline.clips) {
    const window = clipWindow(timeline, clip);
    if (window === undefined || clip.track === "picture") continue;
    const lane = clip.track === "tower" ? towerLane(lookup, clip) : undefined;
    // A Tower sound has no known length, so its clip is a start and covers nothing.
    if (lane === "sound") continue;
    const key =
      clip.track === "camera"
        ? `camera:${clip.picture}`
        : clip.track === "visual"
          ? `visual:${clip.picture}:${clip.row ?? 0}`
          : lane !== undefined
            ? `tower:${lane}`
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

/**
 * What an author should know about a beat that still plays: Tower sounds that may cut each other off
 * (TW-2), lights that change while a drum turns (TW-3) and old words that play nothing (TW-4).
 * Kept apart from `timelineIssues`, since everything there is refused.
 */
export function timelineWarnings(timeline: Timeline, lookup: Lookup): TimelineIssue[] {
  const warn = (rule: string, code: string, clip: TimelineClip, text: string): TimelineIssue => ({
    rule,
    code,
    clip: clip.id,
    path: `clips.${timeline.clips.indexOf(clip)}`,
    message: `${rule}: clip ${clip.id} ${text}`,
  });
  const clips = clipsOn(timeline, "tower");
  const on = (lane: TowerPiece["kind"]) => clips.filter((clip) => towerLane(lookup, clip) === lane);
  const sounds = on("sound");
  const lights = on("lights");
  return [
    ...sounds.flatMap((clip, index) => {
      const before = sounds[index - 1];
      if (before === undefined || clip.startMs - before.startMs >= TOWER_SOUND_GAP_MS) return [];
      const gap = seconds(clip.startMs - before.startMs);
      return [
        warn(
          "TW-2",
          "tower-sounds",
          clip,
          `starts ${gap} after the Tower sound ${before.id}, and may cut it off.`,
        ),
      ];
    }),
    ...on("drums").flatMap((drum) => {
      const end = drum.startMs + drum.durationMs;
      const turning = (at: number) => at > drum.startMs && at < end;
      return lights
        .filter(
          (light) =>
            light.startMs === drum.startMs ||
            turning(light.startMs) ||
            turning(light.startMs + light.durationMs),
        )
        .map((light) =>
          warn("TW-3", "tower-lights", light, `changes the lights while ${drum.id} turns a drum.`),
        );
    }),
    ...clips.flatMap((clip) =>
      towerPieces(lookup, clip).words.map((word) =>
        warn(
          "TW-4",
          "tower-word",
          clip,
          `plays the old word "${word}", which stands for nothing the Tower does.`,
        ),
      ),
    ),
  ];
}

/** TL-9: a chain or composite that plays a timeline. Only a binding, or a pool it draws, may. */
export function nestedTimelineIssues(
  assets: Readonly<Record<string, Asset>>,
): { id: string; issue: TimelineIssue }[] {
  const lookup: Lookup = (id) => (Object.hasOwn(assets, id) ? assets[id] : undefined);
  return Object.entries(assets).flatMap(([id, asset]) => {
    const refs =
      asset.type === "chain"
        ? [...asset.steps.map((step) => step.ref), asset.ambient, asset.music]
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

/** EN-2: beats that only go to each other, with less than a second in the whole ring. */
export function endingRingIssues(
  assets: Readonly<Record<string, Asset>>,
): { id: string; issue: TimelineIssue }[] {
  const beat = (id: string) => {
    const asset = Object.hasOwn(assets, id) ? assets[id] : undefined;
    return asset?.type === "timeline" ? asset : undefined;
  };
  const done = new Set<string>();
  return Object.keys(assets).flatMap((first) => {
    const path: string[] = [];
    let id: string | undefined = first;
    while (id !== undefined && !done.has(id)) {
      done.add(id);
      path.push(id);
      const ending: Ending | undefined = beat(id)?.ending;
      id = ending?.kind === "go-to" ? ending.beat : undefined;
    }
    // Only a beat of this same walk closes a ring. One met on an earlier walk was judged there.
    const start = id === undefined ? -1 : path.indexOf(id);
    if (start === -1) return [];
    const ring = path.slice(start);
    const length = ring.reduce((sum, one) => sum + (beat(one)?.durationMs ?? 0), 0);
    if (length >= RING_MIN_MS) return [];
    return [
      {
        id: ring[0] as string,
        issue: {
          rule: "EN-2",
          code: "timeline-ring",
          path: "ending",
          message: `EN-2: goes round ${[...ring, ring[0]].join(" → ")} in ${seconds(length)}. A ring of beats lasts at least a second.`,
        },
      },
    ];
  });
}
