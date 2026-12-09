// The beat playback controller: four persistent channels (backdrop, ambient, music, stage) driven
// by beats and their steps. Pure functions over an immutable state, so the React player, the
// engine and tests all step it the same way. Timers and media live in the caller.
import type { StageMedia, StageStep, StageTransition } from "./plan.ts";

export const STAGE_CHANNELS = ["backdrop", "ambient", "music", "stage"] as const;
export type StageChannel = (typeof STAGE_CHANNELS)[number];
export type BedChannel = "ambient" | "music";

/** Bed volume while a voice line plays. */
export const DUCK_GAIN = 0.3;

export type BackdropState = {
  readonly media: StageMedia;
  readonly transition: StageTransition;
  /** The backdrop being faded out, until `settle`. */
  readonly previous?: StageMedia | undefined;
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
};

export type BeatStart = {
  readonly beatId: string;
  readonly steps: readonly StageStep[];
  /** The beat this one closes; its beds fade out. Defaults to `exitedBeat(beatId)`. */
  readonly exits?: string | undefined;
};

export function initialStageState(): StageState {
  return { steps: [], index: -1, finished: true, voicePlaying: false };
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
  const base: StageState = {
    ...state,
    beatId: beat.beatId,
    steps: beat.steps,
    index: -1,
    finished: beat.steps.length === 0,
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
