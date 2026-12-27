// What a timeline shows and sounds at one moment (decision 0006). Pure: no DOM, no timers, no
// library. Playing, jumping and tests all go through `frameAt`, so a jump looks like playing to it.
import {
  type Anchor,
  type ClipOf,
  clipsOn,
  type FoeEffect,
  type FoeShadow,
  type FoeSlot,
  type FoeTint,
  foeShadowSchema,
  type Timeline,
  transitionMs,
} from "@dark-tower/pack-core";
import { BED_FADE_MS, DUCK_GAIN } from "./controller.ts";

/** Back-to-front compositing order for dynamic foe encounters (#1410). */
export const COMPOSITE_LAYERS = [
  "background",
  "env-effects",
  "foe-shadow",
  "foe",
  "foe-effects",
  "foreground",
  "ui",
] as const;
export type CompositeLayer = (typeof COMPOSITE_LAYERS)[number];

/** Runtime foe passed into `<StagePlayer />` or `<TimelinePlayer />` for dynamic compositing. */
export type StageFoe = {
  /** Logical encounter foe identifier (used for keying and diagnostics). */
  readonly id: string;
  /** Pack asset id (or pool id) resolving to a transparent oil-painted foe `image`. */
  readonly ref: string;
};

/** A resolved runtime foe ready for DOM or WebGL compositing. */
export type ResolvedFoe = {
  readonly id: string;
  readonly assetId: string;
  readonly url: string;
  readonly file: string;
  readonly effects: readonly FoeEffect[];
};

export type FoeCompositeState = {
  readonly layers: readonly CompositeLayer[];
  /** Clamped stack index the foe stands in front of (0..imageCount-1). */
  readonly slotOver: number;
  readonly anchor: Anchor;
  /** Foe rendered height as a share of the painting's height. */
  readonly scale: number;
  readonly shadow: FoeShadow;
  readonly tint?: FoeTint | undefined;
  readonly filterCss?: string | undefined;
  readonly effects: readonly FoeEffect[];
  readonly reducedMotion: boolean;
};

const DEFAULT_SHADOW: FoeShadow = foeShadowSchema.parse({});

/** CSS filter string for environment brightness/contrast grading on a composited foe. */
export function foeFilterCss(tint: FoeTint | undefined): string | undefined {
  if (tint === undefined) return undefined;
  const parts: string[] = [];
  if (tint.brightness !== 1) parts.push(`brightness(${tint.brightness})`);
  if (tint.contrast !== 1) parts.push(`contrast(${tint.contrast})`);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

/**
 * Pure compositing specification for one picture clip and an optional runtime foe.
 * Returns `undefined` when either the clip has no `foeSlot` or no usable foe is present
 * (ensuring shadow and foe-owned effects are omitted whenever the foe is absent).
 */
export function resolveFoeComposite(
  slot: FoeSlot | undefined,
  foe: ResolvedFoe | undefined,
  options: {
    readonly imageCount: number;
    readonly reducedMotion?: boolean | undefined;
    readonly effects?: boolean | undefined;
  },
): FoeCompositeState | undefined {
  if (slot === undefined || foe === undefined) return undefined;
  const maxIndex = Math.max(0, options.imageCount - 1);
  const slotOver = Math.min(slot.over ?? maxIndex, maxIndex);
  return {
    layers: COMPOSITE_LAYERS,
    slotOver,
    anchor: slot.anchor,
    scale: slot.scale,
    shadow: slot.shadow ?? DEFAULT_SHADOW,
    tint: slot.tint,
    filterCss: foeFilterCss(slot.tint),
    effects: options.effects === false ? [] : foe.effects,
    reducedMotion: options.reducedMotion === true,
  };
}

export type FrameOptions = {
  /** A flash and a wipe become a crossfade. */
  readonly reducedMotion?: boolean | undefined;
  /** Lines whose voice cannot play. They count as captions alone: no duck, no moving mouth. */
  readonly silent?: ReadonlySet<string> | undefined;
  /** The beat starts again at its end. Then nothing holds: what does not go round fades out. */
  readonly loop?: boolean | undefined;
  /** How many times it has played through already. */
  readonly round?: number | undefined;
  /** A picture of the beat before lies under this one, so there is something to go to black from. */
  readonly over?: boolean | undefined;
};

export type FramePicture = {
  readonly clip: ClipOf<"picture">;
  readonly opacity: number;
  /** How much of the picture shows, from its left edge. 1 is all of it. */
  readonly uncovered: number;
};

export type FrameSound = {
  readonly clip: ClipOf<"ambience" | "music" | "effects"> | ClipOf<"dialogue">;
  /** How far into the clip it is. */
  readonly offsetMs: number;
  /** 0 to 1: the clip's fades times the duck under a voice. */
  readonly gain: number;
  /** It repeats to fill its clip. */
  readonly loop: boolean;
  /** The beat is over and this carries on until the next one. */
  readonly carried: boolean;
};

export type FrameMouth = {
  readonly clip: ClipOf<"mouth">;
  readonly line: ClipOf<"dialogue">;
  /** The line is on and has a voice. */
  readonly speaking: boolean;
  /** How far into its line it is. */
  readonly lineMs: number;
};

export type Frame = {
  /** Back to front: the picture leaving, then the one on show. */
  readonly pictures: readonly FramePicture[];
  /** A colour over the pictures, for `through-black` and `flash`. */
  readonly veil?: { readonly color: "black" | "white"; readonly opacity: number } | undefined;
  readonly line?: ClipOf<"dialogue"> | undefined;
  readonly mouth?: FrameMouth | undefined;
  readonly sounds: readonly FrameSound[];
};

const within = (clip: { startMs: number; durationMs: number }, ms: number): boolean =>
  ms >= clip.startMs && ms < clip.startMs + clip.durationMs;

const share = (value: number): number => Math.min(1, Math.max(0, value));

/** The last clip that has started. */
const latest = <T extends { startMs: number }>(clips: readonly T[], ms: number): T | undefined =>
  clips.filter((clip) => clip.startMs <= ms).at(-1);

function picturesAt(
  timeline: Timeline,
  ms: number,
  { reducedMotion = false, round = 0, over = false }: FrameOptions,
): Pick<Frame, "pictures" | "veil"> {
  const clips = clipsOn(timeline, "picture");
  // The last picture stays on until the first one of the next round is there.
  const wrapped = round > 0 ? clips.at(-1) : undefined;
  const clip = latest(clips, ms) ?? wrapped;
  if (clip === undefined) return { pictures: [] };
  const whole = (one: ClipOf<"picture">): FramePicture => ({
    clip: one,
    opacity: 1,
    uncovered: 1,
  });
  const length = transitionMs(clip);
  const at = length === 0 || ms < clip.startMs ? 1 : (ms - clip.startMs) / length;
  if (clip.in === undefined || clip.in.kind === "cut" || at >= 1)
    return { pictures: [whole(clip)] };
  const first = clips[0] === clip;
  const before = first ? wrapped : clips[clips.indexOf(clip) - 1];
  // The only picture of a loop does not take over from itself.
  if (before === clip) return { pictures: [whole(clip)] };
  const old = before === undefined ? [] : [whole(before)];
  const kind =
    (reducedMotion && (clip.in.kind === "flash" || clip.in.kind === "wipe")) ||
    // A loop never goes through black to begin again.
    (first && round > 0 && clip.in.kind === "through-black")
      ? "crossfade"
      : clip.in.kind;
  switch (kind) {
    case "crossfade":
      return { pictures: [...old, { ...whole(clip), opacity: at }] };
    case "wipe":
      return { pictures: [...old, { ...whole(clip), uncovered: at }] };
    case "through-black":
    case "flash":
      return {
        pictures: at < 0.5 ? old : [whole(clip)],
        veil: {
          color: kind === "flash" ? "white" : "black",
          // With no picture before it there is nothing to take to black first.
          opacity: at >= 0.5 ? 2 - 2 * at : old.length === 0 && !(first && over) ? 1 : 2 * at,
        },
      };
  }
}

/** A line that a voice speaks. */
const voiced = (line: ClipOf<"dialogue">, options: FrameOptions): boolean =>
  line.voice !== undefined && options.silent?.has(line.id) !== true;

/** The beds' level under the voices: 1, down to `DUCK_GAIN` while one speaks. */
function duckAt(lines: readonly ClipOf<"dialogue">[], ms: number, options: FrameOptions): number {
  let depth = 0;
  for (const line of lines) {
    if (ms < line.startMs || !voiced(line, options)) continue;
    const end = line.startMs + line.durationMs;
    const down = share((Math.min(ms, end) - line.startMs) / BED_FADE_MS);
    depth = Math.max(depth, down - share((ms - end) / BED_FADE_MS));
  }
  return 1 - depth * (1 - DUCK_GAIN);
}

function soundsAt(timeline: Timeline, ms: number, options: FrameOptions): FrameSound[] {
  const lines = clipsOn(timeline, "dialogue");
  const out: FrameSound[] = lines
    .filter((line) => within(line, ms) && voiced(line, options))
    .map((clip) => ({ clip, offsetMs: ms - clip.startMs, gain: 1, loop: false, carried: false }));
  const { loop = false, round = 0 } = options;
  // A line that ended the last round may still hold the beds down.
  const duck = Math.min(
    duckAt(lines, ms, options),
    round > 0 ? duckAt(lines, ms + timeline.durationMs, options) : 1,
  );
  for (const track of ["ambience", "music", "effects"] as const) {
    const bed = track !== "effects";
    for (const clip of clipsOn(timeline, track)) {
      const end = clip.startMs + clip.durationMs;
      const reachesEnd = end >= timeline.durationMs;
      // A bed as long as its loop plays straight on. Another one that reaches the end cannot.
      const goesRound = bed && loop && clip.startMs === 0 && reachesEnd;
      const cut = bed && loop && !goesRound && reachesEnd;
      const fadeOut = clip.fadeOutMs ?? (cut ? Math.min(BED_FADE_MS, clip.durationMs) : 0);
      const carried = !loop && bed && fadeOut === 0 && end >= timeline.durationMs && ms >= end;
      if (!within(clip, ms) && !carried) continue;
      const offsetMs = ms - clip.startMs + (goesRound ? round * timeline.durationMs : 0);
      // With no fade-out it never went quiet, so it does not come in a second time.
      const fadeIn = goesRound && round > 0 && fadeOut === 0 ? 0 : (clip.fadeInMs ?? 0);
      const up = fadeIn === 0 ? 1 : share((ms - clip.startMs) / fadeIn);
      const down = fadeOut === 0 ? 1 : share((end - ms) / fadeOut);
      out.push({ clip, offsetMs, gain: up * down * (bed ? duck : 1), loop: bed, carried });
    }
  }
  return out;
}

/** The mouth clip whose line started last. Its portrait stays until another one's line starts. */
function mouthAt(timeline: Timeline, ms: number, options: FrameOptions): FrameMouth | undefined {
  const lines = new Map(clipsOn(timeline, "dialogue").map((line) => [line.id, line]));
  const mouths = clipsOn(timeline, "mouth")
    .flatMap((clip) => {
      const line = lines.get(clip.follows);
      return line === undefined ? [] : [{ clip, line, startMs: line.startMs }];
    })
    .sort((a, b) => a.startMs - b.startMs);
  const found = latest(mouths, ms);
  if (found === undefined) return undefined;
  const { clip, line } = found;
  return {
    clip,
    line,
    speaking: within(line, ms) && voiced(line, options) && line.still !== true,
    lineMs: Math.min(ms - line.startMs, line.durationMs),
  };
}

/**
 * Everything on show and sounding `ms` into a timeline. Past the end, the last picture and the
 * speaker stay, ambience and music that reached the end with no fade-out carry on, and the rest is
 * over.
 */
export function frameAt(timeline: Timeline, ms: number, options: FrameOptions = {}): Frame {
  const now = Math.max(0, ms);
  return {
    ...picturesAt(timeline, now, options),
    line:
      now >= timeline.durationMs
        ? undefined
        : clipsOn(timeline, "dialogue").find((line) => within(line, now)),
    mouth: mouthAt(timeline, now, options),
    sounds: soundsAt(timeline, now, options),
  };
}

/** The Tower clips play passes going from just after `fromMs` up to `toMs`. */
export const towerClipsBetween = (
  timeline: Timeline,
  fromMs: number,
  toMs: number,
): ClipOf<"tower">[] =>
  clipsOn(timeline, "tower").filter((clip) => clip.startMs > fromMs && clip.startMs <= toMs);
