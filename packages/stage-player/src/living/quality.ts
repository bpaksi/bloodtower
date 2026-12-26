// How sharp a living picture is drawn, from how long its frames take (#1321). Pure, but for the one
// `pace` a page keeps: a TV that was slow in one beat is slow in the next.

/** The width it is drawn at, at most. After the last one the effects are left out. */
export const WIDTHS = [1920, 1600, 1280] as const;
/** Slower than this, on average over the window, is slow. */
export const SLOW_FRAME_MS = 24;
export const SLOW_WINDOW_MS = 2000;
/** A frame this late is a stall, or a tab that was hidden. It says nothing of the drawing. */
export const STALL_MS = 250;
/**
 * This many stalls in a row, for this long together, are the drawing after all, as without a graphics
 * card. A page that loads can stall for a second; one that draws too slowly must not go on for many.
 */
export const STALLS = 4;
export const STALLED_MS = 2000;
/** So slow, twice over, that fewer points do not help. The first time may be a page loading. */
export const HOPELESS_FRAME_MS = 72;
/** A display that draws 24 times a second is slow by itself, and still good to look at. */
export const DISPLAY_FRAME_MS = 42;

export type Quality = { readonly width: number; readonly effects: boolean };

export type Pace = {
  /** An index of `WIDTHS`, or one past it: no effects. */
  readonly step: number;
  readonly frames: number;
  readonly spentMs: number;
  /** Stalls in a row, up to now. */
  readonly stalls: number;
  /** How long those took together. */
  readonly stalledMs: number;
  /** How long a frame took at full sharpness. */
  readonly fullMs?: number | undefined;
  /** The display is what is slow, so nothing is measured any more. */
  readonly display: boolean;
};

export const NEW_PACE: Pace = {
  step: 0,
  frames: 0,
  spentMs: 0,
  stalls: 0,
  stalledMs: 0,
  display: false,
};

export const qualityOf = ({ step }: Pace): Quality => ({
  width: WIDTHS[Math.min(step, WIDTHS.length - 1)] ?? WIDTHS[0],
  effects: step < WIDTHS.length,
});

const withoutEffects = (pace: Pace): Pace => ({
  ...NEW_PACE,
  step: WIDTHS.length,
  fullMs: pace.fullMs,
});

/** The pace after one more frame. Inside a beat it only ever steps down. */
export function afterFrame(pace: Pace, frameMs: number): Pace {
  if (pace.display || pace.step >= WIDTHS.length) return pace;
  if (frameMs > STALL_MS) {
    const stalls = pace.stalls + 1;
    const stalledMs = pace.stalledMs + frameMs;
    return stalls >= STALLS && stalledMs >= STALLED_MS
      ? withoutEffects(pace)
      : { ...pace, stalls, stalledMs };
  }
  const frames = pace.frames + 1;
  const spentMs = pace.spentMs + frameMs;
  if (spentMs < SLOW_WINDOW_MS) return { ...pace, frames, spentMs, stalls: 0, stalledMs: 0 };
  const average = spentMs / frames;
  const fullMs = pace.step === 0 ? average : pace.fullMs;
  const fresh = { ...NEW_PACE, step: pace.step, fullMs };
  if (average <= SLOW_FRAME_MS) return fresh;
  if (average > HOPELESS_FRAME_MS && pace.step > 0) return withoutEffects(fresh);
  const last = pace.step === WIDTHS.length - 1;
  // Fewer points made it no faster, so the drawing is not what takes the time.
  if (last && fullMs !== undefined && average > fullMs * 0.92 && average <= DISPLAY_FRAME_MS) {
    return { ...fresh, step: 0, display: true };
  }
  return { ...fresh, step: pace.step + 1 };
}

/** The next beat tries one step sharper. */
export const nextBeat = (pace: Pace): Pace => ({
  ...pace,
  step: Math.max(0, pace.step - 1),
  frames: 0,
  spentMs: 0,
  stalls: 0,
  stalledMs: 0,
});

/** What a step down is called in the log. */
export const paceText = (pace: Pace): string =>
  pace.display
    ? "The display is slow by itself. Living pictures go back to full sharpness."
    : pace.step >= WIDTHS.length
      ? "Frames are too slow. The effects of living pictures are left out for this beat."
      : `Frames are too slow. Living pictures are drawn ${qualityOf(pace).width} wide.`;

let pace = NEW_PACE;
let lastFrame = 0;
/** Something new was drawn in that frame, so the time up to the next one is what it took. */
let lastDrew = false;

export const pagePace = {
  quality: (): Quality => qualityOf(pace),
  /**
   * A living picture came by at `now`, and `drew` says whether it had anything new to draw. Returns
   * what to log, when it changed the sharpness.
   */
  frame(now: number, drew: boolean): string | undefined {
    const took = now - lastFrame;
    // The first one of a run has none before it.
    if (lastFrame === 0) {
      lastFrame = now;
      lastDrew = drew;
      return undefined;
    }
    // Two pictures of one frame, as in a crossfade.
    if (took < 4) {
      lastDrew ||= drew;
      return undefined;
    }
    const counts = lastDrew;
    lastFrame = now;
    lastDrew = drew;
    if (!counts) return undefined;
    const before = pace;
    pace = afterFrame(pace, took);
    return pace.step !== before.step || pace.display !== before.display
      ? paceText(pace)
      : undefined;
  },
  /** The drawing stops, or starts again: the time up to the next frame says nothing. */
  rest(): void {
    lastFrame = 0;
  },
  nextBeat(): void {
    pace = nextBeat(pace);
  },
  /** For tests. */
  reset(): void {
    pace = NEW_PACE;
    lastFrame = 0;
  },
};
