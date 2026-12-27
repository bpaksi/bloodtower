// How ink bats fly: the shape of `bats.json`, and where a bat is along its path. Pure (#1322).
//
// Paths are in the painting's own coordinates (x = px / 1920, y = px / 1080, y down), and were drawn
// clear of the text and the buttons.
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

/** The sprite frame at flap tick k (one tick = 1 / FLAP_FPS s): a glide inside glideU, else flap. */
export function batFrame(path: BatPath, tick: number): number {
  const u = Math.min(1, tick / FLAP_FPS / path.durationS);
  if (path.flap.glideU.some(([from, to]) => u >= from && u <= to)) return GLIDE_FRAME;
  return (path.flap.startFrameOffset + tick) % FLAP_FRAMES;
}

/** How often a bat crosses when its clip does not say: a flight and the gap the title page leaves. */
export const BATS_EVERY_MS = 90_000;

/** One bat at one moment, in the painting's own shares. */
export type Bat = {
  readonly sprite: string;
  readonly frame: number;
  readonly x: number;
  readonly y: number;
  /** The width of one frame, as a share of the painting's width. */
  readonly width: number;
  readonly degrees: number;
  readonly opacity: number;
};

/** The size of the page a picture fills, for a host whose own things lie over the painting. */
export type PageSize = { readonly width: number; readonly height: number };

/** At this shape or narrower a page is a tablet held upright. */
const UPRIGHT_ASPECT = 3 / 4;

/** Whether enough of a path is on the page, by the data's own rules. */
export function pathFits(config: BatsConfig, path: BatPath, { width, height }: PageSize): boolean {
  if (height <= 0 || width < config.schedule.disableBelowViewportWidthPx) return false;
  const aspect = width / height;
  return aspect >= path.minViewportAspect || (path.allowPortraitIpad && aspect <= UPRIGHT_ASPECT);
}

/**
 * The bat in the air `sinceMs` after its effect began, or `undefined` for an empty sky. One flies at
 * a time. `behind` says whether an image stands in front of it: without one, a path that goes behind
 * the tower is not flown. `pick` gives a steady number from 0 to 1 for each draw. With `page`, the
 * sky stays empty for a path that does not fit it: the draw is the same, so a page that changes size
 * never moves a bat to another path.
 */
export function batAt(
  config: BatsConfig,
  sinceMs: number,
  options: {
    everyMs?: number | undefined;
    behind: boolean;
    pick: (index: number) => number;
    page?: PageSize | undefined;
  },
): Bat | undefined {
  const paths = config.paths.filter((path) => options.behind || path.behindTowerU.length === 0);
  if (paths.length === 0) return undefined;
  const longest = Math.max(...paths.map((path) => path.durationS)) * 1000;
  // The next one starts only once this one is gone.
  const every = Math.max(options.everyMs ?? BATS_EVERY_MS, longest);
  const since = sinceMs - Math.min(config.schedule.firstDelayS * 1000, every / 2);
  if (since < 0) return undefined;
  const flight = Math.floor(since / every);
  const drawn = (index: number): number =>
    Math.min(paths.length - 1, Math.floor(options.pick(index) * paths.length));
  let index = drawn(flight);
  // Never the same path twice in a row, when there is another.
  if (flight > 0 && index === drawn(flight - 1)) index = (index + 1) % paths.length;
  const path = paths[index];
  const seconds = (since % every) / 1000;
  if (path === undefined || seconds >= path.durationS) return undefined;
  if (options.page !== undefined && !pathFits(config, path, options.page)) return undefined;
  const u = seconds / path.durationS;
  const at = pointAt(flattenPath(path), u);
  const bob = path.bobHeroPx.amplitude * Math.sin((seconds / path.bobHeroPx.periodS) * 2 * Math.PI);
  return {
    sprite: path.sprite,
    frame: batFrame(path, Math.floor(seconds * FLAP_FPS)),
    x: at.x / HERO_WIDTH,
    y: (at.y + bob) / HERO_HEIGHT,
    width: (interpolate(path.scaleByU, u) * DISPLAY_WIDTH_AT_SCALE_1) / HERO_WIDTH,
    degrees: interpolate(path.rotateDegByU, u),
    opacity: interpolate(path.opacityByU, u),
  };
}
