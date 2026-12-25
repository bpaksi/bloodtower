/**
 * Ink bats on the title page (#877). Pure helpers: the `bats.json` shape, the hero-to-viewport
 * crop, the flight keyframes and the scheduler. The React layer is `InkBats.tsx`.
 *
 * Paths live in `public/landing/bats.json` in hero coordinates (x = px / 1920, y = px / 1080,
 * y down), so a repaint of `hero.webp` only moves the data. The animation is plain CSS
 * `@keyframes` on SVG groups: no per-frame React state and no timers per frame.
 */

import {
  type BatPath,
  type BatsConfig,
  DISPLAY_WIDTH_AT_SCALE_1,
  FLAP_FPS,
  FRAME_WIDTH,
  flattenPath,
  batFrame as frameAt,
  HERO_HEIGHT,
  HERO_WIDTH,
  interpolate,
  pointAt,
} from "@dark-tower/stage-player/bats";

export {
  ANCHOR_X,
  ANCHOR_Y,
  type BatPath,
  type BatsConfig,
  type BezierSegment,
  batFrame as frameAt,
  DISPLAY_WIDTH_AT_SCALE_1,
  FLAP_FPS,
  FLAP_FRAMES,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  flattenPath,
  GLIDE_FRAME,
  HERO_HEIGHT,
  HERO_WIDTH,
  interpolate,
  type Keys,
  type Point,
  parseBatsConfig,
  pointAt,
} from "@dark-tower/stage-player/bats";

export const BATS_CONFIG_URL = "/landing/bats.json";
export const TOWER_MASK_URL = "/landing/bats/tower-mask.png";

/**
 * The crop of `.bt-title-backdrop` (`title-screen.css`): `cover` with `left top`, and at
 * aspect ratios of 3 / 4 or narrower `72% center`. `title-screen.css` repeats these numbers for
 * the bat stage and `inkBats.test.ts` holds the two in step.
 */
export const PORTRAIT_MAX_ASPECT = 3 / 4;
export const PORTRAIT_POSITION_X = 0.72;
export const PORTRAIT_POSITION_Y = 0.5;

// ---- The crop -------------------------------------------------------------------------------

export type Viewport = { width: number; height: number };

/**
 * Where hero pixel (heroX, heroY) lands in the viewport under the backdrop's `cover` crop.
 * This is the model that the CSS bat stage reproduces.
 */
export function heroToViewport(
  heroX: number,
  heroY: number,
  viewport: Viewport,
): { x: number; y: number } {
  const scale = Math.max(viewport.width / HERO_WIDTH, viewport.height / HERO_HEIGHT);
  const portrait = viewport.width / viewport.height <= PORTRAIT_MAX_ASPECT;
  const offsetX = (viewport.width - HERO_WIDTH * scale) * (portrait ? PORTRAIT_POSITION_X : 0);
  const offsetY = (viewport.height - HERO_HEIGHT * scale) * (portrait ? PORTRAIT_POSITION_Y : 0);
  return { x: heroX * scale + offsetX, y: heroY * scale + offsetY };
}

/** Which fraction of the path (by arc length) is inside the viewport under the crop. */
export function visibleFraction(path: BatPath, viewport: Viewport, samples = 120): number {
  const flat = flattenPath(path);
  let inside = 0;
  for (let i = 0; i <= samples; i++) {
    const hero = pointAt(flat, i / samples);
    const at = heroToViewport(hero.x, hero.y, viewport);
    if (at.x >= 0 && at.x <= viewport.width && at.y >= 0 && at.y <= viewport.height) inside++;
  }
  return inside / (samples + 1);
}

/** A bat is not worth flying when too little of its path shows. */
export const MIN_VISIBLE_FRACTION = 0.25;

/** The path fits the viewport: its aspect rule from the data, and enough of it on screen. */
export function isEligible(path: BatPath, viewport: Viewport): boolean {
  if (viewport.width <= 0 || viewport.height <= 0) return false;
  const aspect = viewport.width / viewport.height;
  const portraitOk = path.allowPortraitIpad && aspect <= PORTRAIT_MAX_ASPECT;
  if (aspect < path.minViewportAspect && !portraitOk) return false;
  return visibleFraction(path, viewport) >= MIN_VISIBLE_FRACTION;
}

// ---- The keyframes --------------------------------------------------------------------------

const round = (value: number, places = 2) => Number(value.toFixed(places));

/** The names of one path's generated animations. */
export const animationName = (pathId: string, part: "move" | "fade" | "flap") =>
  `bt-bat-${pathId}-${part}`;

const KEYFRAME_STEPS = 80;

/**
 * The CSS for one path: the move (translate, bank and scale), the fade and the sprite frames.
 * The sprite is shown at 0.5 x the path scale: 96 hero px per frame width at scale 1.
 */
export function buildPathCss(path: BatPath): string {
  const flat = flattenPath(path);
  const move: string[] = [];
  for (let i = 0; i <= KEYFRAME_STEPS; i++) {
    const u = i / KEYFRAME_STEPS;
    const at = pointAt(flat, u);
    const scale = (interpolate(path.scaleByU, u) * DISPLAY_WIDTH_AT_SCALE_1) / FRAME_WIDTH;
    const bank = interpolate(path.rotateDegByU, u);
    move.push(
      `${round(u * 100)}%{transform:translate(${round(at.x)}px,${round(at.y)}px) rotate(${round(bank)}deg) scale(${round(scale, 4)})}`,
    );
  }
  const fadeUs = new Set<number>([0, 1]);
  for (const [u] of path.opacityByU) fadeUs.add(u);
  const fade = [...fadeUs]
    .sort((a, b) => a - b)
    .map((u) => `${round(u * 100)}%{opacity:${round(interpolate(path.opacityByU, u), 3)}}`);
  const frameCount = Math.ceil(path.durationS * FLAP_FPS);
  const flap: string[] = [];
  for (let k = 0; k <= frameCount; k++) {
    const u = Math.min(1, k / FLAP_FPS / path.durationS);
    flap.push(`${round(u * 100, 3)}%{transform:translateX(-${frameAt(path, k) * FRAME_WIDTH}px)}`);
  }
  return [
    `@keyframes ${animationName(path.id, "move")}{${move.join("")}}`,
    `@keyframes ${animationName(path.id, "fade")}{${fade.join("")}}`,
    `@keyframes ${animationName(path.id, "flap")}{${flap.join("")}}`,
  ].join("\n");
}

/** Does the path pass behind the tower anywhere? Then the tower cut-out layer is needed. */
export const passesBehindTower = (path: BatPath) => path.behindTowerU.length > 0;

// ---- The schedule ---------------------------------------------------------------------------

export type Flight = {
  /** Counts up per flight, so React remounts the elements and the animation restarts. */
  key: number;
  path: BatPath;
  durationS: number;
  /** Hero px added to y for this flight. */
  yOffset: number;
};

export type Rng = () => number;

export const firstDelayMs = (config: BatsConfig) => config.schedule.firstDelayS * 1000;

export function gapMs(config: BatsConfig, rng: Rng): number {
  const [min, max] = config.schedule.gapS;
  return (min + (max - min) * rng()) * 1000;
}

/** A random eligible path, never the same one twice in a row unless it is the only choice. */
export function pickPath(
  config: BatsConfig,
  lastId: string | null,
  viewport: Viewport,
  rng: Rng,
): BatPath | null {
  if (viewport.width < config.schedule.disableBelowViewportWidthPx) return null;
  const eligible = config.paths.filter((path) => isEligible(path, viewport));
  const fresh = eligible.filter((path) => path.id !== lastId);
  const pool = fresh.length > 0 ? fresh : eligible;
  if (pool.length === 0) return null;
  return pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))] ?? null;
}

export function planFlight(config: BatsConfig, path: BatPath, key: number, rng: Rng): Flight {
  const jitter = config.schedule.durationJitter;
  return {
    key,
    path,
    durationS: round(path.durationS * (1 + (rng() * 2 - 1) * jitter), 3),
    yOffset: round((rng() * 2 - 1) * path.yJitterHeroPx, 1),
  };
}

export type Timers = {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

export type SchedulerOptions = {
  config: BatsConfig;
  rng: Rng;
  timers: Timers;
  viewport: () => Viewport;
  onStart: (flight: Flight) => void;
  onEnd: () => void;
};

/**
 * One bat at a time: the first after `firstDelayS`, then `gapS` of empty sky after each landing.
 * `stop` cancels everything (reduced motion on, tab hidden); `start` begins again from the
 * first delay.
 */
export function createBatScheduler(options: SchedulerOptions) {
  const { config, rng, timers, viewport, onStart, onEnd } = options;
  let handle: unknown = null;
  let running = false;
  let flying = false;
  let lastId: string | null = null;
  let count = 0;

  const wait = (ms: number, then: () => void) => {
    handle = timers.set(() => {
      handle = null;
      then();
    }, ms);
  };

  const launch = () => {
    const path = pickPath(config, lastId, viewport(), rng);
    if (!path) {
      wait(gapMs(config, rng), launch);
      return;
    }
    lastId = path.id;
    count += 1;
    const flight = planFlight(config, path, count, rng);
    flying = true;
    onStart(flight);
    wait(flight.durationS * 1000, () => {
      flying = false;
      onEnd();
      wait(gapMs(config, rng), launch);
    });
  };

  return {
    start() {
      if (running) return;
      running = true;
      wait(firstDelayMs(config), launch);
    },
    stop() {
      running = false;
      if (handle !== null) timers.clear(handle);
      handle = null;
      if (flying) {
        flying = false;
        onEnd();
      }
    },
  };
}
