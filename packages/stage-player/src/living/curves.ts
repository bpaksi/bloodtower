// The slow, uneven changes of the living effects: a candle, a fire, a walk. Pure functions of time,
// so the same moment is always the same picture (decision 0007). They are the approved demo's
// (design/mockups/living-beats).

const rnd = (x: number): number => {
  const s = Math.sin(x * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

/** A steady number between 0 and 1 for a whole number: the same draw every time. */
export const pick = (index: number, seed: number): number => rnd(index * 7.13 + seed * 31.7 + 0.5);

/** Smooth noise along one line, 0 to 1. */
const noise = (x: number): number => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return rnd(i) * (1 - u) + rnd(i + 1) * u;
};

/** How bright a candle is, about 1. It wavers all the time and gutters now and then. */
export function candleLevel(seconds: number, seed: number): number {
  let level =
    0.8 +
    0.22 * noise(seconds * 1.3 + seed * 31) +
    0.13 * (noise(seconds * 5.1 + seed * 17) - 0.5) +
    0.07 * (noise(seconds * 13 + seed * 7) - 0.5);
  const gutter = noise(seconds * 0.33 + seed * 53);
  if (gutter > 0.78) level -= (gutter - 0.78) * 1.9 * (0.6 + 0.4 * noise(seconds * 9 + seed));
  return level + 0.06;
}

/** How bright a fire is, about 1. */
export const fireLevel = (seconds: number): number =>
  0.86 +
  0.3 * noise(seconds * 2.1 + 4) +
  0.24 * (noise(seconds * 6.3 + 9) - 0.5) +
  0.14 * (noise(seconds * 14) - 0.5);

const smooth = (share: number): number => {
  const x = Math.min(1, Math.max(0, share));
  return x * x * x * (x * (6 * x - 15) + 10);
};

/** How long the figure takes to cross its window. */
export const FIGURE_WALK_MS = 11_000;
/** The first of its regular passes, so a viewer does not wait the whole gap for one. */
export const FIGURE_FIRST_MS = 8_000;

/** The figure at one moment. Lengths are in halves of the window's width, 0 in its middle. */
export type Figure = {
  readonly x: number;
  readonly size: number;
  /** How soft its edge is. It sharpens as the figure nears the glass. */
  readonly blur: number;
  /** -1 walking, 1 turned to look out. */
  readonly turn: number;
};

/** The figure `ms` into its walk: it enters, slows, stops, turns to look out and goes on. */
export function figureAt(ms: number): Figure | undefined {
  if (ms < 0 || ms >= FIGURE_WALK_MS) return undefined;
  const s = ms / 1000;
  const stopped = s >= 4 && s < 7.2;
  const x =
    s < 4 ? -1.25 + 1.05 * smooth(s / 4) : stopped ? -0.2 : -0.2 + 1.55 * smooth((s - 7.2) / 3.8);
  const near = smooth((s - 2.6) / 1.8) * (1 - smooth((s - 7) / 2));
  const sway = stopped ? 0 : Math.sin(s * 4.2) * 0.018;
  return {
    x: x + sway * 0.6,
    size: 0.94 + 0.17 * near,
    blur: 0.13 - 0.085 * near,
    turn: smooth((s - 4.4) / 0.9) * (1 - smooth((s - 6.6) / 0.8)) * 2 - 1,
  };
}

/** How far into a pass the figure is, `sinceMs` after its effect began, or `undefined` between two. */
export function figurePass(sinceMs: number, everyMs: number): number | undefined {
  const first = Math.min(FIGURE_FIRST_MS, everyMs / 2);
  const into = sinceMs - first;
  if (into < 0) return undefined;
  const walk = into % everyMs;
  return walk < FIGURE_WALK_MS ? walk : undefined;
}
