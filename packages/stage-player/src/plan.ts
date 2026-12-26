// Flattens one pack asset (atomic, composite, chain or pool) into the ordered steps the stage
// plays. Pure: no DOM, no timers, no I/O.
import {
  type CameraMove,
  type Presentation,
  type RuntimeAsset,
  type RuntimeVoicePart,
  type StackLayer,
  selectFromPool,
  type Timeline,
} from "@dark-tower/pack-core";
import type { LineTiming, MouthPoint } from "./lipsync.ts";

/** `hold` is the pack's `wait`: the previous frame stays and the new step lays over it. */
export type StageTransition = "cut" | "fade" | "crossfade" | "hold";

export function toStageTransition(
  transition: "cut" | "fade" | "crossfade" | "wait",
): StageTransition {
  return transition === "wait" ? "hold" : transition;
}

export type StageMedia = {
  readonly id: string;
  readonly file?: string | undefined;
  /** Its images back to front, when the picture is a stack. Only a timeline moves them apart. */
  readonly stack?: readonly StackLayer[] | undefined;
  /** A picture's pan and zoom, when it has one. Only a backdrop plays it. */
  readonly camera?: CameraMove | undefined;
  /** A recording's mouth map, and who speaks when in it. */
  readonly map?: string | undefined;
  readonly parts?: readonly RuntimeVoicePart[] | undefined;
};

export type StageSpeaker = { readonly character: string; readonly mood?: string | undefined };

/** One thing the stage shows or plays. Fields left out leave that channel as it was. */
export type StageStep = {
  /** The asset that produced this step. */
  readonly ref: string;
  readonly transition: StageTransition;
  readonly durationMs?: number | undefined;
  readonly backdrop?: StageMedia | undefined;
  readonly ambient?: StageMedia | undefined;
  readonly music?: StageMedia | undefined;
  readonly speaker?: StageSpeaker | undefined;
  /** A portrait atomic shown on the stage without a character (no lip-sync). */
  readonly portrait?: StageMedia | undefined;
  readonly voice?: StageMedia | undefined;
  readonly sfx?: StageMedia | undefined;
  readonly towerCue?: { readonly id: string; readonly cue: string } | undefined;
  readonly caption?: string | undefined;
};

export type StageLibrary = {
  readonly assets: Readonly<Record<string, RuntimeAsset>>;
  readonly characters?:
    | Readonly<Record<string, { readonly presentation: Presentation }>>
    | undefined;
  /** Turns a pack-relative media file into a URL. Defaults to the file as given. */
  readonly resolveUrl?: ((file: string) => string) | undefined;
  /** The flight paths of the bats (`bats.json`), beside their sheets. Without it no bats fly. */
  readonly batsUrl?: string | undefined;
  /**
   * An older voice file's `line.json`, `undefined` when it has none; reject when it is broken. A
   * recording with a mouth map does not ask for it. With neither, a portrait's mouth runs the
   * talking cycle, and a mouth in a scene stays closed.
   */
  readonly loadLineTiming?: ((file: string) => Promise<LineTiming | undefined>) | undefined;
  /** A portrait's calibrated mouth point, used when the speaker has no anchor mask. */
  readonly mouthAnchor?: ((portraitId: string) => MouthPoint | undefined) | undefined;
};

export type PlanOptions = {
  /** Seed for pool draws. */
  readonly seed?: string | undefined;
  /** Which draw from each pool (Artdesign's "next variant"). */
  readonly variant?: number | undefined;
};

export type StageTimeline = {
  readonly id: string;
  readonly timeline: Timeline;
  /** Where to begin, for a page that joins a beat late. */
  readonly join?: { readonly ms: number; readonly round: number } | undefined;
  /** An ending led here, so the picture before it is under it. */
  readonly over?: boolean | undefined;
};

export type StagePlan = {
  readonly steps: StageStep[];
  /** The asset is a timeline: it plays by the clock, and has no steps. */
  readonly timeline?: StageTimeline | undefined;
  readonly issues: string[];
};

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const DEFAULT_SEED = "stage-player";

function lookup(lib: StageLibrary, ref: string): RuntimeAsset | undefined {
  return Object.hasOwn(lib.assets, ref) ? lib.assets[ref] : undefined;
}

function media(id: string, file: string | undefined): StageMedia {
  return file === undefined ? { id } : { id, file };
}

/** A recording with what a mouth needs to follow it. */
export const voiceMedia = (id: string, asset: RuntimeAsset & { type: "atomic" }): StageMedia => ({
  ...media(id, asset.file),
  ...(asset.mouth_map === undefined ? {} : { map: asset.mouth_map }),
  ...(asset.parts === undefined ? {} : { parts: asset.parts }),
});

/** Sets the step's field for one atomic. Mouth sets only mean something through a character. */
function addAtomic(
  step: Mutable<StageStep>,
  id: string,
  asset: RuntimeAsset & { type: "atomic" },
): void {
  switch (asset.kind) {
    case "image": {
      const picture = media(id, asset.file);
      step.backdrop = asset.camera === undefined ? picture : { ...picture, camera: asset.camera };
      return;
    }
    case "portrait":
      step.portrait = media(id, asset.file);
      return;
    case "ambient":
      step.ambient = media(id, asset.file);
      return;
    case "music":
      step.music = media(id, asset.file);
      return;
    case "voice":
      step.voice = voiceMedia(id, asset);
      return;
    case "sfx":
      step.sfx = media(id, asset.file);
      return;
    case "caption":
      step.caption = asset.text;
      return;
    case "tower_cue":
      if (asset.cue !== undefined) step.towerCue = { id, cue: asset.cue };
      return;
    case "mouth_set":
    case "data":
      return;
  }
}

export type AssetFound = {
  readonly id: string;
  readonly asset: Exclude<RuntimeAsset, { type: "pool" }>;
};

/**
 * Follows pools until it reaches a non-pool asset. `undefined` for an empty pool, and for a missing
 * ref or a cycle, which are also reported. `path` holds the assets that led here.
 */
export function resolveAsset(
  lib: StageLibrary,
  ref: string,
  opts: PlanOptions,
  issues: string[],
  path: readonly string[] = [],
): AssetFound | undefined {
  const seen: string[] = [];
  let id = ref;
  for (;;) {
    if (path.includes(id) || seen.includes(id)) {
      issues.push(`stage-player: asset \`${id}\` refers to itself.`);
      return undefined;
    }
    const asset = lookup(lib, id);
    if (asset === undefined) {
      issues.push(`stage-player: asset \`${id}\` is not in the pack.`);
      return undefined;
    }
    if (asset.type !== "pool") return { id, asset };
    seen.push(id);
    const drawn = selectFromPool(asset, {
      seed: opts.seed ?? DEFAULT_SEED,
      poolId: id,
      drawCount: opts.variant ?? 0,
    });
    if (drawn === undefined) return undefined;
    id = drawn;
  }
}

class Planner {
  readonly issues: string[] = [];
  private readonly path: string[] = [];

  constructor(
    private readonly lib: StageLibrary,
    private readonly opts: PlanOptions,
  ) {}

  private resolve(ref: string): AssetFound | undefined {
    return resolveAsset(this.lib, ref, this.opts, this.issues, this.path);
  }

  /** The layer's single atomic, for a composite. */
  private layer(step: Mutable<StageStep>, ref: string): void {
    const found = this.resolve(ref);
    if (found === undefined) return;
    if (found.asset.type !== "atomic") {
      this.issues.push(
        `stage-player: composite layer \`${found.id}\` is a ${found.asset.type}, not an atomic.`,
      );
      return;
    }
    addAtomic(step, found.id, found.asset);
  }

  steps(ref: string): StageStep[] {
    const found = this.resolve(ref);
    if (found === undefined) return [];
    const { id, asset } = found;
    this.path.push(id);
    try {
      switch (asset.type) {
        case "atomic": {
          const step: Mutable<StageStep> = { ref: id, transition: "cut" };
          addAtomic(step, id, asset);
          return [step];
        }
        case "composite": {
          const step: Mutable<StageStep> = { ref: id, transition: "cut" };
          const { backdrop, speaker, voice, sfx, tower_cue } = asset.layers;
          if (backdrop !== undefined) this.layer(step, backdrop);
          if (speaker !== undefined) {
            step.speaker =
              speaker.mood === undefined
                ? { character: speaker.character }
                : { character: speaker.character, mood: speaker.mood };
          }
          if (voice !== undefined) this.layer(step, voice);
          if (sfx !== undefined) this.layer(step, sfx);
          if (tower_cue !== undefined) this.layer(step, tower_cue);
          return [step];
        }
        case "chain": {
          const out: StageStep[] = [];
          for (const chainStep of asset.steps) {
            const inner = this.steps(chainStep.ref);
            inner.forEach((step, i) => {
              if (i > 0) {
                out.push(step);
                return;
              }
              const first: Mutable<StageStep> = {
                ...step,
                transition: toStageTransition(chainStep.transition),
              };
              if (chainStep.durationMs !== undefined) first.durationMs = chainStep.durationMs;
              out.push(first);
            });
          }
          if (asset.ambient === undefined && asset.music === undefined) return out;
          // The beds start with the chain's first step (or alone, when every step drew nothing).
          const [head, ...rest] = out;
          const bedded: Mutable<StageStep> =
            head === undefined ? { ref: id, transition: "cut" } : { ...head };
          if (asset.ambient !== undefined) this.bed(bedded, asset.ambient, "ambient");
          if (asset.music !== undefined) this.bed(bedded, asset.music, "music");
          return [bedded, ...rest];
        }
        case "timeline":
          // A binding, or a pool it draws, plays one. The compiler refuses it here (TL-9).
          this.issues.push(`stage-player: \`${id}\` is a timeline inside another asset.`);
          return [];
      }
    } finally {
      this.path.pop();
    }
  }

  private bed(step: Mutable<StageStep>, ref: string, channel: "ambient" | "music"): void {
    const found = this.resolve(ref);
    if (found === undefined) return;
    if (found.asset.type !== "atomic" || found.asset.kind !== channel) {
      this.issues.push(
        `stage-player: chain ${channel} bed \`${found.id}\` is not a ${channel} atomic.`,
      );
      return;
    }
    step[channel] = media(found.id, found.asset.file);
  }
}

/**
 * The steps one asset plays, in order. A missing ref or a cycle is reported in `issues` (the
 * caller logs it) and plays nothing for that branch; an empty pool plays nothing.
 */
export function planAsset(lib: StageLibrary, ref: string, opts: PlanOptions = {}): StagePlan {
  const issues: string[] = [];
  const found = resolveAsset(lib, ref, opts, issues);
  if (found?.asset.type === "timeline") {
    return { steps: [], timeline: { id: found.id, timeline: found.asset }, issues };
  }
  const planner = new Planner(lib, opts);
  const steps = planner.steps(ref);
  return { steps, issues: planner.issues };
}
