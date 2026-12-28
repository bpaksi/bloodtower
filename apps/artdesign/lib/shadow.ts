// The two shadows a painting can carry (#1137, DEC-997): Hungry and Furious, each drawn over the
// same Watching painting. A shadow is a shape, how soft its edge is and how dark it is. Pure.
import { isObject } from "./objects.ts";

export const MOODS = ["hungry", "furious"] as const;
export type Mood = (typeof MOODS)[number];
export const MOOD_NAMES: Record<Mood, string> = { hungry: "Hungry", furious: "Furious" };
export const isMood = (value: unknown): value is Mood =>
  (MOODS as readonly unknown[]).includes(value);

/** 0..1 across and down the painting, from its top-left corner. */
export type Point = { x: number; y: number };

export type Shadow = {
  /** The revision of the painting this shape was drawn on. */
  painting: string;
  points: Point[];
  softness: number;
  opacity: number;
};

export const MIN_POINTS = 3;
export const MAX_POINTS = 32;
/** The blur of the softest edge, as a part of the painting's width. */
export const MAX_BLUR = 0.04;

/** What a shadow is made of, in the preview and in the export. */
export const SHADOW_RGB = [8, 6, 5] as const;
export const SHADOW_COLOUR = "#080605";

export const SHADOWS_FIELD = "shadows";
export const shadowKey = (asset: string, mood: Mood): string => `${asset}/${mood}`;

const unit = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/** What is wrong with a stored or sent shadow. */
export function shadowIssues(value: unknown): string[] {
  if (!isObject(value)) return ["a shadow must be an object."];
  const issues: string[] = [];
  for (const key of Object.keys(value)) {
    if (!["painting", "points", "softness", "opacity"].includes(key)) {
      issues.push(`unknown field "${key}".`);
    }
  }
  if (typeof value.painting !== "string" || !/^[0-9a-f]{64}$/.test(value.painting)) {
    issues.push("`painting` must be the painting's revision.");
  }
  const { points } = value;
  if (!Array.isArray(points) || points.length < MIN_POINTS || points.length > MAX_POINTS) {
    issues.push(`\`points\` must list ${MIN_POINTS} to ${MAX_POINTS} points.`);
  } else if (!points.every((point) => isObject(point) && unit(point.x) && unit(point.y))) {
    issues.push("every point needs `x` and `y` from 0 to 1.");
  }
  if (!unit(value.softness)) issues.push("`softness` must be from 0 to 1.");
  if (!unit(value.opacity)) issues.push("`opacity` must be from 0 to 1.");
  return issues;
}

const START: Record<Mood, Omit<Shadow, "painting">> = {
  hungry: {
    points: [
      { x: 0, y: 0.45 },
      { x: 0.35, y: 0.55 },
      { x: 0.25, y: 1 },
      { x: 0, y: 1 },
    ],
    softness: 0.25,
    opacity: 0.55,
  },
  furious: {
    points: [
      { x: 0, y: 0.35 },
      { x: 0.6, y: 0.5 },
      { x: 0.5, y: 1 },
      { x: 0, y: 1 },
    ],
    softness: 0.25,
    opacity: 0.7,
  },
};

/** The shape a shadow has before the author has saved one. */
export const startShadow = (mood: Mood, painting: string): Shadow => ({
  painting,
  ...structuredClone(START[mood]),
});

/** Drawn on another painting: the author looks before it is used again. */
export const isStale = (shadow: Shadow, painting: string): boolean => shadow.painting !== painting;

export const sameShadow = (a: Shadow, b: Shadow): boolean =>
  a.painting === b.painting &&
  a.softness === b.softness &&
  a.opacity === b.opacity &&
  a.points.length === b.points.length &&
  a.points.every((point, at) => point.x === b.points[at]?.x && point.y === b.points[at]?.y);

const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;

export const movePoint = (shadow: Shadow, at: number, to: Point): Shadow => ({
  ...shadow,
  points: shadow.points.map((point, index) =>
    index === at ? { x: clamp(to.x), y: clamp(to.y) } : point,
  ),
});

/** A new point halfway to the next one. */
export function addPoint(shadow: Shadow, after: number): Shadow {
  const a = shadow.points[after];
  const b = shadow.points[(after + 1) % shadow.points.length];
  if (!a || !b || shadow.points.length >= MAX_POINTS) return shadow;
  const middle = { x: clamp((a.x + b.x) / 2), y: clamp((a.y + b.y) / 2) };
  return { ...shadow, points: shadow.points.toSpliced(after + 1, 0, middle) };
}

export const removePoint = (shadow: Shadow, at: number): Shadow =>
  shadow.points.length <= MIN_POINTS
    ? shadow
    : { ...shadow, points: shadow.points.toSpliced(at, 1) };

/** The blur's standard deviation in pixels of a painting this wide. */
export const blurOf = (softness: number, width: number): number => softness * MAX_BLUR * width;

/**
 * The polygon in pixels. A point on the frame's edge is drawn well outside it, so a soft shadow that
 * reaches the edge does not fade there.
 */
export function drawnPoints(shadow: Shadow, width: number, height: number): Point[] {
  const out = 3 * blurOf(shadow.softness, width);
  const place = (value: number, size: number) =>
    value <= 0 ? -out : value >= 1 ? size + out : value * size;
  return shadow.points.map((point) => ({ x: place(point.x, width), y: place(point.y, height) }));
}

/**
 * The shadow's outline as the preview draws it, solid white, for the export to read how much of each
 * pixel it covers. Opacity is left to `compositeShadow`. The canvas reaches `margin` pixels past the
 * frame on every side, to be cut off afterwards: a renderer that clips the outline to its canvas
 * before blurring would otherwise fade a shadow that runs off the frame.
 */
export function maskSvg(
  shadow: Shadow,
  width: number,
  height: number,
): { svg: string; margin: number } {
  const blur = blurOf(shadow.softness, width);
  // The outline runs 3 blurs outside the frame, and its own edge there blurs 3 more.
  const margin = Math.ceil(6 * blur);
  const [across, down] = [width + 2 * margin, height + 2 * margin];
  const points = drawnPoints(shadow, width, height)
    .map((point) => `${point.x + margin},${point.y + margin}`)
    .join(" ");
  // A blur of nothing is left out: some renderers draw nothing at all for it.
  const [filter, use] = blur
    ? [
        `<filter id="edge" filterUnits="userSpaceOnUse" x="0" y="0" width="${across}" height="${down}"><feGaussianBlur stdDeviation="${blur}"/></filter>`,
        ' filter="url(#edge)"',
      ]
    : ["", ""];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${across}" height="${down}">${filter}<polygon points="${points}" fill="#fff"${use}/></svg>`;
  return { svg, margin };
}

/**
 * The shadow laid over a painting, both as raw pixels: `painting` is RGBA and `mask` is one byte of
 * cover per pixel. Always starts from the painting it is given and returns a copy. A pixel the mask
 * does not cover is byte for byte the painting's, and alpha is never changed.
 */
export function compositeShadow(
  painting: Uint8Array,
  mask: Uint8Array,
  opacity: number,
): Uint8Array {
  if (painting.length !== mask.length * 4) {
    throw new Error("The shadow's mask is not the size of the painting.");
  }
  // A copy: `slice` on a Node buffer would be the painting itself.
  const out = new Uint8Array(painting);
  for (const [at, cover] of mask.entries()) {
    const share = (cover / 255) * opacity;
    if (share === 0) continue;
    for (const [channel, dark] of SHADOW_RGB.entries()) {
      const from = painting[at * 4 + channel] as number;
      out[at * 4 + channel] = Math.round(from + (dark - from) * share);
    }
  }
  return out;
}

/** The views of an export, from the calmest to the most dangerous (DEC-971). */
export const VIEWS = ["watching", ...MOODS] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = { watching: "Watching", ...MOOD_NAMES };
export const isView = (value: unknown): value is View =>
  (VIEWS as readonly unknown[]).includes(value);

/** A TV backdrop fills a 16:9 frame. Within one part in a hundred, as a painting's pixels round. */
export const isBackdropShape = (width: number, height: number): boolean =>
  Math.abs((width * 9) / (height * 16) - 1) < 0.01;

/** One mood being edited. `gesture` names the drag or slider move that is still going on. */
export type Editing = { now: Shadow; past: Shadow[]; gesture: string | null };

const UNDO_MAX = 100;

export const editingOf = (now: Shadow): Editing => ({ now, past: [], gesture: null });

/** One drag or slider move is one step to undo, however many changes it sends. */
export function change(editing: Editing, next: Shadow, gesture: string | null = null): Editing {
  if (sameShadow(editing.now, next)) return editing;
  const goingOn = gesture !== null && gesture === editing.gesture;
  return {
    now: next,
    past: goingOn ? editing.past : [...editing.past, editing.now].slice(-UNDO_MAX),
    gesture,
  };
}

export function undo(editing: Editing): Editing {
  const last = editing.past.at(-1);
  return last ? { now: last, past: editing.past.slice(0, -1), gesture: null } : editing;
}
