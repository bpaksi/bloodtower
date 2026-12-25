// How sharp a living picture is drawn, from how long its frames take (#1321). Pure, but for the one
// `pace` a page keeps: a TV that was slow in one beat is slow in the next.

/** The width it is drawn at, at most. After the last one the effects are left out. */
export const WIDTHS = [1920, 1600, 1280] as const;
/** Slower than this, on average over the window, is slow. */
export const SLOW_FRAME_MS = 24;
export const SLOW_WINDOW_MS = 2000;
/** A frame this late is a stall, or a tab that was hidden. It says nothing of the drawing. */
export const STALL_MS = 250;
/** A display that draws 24 times a second is slow by itself, and still good to look at. */
export const DISPLAY_FRAME_MS = 42;

export type Quality = { readonly width: number; readonly effects: boolean };

export type Pace = {
  /** An index of `WIDTHS`, or one past it: no effects. */
  readonly step: number;
  readonly frames: number;
  readonly spentMs: number;
  /** How long a frame took at full sharpness. */
  readonly fullMs?: number | undefined;
  /** The display is what is slow, so nothing is measured any more. */
  readonly display: boolean;
};

export const NEW_PACE: Pace = { step: 0, frames: 0, spentMs: 0, display: false };

export const qualityOf = ({ step }: Pace): Quality => ({
  width: WIDTHS[Math.min(step, WIDTHS.length - 1)] ?? WIDTHS[0],
  effects: step < WIDTHS.length,
});

/** The pace after one more frame. Inside a beat it only ever steps down. */
export function afterFrame(pace: Pace, frameMs: number): Pace {
  if (pace.display || pace.step >= WIDTHS.length || frameMs > STALL_MS) return pace;
  const frames = pace.frames + 1;
  const spentMs = pace.spentMs + frameMs;
  if (spentMs < SLOW_WINDOW_MS) return { ...pace, frames, spentMs };
  const average = spentMs / frames;
  const fullMs = pace.step === 0 ? average : pace.fullMs;
  const fresh = { step: pace.step, frames: 0, spentMs: 0, fullMs, display: false };
  if (average <= SLOW_FRAME_MS) return fresh;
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

export const pagePace = {
  quality: (): Quality => qualityOf(pace),
  /** A living picture was drawn at `now`. Returns what to log, when it changed the sharpness. */
  frame(now: number): string | undefined {
    const took = now - lastFrame;
    // Two pictures of one frame, as in a crossfade.
    if (took < 4) return undefined;
    lastFrame = now;
    const before = pace;
    pace = afterFrame(pace, took);
    return pace.step !== before.step || pace.display !== before.display
      ? paceText(pace)
      : undefined;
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
