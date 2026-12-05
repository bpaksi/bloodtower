/**
 * Ink bats on the title page (#877). Pure helpers: the `bats.json` shape, the hero-to-viewport
 * crop, the flight keyframes and the scheduler. The React layer is `InkBats.tsx`.
 *
 * Paths live in `public/landing/bats.json` in hero coordinates (x = px / 1920, y = px / 1080,
 * y down), so a repaint of `hero.webp` only moves the data. The animation is plain CSS
 * `@keyframes` on SVG groups: no per-frame React state and no timers per frame.
 */

export const BATS_CONFIG_URL = "/landing/bats.json";
export const TOWER_MASK_URL = "/landing/bats/tower-mask.png";

/** The hero painting is 1920 x 1080. Every path coordinate is relative to it. */
export const HERO_WIDTH = 1920;
export const HERO_HEIGHT = 1080;

/** The sprite sheet: 7 frames of 192 x 144 in one row. Frames 0-5 flap, frame 6 glides. */
export const FRAME_WIDTH = 192;
export const FRAME_HEIGHT = 144;
export const FLAP_FRAMES = 6;
export const GLIDE_FRAME = 6;
/** Frame pixel of the body centre. Every path point is where this pixel sits. */
export const ANCHOR_X = 96;
export const ANCHOR_Y = 78;
/** At path scale 1 a frame is 96 hero px wide, so the SVG scale is 0.5 x the path scale. */
export const DISPLAY_WIDTH_AT_SCALE_1 = 96;
export const FLAP_FPS = 8;

/**
 * The crop of `.bt-title-backdrop` (`title-screen.css`): `cover` with `left top`, and at
 * aspect ratios of 3 / 4 or narrower `72% center`. `title-screen.css` repeats these numbers for
 * the bat stage and `inkBats.test.ts` holds the two in step.
 */
export const PORTRAIT_MAX_ASPECT = 3 / 4;
export const PORTRAIT_POSITION_X = 0.72;
export const PORTRAIT_POSITION_Y = 0.5;

/** A keyframe list: `[u, value]` pairs with u from 0 to 1 along the flight. */
export type Keys = ReadonlyArray<readonly [number, number]>;

/** One cubic segment: `[x0, y0, c1x, c1y, c2x, c2y, x1, y1]`, normalized hero coordinates. */
export type BezierSegment = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export type BatPath = {
  id: string;
  sprite: string;
  durationS: number;
  bezierNormalized: ReadonlyArray<BezierSegment>;
  scaleByU: Keys;
  opacityByU: Keys;
  rotateDegByU: Keys;
  flap: { startFrameOffset: number; glideU: ReadonlyArray<readonly [number, number]> };
  behindTowerU: ReadonlyArray<readonly [number, number]>;
  bobHeroPx: { amplitude: number; periodS: number };
  yJitterHeroPx: number;
  minViewportAspect: number;
  allowPortraitIpad: boolean;
};

export type BatsConfig = {
  sprites: Record<string, { webp: string }>;
  schedule: {
    maxConcurrent: number;
    firstDelayS: number;
    gapS: readonly [number, number];
    durationJitter: number;
    disableBelowViewportWidthPx: number;
  };
  paths: ReadonlyArray<BatPath>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isPairs = (value: unknown): value is Keys =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isNumber));

/** A list of `[from, to]` spans of u. An empty list means none. */
const isSpans = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every((span) => Array.isArray(span) && span.length === 2 && span.every(isNumber));

const isSegment = (value: unknown): value is BezierSegment =>
  Array.isArray(value) && value.length === 8 && value.every(isNumber);

/** Check the parts of `bats.json` the layer reads. Throws a plain Error naming the first fault. */
export function parseBatsConfig(raw: unknown): BatsConfig {
  if (!isRecord(raw)) throw new Error("bats.json is not an object");
  const { sprites, schedule, paths } = raw;
  if (!isRecord(sprites)) throw new Error("bats.json: sprites missing");
  if (!isRecord(schedule)) throw new Error("bats.json: schedule missing");
  const gap = schedule.gapS;
  if (
    !Array.isArray(gap) ||
    gap.length !== 2 ||
    !isNumber(gap[0]) ||
    !isNumber(gap[1]) ||
    gap[0] > gap[1]
  ) {
    throw new Error("bats.json: schedule.gapS must be [min, max]");
  }
  for (const key of [
    "maxConcurrent",
    "firstDelayS",
    "durationJitter",
    "disableBelowViewportWidthPx",
  ]) {
    if (!isNumber(schedule[key])) throw new Error(`bats.json: schedule.${key} missing`);
  }
  if (!Array.isArray(paths) || paths.length === 0) throw new Error("bats.json: no paths");
  for (const path of paths) {
    if (!isRecord(path) || typeof path.id !== "string")
      throw new Error("bats.json: path has no id");
    const where = `bats.json: path ${path.id}`;
    const sprite = typeof path.sprite === "string" ? sprites[path.sprite] : undefined;
    if (!isRecord(sprite) || typeof sprite.webp !== "string") throw new Error(`${where}: sprite`);
    if (!isNumber(path.durationS) || path.durationS <= 0) throw new Error(`${where}: durationS`);
    if (!Array.isArray(path.bezierNormalized) || !path.bezierNormalized.every(isSegment)) {
      throw new Error(`${where}: bezierNormalized`);
    }
    if (path.bezierNormalized.length === 0) throw new Error(`${where}: bezierNormalized empty`);
    for (const key of ["scaleByU", "opacityByU", "rotateDegByU"]) {
      if (!isPairs(path[key])) throw new Error(`${where}: ${key}`);
    }
    if (!isRecord(path.flap) || !isNumber(path.flap.startFrameOffset))
      throw new Error(`${where}: flap`);
    if (!isSpans(path.flap.glideU)) throw new Error(`${where}: flap.glideU`);
    if (!isSpans(path.behindTowerU)) throw new Error(`${where}: behindTowerU`);
    if (
      !isRecord(path.bobHeroPx) ||
      !isNumber(path.bobHeroPx.amplitude) ||
      !isNumber(path.bobHeroPx.periodS)
    ) {
      throw new Error(`${where}: bobHeroPx`);
    }
    if (!isNumber(path.yJitterHeroPx)) throw new Error(`${where}: yJitterHeroPx`);
    if (!isNumber(path.minViewportAspect)) throw new Error(`${where}: minViewportAspect`);
    if (typeof path.allowPortraitIpad !== "boolean") throw new Error(`${where}: allowPortraitIpad`);
  }
  return raw as unknown as BatsConfig;
}

/** Linear interpolation in a keyframe list, clamped at both ends. */
export function interpolate(keys: Keys, u: number): number {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return 0;
  if (u <= first[0]) return first[1];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (!a || !b) continue;
    if (u <= b[0]) {
      const span = b[0] - a[0];
      return span <= 0 ? b[1] : a[1] + ((b[1] - a[1]) * (u - a[0])) / span;
    }
  }
  return last[1];
}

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

// ---- The path -------------------------------------------------------------------------------

export type Point = { x: number; y: number };

const SAMPLES_PER_SEGMENT = 160;

/** Dense polyline of the path in hero px, with cumulative arc length. */
export function flattenPath(path: BatPath): { points: Point[]; lengths: number[] } {
  const points: Point[] = [];
  for (const segment of path.bezierNormalized) {
    const [x0, y0, ax, ay, bx, by, x1, y1] = segment;
    for (let i = 0; i < SAMPLES_PER_SEGMENT; i++) {
      const t = i / SAMPLES_PER_SEGMENT;
      const m = 1 - t;
      const w0 = m * m * m;
      const w1 = 3 * m * m * t;
      const w2 = 3 * m * t * t;
      const w3 = t * t * t;
      points.push({
        x: (w0 * x0 + w1 * ax + w2 * bx + w3 * x1) * HERO_WIDTH,
        y: (w0 * y0 + w1 * ay + w2 * by + w3 * y1) * HERO_HEIGHT,
      });
    }
  }
  const tail = path.bezierNormalized[path.bezierNormalized.length - 1];
  if (tail) points.push({ x: tail[6] * HERO_WIDTH, y: tail[7] * HERO_HEIGHT });
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    lengths.push((lengths[i - 1] as number) + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return { points, lengths };
}

/** The point a fraction u of the way along the path by arc length: a constant speed. */
export function pointAt(flat: { points: Point[]; lengths: number[] }, u: number): Point {
  const { points, lengths } = flat;
  const total = lengths[lengths.length - 1] ?? 0;
  const target = Math.min(1, Math.max(0, u)) * total;
  let lo = 0;
  let hi = lengths.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((lengths[mid] as number) <= target) lo = mid;
    else hi = mid;
  }
  const a = points[lo] as Point;
  const b = points[hi] as Point;
  const span = (lengths[hi] as number) - (lengths[lo] as number);
  const f = span <= 0 ? 0 : (target - (lengths[lo] as number)) / span;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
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

/** The sprite frame at flap tick k (one tick = 1 / FLAP_FPS s): a glide inside glideU, else flap. */
export function frameAt(path: BatPath, tick: number): number {
  const u = Math.min(1, tick / FLAP_FPS / path.durationS);
  if (path.flap.glideU.some(([from, to]) => u >= from && u <= to)) return GLIDE_FRAME;
  return (path.flap.startFrameOffset + tick) % FLAP_FRAMES;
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
