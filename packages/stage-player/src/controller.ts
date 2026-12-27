// The beat playback controller: four persistent channels (backdrop, ambient, music, stage) driven
// by beats and their steps. Pure functions over an immutable state, so the React player, the
// engine and tests all step it the same way. Timers and media live in the caller.
import type { FoeSlot } from "@dark-tower/pack-core";
import type { ResolvedFoe } from "./frame.ts";
import type { LivePicture } from "./living/live.ts";
import type { Quality } from "./living/quality.ts";
import type { SceneInput } from "./living/scene.ts";
import type { Pose } from "./motion.ts";
import type { StageMedia, StageStep, StageTimeline, StageTransition } from "./plan.ts";

export const STAGE_CHANNELS = ["backdrop", "ambient", "music", "stage"] as const;
export type StageChannel = (typeof STAGE_CHANNELS)[number];
export type BedChannel = "ambient" | "music";

/** Bed volume while a voice line plays. */
export const DUCK_GAIN = 0.3;
/** How long a bed takes to fade in, duck, restore or fade out. */
export const BED_FADE_MS = 600;

/** A composited foe held across a beat handover (#1410). */
export type HeldFoe = {
  readonly foe: ResolvedFoe;
  readonly slot: FoeSlot;
  readonly pose: Pose;
  readonly ratio?: number | undefined;
  readonly reducedMotion?: boolean | undefined;
};

/** A picture a timeline left on show. With `poses` it stands where it was, image by image. */
export type HeldMedia = StageMedia & {
  readonly poses?: readonly Pose[] | undefined;
  /** Its effects go on, on the canvas they were on. */
  readonly living?: HeldLiving | undefined;
  /** The composited foe standing in this picture when the beat handed over. */
  readonly foe?: HeldFoe | undefined;
};
export type HeldLiving = {
  readonly picture: LivePicture;
  /** What it shows, now. */
  readonly now: () => SceneInput;
  readonly quality?: Quality | undefined;
};

export type BackdropState = {
  readonly media: HeldMedia;
  readonly transition: StageTransition;
  /** The backdrop being faded out, until `settle`. */
  readonly previous?: HeldMedia | undefined;
};

/** An ambience or music a timeline left sounding. There may be several on one channel. */
export type CarriedBed = {
  /** Tells two beds apart, also when they play one file. */
  readonly key: string;
  readonly channel: BedChannel;
  readonly media: StageMedia;
  /** The beat whose timeline started it. */
  readonly owner: string;
  readonly status: "playing" | "fading-out";
  /** How long its fade-out has left, when it is fading. */
  readonly fadeMs: number;
  /** Its level between 0 and 1 when it was handed over. */
  readonly gain: number;
  /** How far into its file it was, in seconds. */
  readonly position: number;
};

/** What a timeline leaves behind when the next beat starts. */
export type Handover = {
  readonly picture?: HeldMedia | undefined;
  readonly beds: readonly CarriedBed[];
};

export type BedState = {
  readonly media: StageMedia;
  /** The beat that started this bed; an exit beat for it fades it out. */
  readonly owner: string;
  readonly status: "playing" | "fading-out";
  /** The bed being crossfaded out, until `settle`. */
  readonly previous?: StageMedia | undefined;
};

export type StageFrame = {
  /** What the stage shows now. Under `hold` it carries the held speaker, portrait and caption. */
  readonly step: StageStep;
  readonly transition: StageTransition;
  /** The frame being faded out, until `settle`. */
  readonly previous?: StageStep | undefined;
};

export type StageState = {
  readonly beatId?: string | undefined;
  readonly steps: readonly StageStep[];
  /** The current step; -1 before the first. */
  readonly index: number;
  /** True once the beat has no more steps (a zero-asset beat is finished at once). */
  readonly finished: boolean;
  readonly backdrop?: BackdropState | undefined;
  readonly ambient?: BedState | undefined;
  readonly music?: BedState | undefined;
  readonly stage?: StageFrame | undefined;
  readonly voicePlaying: boolean;
  /** The timeline that is the beat. It plays by its own clock, over the channels. */
  readonly timeline?: StageTimeline | undefined;
  readonly carried: readonly CarriedBed[];
};

export type BeatStart = {
  readonly beatId: string;
  readonly steps: readonly StageStep[];
  /** The beat this one closes; its beds fade out. Defaults to `exitedBeat(beatId)`. */
  readonly exits?: string | undefined;
  readonly timeline?: StageTimeline | undefined;
  /** What the timeline before this beat leaves behind. */
  readonly handover?: Handover | undefined;
};

export function initialStageState(): StageState {
  return { steps: [], index: -1, finished: true, voicePlaying: false, carried: [] };
}

/** `building.leave` closes `building.enter`; `x.exit` closes `x.enter`. */
export function exitedBeat(beatId: string): string | undefined {
  const dot = beatId.lastIndexOf(".");
  if (dot < 0) return undefined;
  const verb = beatId.slice(dot + 1);
  return verb === "leave" || verb === "exit" ? `${beatId.slice(0, dot)}.enter` : undefined;
}

function nextBed(
  current: BedState | undefined,
  media: StageMedia | undefined,
  owner: string,
): BedState | undefined {
  if (media === undefined) return current;
  if (current !== undefined && current.media.id === media.id) {
    // Same bed: it keeps playing (and keeps its owner), even if it was fading out.
    return current.status === "playing" ? current : { ...current, status: "playing" };
  }
  return {
    media,
    owner,
    status: "playing",
    previous: current?.status === "playing" ? current.media : undefined,
  };
}

/** Fades out the carried beds of one channel. One already fading finishes its own fade. */
function fadeCarried(
  carried: readonly CarriedBed[],
  gone: (bed: CarriedBed) => boolean,
): readonly CarriedBed[] {
  if (!carried.some((bed) => bed.status === "playing" && gone(bed))) return carried;
  return carried.map((bed) =>
    bed.status === "playing" && gone(bed)
      ? { ...bed, status: "fading-out", fadeMs: BED_FADE_MS }
      : bed,
  );
}

/** Visual fields a `hold` keeps from the frame before. One-shot audio never carries over. */
function heldStep(previous: StageStep | undefined, step: StageStep): StageStep {
  if (previous === undefined) return step;
  const held: StageStep = {
    ref: step.ref,
    transition: step.transition,
    speaker: previous.speaker,
    portrait: previous.portrait,
    caption: previous.caption,
  };
  const out: Record<string, unknown> = { ...held };
  for (const [key, value] of Object.entries(step)) if (value !== undefined) out[key] = value;
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  return out as StageStep;
}

function applyStep(state: StageState, step: StageStep, owner: string): StageState {
  const backdrop: BackdropState | undefined =
    step.backdrop === undefined
      ? state.backdrop
      : {
          media: step.backdrop,
          transition: step.transition,
          previous:
            step.transition === "crossfade" || step.transition === "fade"
              ? state.backdrop?.media
              : undefined,
        };
  const prior = state.stage?.step;
  const shown = step.transition === "hold" ? heldStep(prior, step) : step;
  const stage: StageFrame = {
    step: shown,
    transition: step.transition,
    previous: step.transition === "crossfade" || step.transition === "fade" ? prior : undefined,
  };
  return {
    ...state,
    backdrop,
    ambient: nextBed(state.ambient, step.ambient, owner),
    music: nextBed(state.music, step.music, owner),
    carried: fadeCarried(state.carried, (bed) => step[bed.channel] !== undefined),
    stage,
    voicePlaying: step.voice !== undefined,
  };
}

/**
 * Starts a beat. Its first step plays at once; with no steps (a beat that resolved to zero
 * assets) the backdrop and beds stay exactly as they were, so nothing flashes blank.
 */
export function startBeat(state: StageState, beat: BeatStart): StageState {
  const exits = beat.exits ?? exitedBeat(beat.beatId);
  const fade = (bed: BedState | undefined): BedState | undefined =>
    bed !== undefined && exits !== undefined && bed.owner === exits && bed.status === "playing"
      ? { ...bed, status: "fading-out" }
      : bed;
  const { handover, timeline } = beat;
  // Whatever a timeline left takes the channels first, so this beat starts from what was on show.
  const held = handover?.picture;
  const base: StageState = {
    ...state,
    backdrop: held === undefined ? state.backdrop : { media: held, transition: "cut" },
    timeline,
    carried: fadeCarried(
      [...state.carried, ...(handover?.beds ?? [])],
      (bed) => bed.owner === exits,
    ),
    beatId: beat.beatId,
    steps: beat.steps,
    index: -1,
    finished: beat.steps.length === 0 && timeline === undefined,
    ambient: fade(state.ambient),
    music: fade(state.music),
    stage: undefined,
    voicePlaying: false,
  };
  const [first] = beat.steps;
  if (first === undefined) return base;
  // The outgoing beat's last frame is the one a crossfade or hold starts from.
  return { ...applyStep({ ...base, stage: state.stage }, first, beat.beatId), index: 0 };
}

/** Moves to the next step, or marks the beat finished and leaves the last frame up. */
export function advance(state: StageState): StageState {
  const next = state.steps[state.index + 1];
  if (next === undefined) return { ...state, finished: true, voicePlaying: false };
  return { ...applyStep(state, next, state.beatId ?? ""), index: state.index + 1 };
}

/** A timeline's ending leads to another one: it plays in the same beat, over what was left on show. */
export function goTo(
  state: StageState,
  timeline: StageTimeline,
  handover: Handover | undefined,
): StageState {
  return {
    ...state,
    backdrop:
      handover?.picture === undefined
        ? state.backdrop
        : { media: handover.picture, transition: "cut" },
    carried: [...state.carried, ...(handover?.beds ?? [])],
    timeline,
  };
}

/** A timeline reached its end. Its last picture stays, and its beds carry on. */
export function timelineEnded(state: StageState): StageState {
  return state.timeline === undefined || state.finished ? state : { ...state, finished: true };
}

/** A timeline's own ambience or music starts, so whatever sounded on that channel fades out. */
export function releaseBeds(state: StageState, channel: BedChannel): StageState {
  const bed = state[channel];
  return {
    ...state,
    carried: fadeCarried(state.carried, (one) => one.channel === channel),
    ...(bed?.status === "playing" ? { [channel]: { ...bed, status: "fading-out" } } : {}),
  };
}

/** Drops a carried bed whose fade has ended. */
export function dropCarried(state: StageState, key: string): StageState {
  return { ...state, carried: state.carried.filter((bed) => bed.key !== key) };
}

export function voiceEnded(state: StageState): StageState {
  return state.voicePlaying ? { ...state, voicePlaying: false } : state;
}

/** True when a visual layer is still fading out. */
export function hasVisualTransition(state: StageState): boolean {
  return state.backdrop?.previous !== undefined || state.stage?.previous !== undefined;
}

/** True when a bed is fading out or crossfading. */
export function hasAudioTransition(state: StageState): boolean {
  return [state.ambient, state.music].some(
    (b) => b !== undefined && (b.status === "fading-out" || b.previous !== undefined),
  );
}

/**
 * Drops the layers a finished transition faded out (`visual`), and beds that have faded to
 * silence (`audio`). The player settles each on its own timer; `all` does both.
 */
export function settle(state: StageState, part: "visual" | "audio" | "all" = "all"): StageState {
  const bed = (b: BedState | undefined): BedState | undefined => {
    if (b === undefined || b.status === "fading-out") return undefined;
    return b.previous === undefined ? b : { ...b, previous: undefined };
  };
  const visual = part !== "audio";
  const audio = part !== "visual";
  return {
    ...state,
    backdrop:
      !visual || state.backdrop?.previous === undefined
        ? state.backdrop
        : { ...state.backdrop, previous: undefined },
    stage:
      !visual || state.stage?.previous === undefined
        ? state.stage
        : { ...state.stage, previous: undefined },
    ambient: audio ? bed(state.ambient) : state.ambient,
    music: audio ? bed(state.music) : state.music,
  };
}

/** How long a caption-only step stays up, at the least. */
export const CAPTION_MIN_MS = 2000;
/** Reading time per caption character, past the minimum. */
export const CAPTION_MS_PER_CHAR = 45;
/** How long a visual-only step (a backdrop or portrait with no timing) stays up. */
export const VISUAL_STEP_MS = 2500;

/**
 * How long a step plays before auto-advance: the chain's `durationMs` when it has one, else
 * `"voice"` (advance when the voice ends), else reading time for a caption, else a visual hold.
 * A step that only fires audio one-shots or a tower cue advances at once.
 */
export function stepDwellMs(step: StageStep): number | "voice" {
  if (step.durationMs !== undefined) return step.durationMs;
  if (step.voice !== undefined) return "voice";
  if (step.caption !== undefined) {
    return Math.max(CAPTION_MIN_MS, [...step.caption].length * CAPTION_MS_PER_CHAR);
  }
  if (step.backdrop !== undefined || step.portrait !== undefined || step.speaker !== undefined) {
    return VISUAL_STEP_MS;
  }
  return 0;
}

/** The volume a bed should play at now: 0 when muted, absent or fading out; ducked under voice. */
export function bedGain(
  state: StageState,
  channel: BedChannel,
  opts: { muted?: boolean } = {},
): number {
  const bed = state[channel];
  if (opts.muted === true || bed === undefined || bed.status === "fading-out") return 0;
  return state.voicePlaying ? DUCK_GAIN : 1;
}
