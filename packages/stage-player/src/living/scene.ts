// What a living picture shows at one moment (decision 0007). Pure: no DOM, no graphics card. The
// canvas draws this list as it stands, so the same moment is always the same picture.
import {
  type CameraMove,
  type ClipOf,
  clipWindow,
  FIGURE_EVERY_MS,
  type Place,
  type StackLayer,
  type Talk,
  type Timeline,
  travelLimit,
  visualLayer,
  visualTravel,
} from "@dark-tower/pack-core";
import { FLAT_TRAVEL, type Pose, posesAt, STILL } from "../motion.ts";
import { type Bat, type BatsConfig, batAt, type PageSize } from "./bats.ts";
import { candleLevel, type Figure, figureAt, figurePass, fireLevel, pick } from "./curves.ts";
import type { Placement, Point } from "./ground.ts";

/** An effect with the pictures it needs. */
export type LivingVisual = {
  readonly clip: ClipOf<"visual">;
  readonly mask?: string | undefined;
  readonly art?: string | undefined;
};

export type LivingPicture = {
  /** The whole painting. */
  readonly url: string;
  readonly layers?: readonly (StackLayer & { readonly url: string })[] | undefined;
  readonly camera?: CameraMove | undefined;
  readonly visuals: readonly LivingVisual[];
};

/** Effects drawn at reduced motion stand at this moment of their own time. */
export const STILL_SECONDS = 20;
/** An effect with times of its own comes and goes over this long. */
export const EFFECT_FADE_MS = 400;
/** How dark the picture is under a placed fire, so that its light shows. */
const FIRELIT = 0.78;

/** A character's mouth on the picture (#1279). */
export type SceneMouth = {
  readonly id: string;
  /** The mouths side by side. */
  readonly strip: string;
  readonly frames: number;
  readonly talk: Talk;
  /** Which of them shows. Left out while it is closed: the painting has a closed mouth. */
  readonly frame?: number | undefined;
};

type Shared = { readonly id: string; readonly strength: number };
type Masked = { readonly mask?: string | undefined };

/** What changes the paint of the image it is on. */
export type PaintEffect =
  | (Shared & {
      readonly kind: "mouth";
      readonly strip: string;
      readonly frames: number;
      readonly frame: number;
      readonly talk: Talk;
    })
  | (Shared & Masked & { readonly kind: "light"; readonly place?: Place; readonly level: number })
  | (Shared & { readonly kind: "water"; readonly mask: string; readonly seconds: number })
  | (Shared &
      Masked & {
        readonly kind: "fire";
        readonly place: Place;
        readonly seconds: number;
        readonly level: number;
      })
  | (Shared & {
      readonly kind: "figure";
      readonly mask: string;
      readonly place: Place;
      readonly figure: Figure;
      /** How bright the room behind the glass is, about 1. */
      readonly room: number;
    });

/** What is drawn after an image. */
export type OverEffect =
  | (Shared &
      Masked & {
        readonly kind: "mist";
        readonly placement: Placement;
        readonly place: Place;
        readonly color: readonly [number, number, number];
        readonly seconds: number;
        /** 0 far away, 1 near: near mist is larger, faster and thinner. */
        readonly depth: number;
        readonly seed: number;
      })
  | (Shared & {
      readonly kind: "smoke";
      readonly placement: Placement;
      readonly from: Point;
      readonly size: number;
      readonly seconds: number;
      readonly level: number;
      /** A placed fire also stands on a dark patch of ash. */
      readonly ash?: { readonly place: Place; readonly foot: number } | undefined;
    })
  | (Shared &
      Masked & {
        readonly kind: "flames";
        readonly placement: Placement;
        readonly art: string;
        readonly place: Place;
        readonly foot: number;
        readonly seconds: number;
        readonly level: number;
      })
  | (Shared & {
      readonly kind: "sparks";
      readonly placement: Placement;
      readonly place: Place;
      readonly seconds: number;
    })
  | (Shared & { readonly kind: "bat"; readonly placement: Placement; readonly bat: Bat });

/** A fire's light, which reaches every image and the mist. */
export type Glow = {
  readonly at: Point;
  readonly pose: Pose;
  readonly level: number;
  readonly strength: number;
  /** Placed fires light a dark scene. A painted one's light is in the paint, and only wavers. */
  readonly placed: boolean;
  /** 1 for the demo's fire of its kind. A smaller fire lights less far. */
  readonly size: number;
};

export type SceneImage = {
  readonly url: string;
  /** How firelight falls on it. */
  readonly role: "back" | "ground" | "standing";
  readonly placement: Placement;
  /** The ground at its foot, for a standing image. */
  readonly foot?: number | undefined;
  readonly paint: readonly PaintEffect[];
  readonly over: readonly OverEffect[];
};

export type Scene = {
  readonly images: readonly SceneImage[];
  readonly glows: readonly Glow[];
  /** How bright the paintings are, without any fire's light. */
  readonly ambient: number;
  /** The time of what no effect owns, such as how firelight wavers. */
  readonly seconds: number;
  /** The effects change with the time, so the next frame is another one. */
  readonly moving: boolean;
};

export type SceneInput = {
  readonly timeline: Timeline;
  readonly clip: ClipOf<"picture">;
  readonly picture: LivingPicture;
  /** The beat's own time. It goes on past the end while the beat holds. */
  readonly ms: number;
  /** Time since the beat first started, which goes on through a loop. */
  readonly effectMs: number;
  /** Where the camera is, when it stopped before the end. Left out: at `ms`. */
  readonly cameraMs?: number | undefined;
  /** Off: the images stand still, as for a host that plays no movement. */
  readonly cameraMoves?: boolean | undefined;
  readonly reducedMotion?: boolean | undefined;
  /** Off when frames are too slow: the images alone. */
  readonly effects?: boolean | undefined;
  readonly bats?: BatsConfig | undefined;
  /** The page, when bats fly only where they fit it. */
  readonly page?: PageSize | undefined;
  readonly mouths?: readonly SceneMouth[] | undefined;
};

const WHOLE: Place = { x: 0, y: 0, width: 1, height: 1 };
const MIST: readonly [number, number, number] = [0.42, 0.384, 0.33];

const colorOf = (hex: string | undefined): readonly [number, number, number] => {
  if (hex === undefined) return MIST;
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
};

const overlaps = (a: Place, b: Place): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** How strong an effect is now: 0 outside its times, and rising and falling at its own ends. */
function presence(input: SceneInput, clip: ClipOf<"visual">): number {
  const { timeline, clip: picture, ms, reducedMotion = false } = input;
  const window = clipWindow(timeline, clip);
  if (window === undefined) return 0;
  const pictureEnd = picture.startMs + picture.durationMs;
  // One that lasts as long as its picture stays with it: through a transition, and while it holds.
  const stays = window.endMs >= pictureEnd;
  const begins = window.startMs <= picture.startMs;
  // Laid out before it shows, a picture is as it will start.
  const now = Math.max(ms, picture.startMs);
  if (now < window.startMs || (!stays && now >= window.endMs)) return 0;
  if (reducedMotion) return 1;
  const up = begins ? 1 : (now - window.startMs) / EFFECT_FADE_MS;
  const down = stays ? 1 : (window.endMs - now) / EFFECT_FADE_MS;
  return Math.min(1, up, down);
}

/** Where every image is, and one more pose for each extra travel asked for. */
function posesOf(input: SceneInput, travels: readonly number[]): Pose[] {
  const { timeline, clip, picture, reducedMotion, cameraMoves = true } = input;
  const layers = picture.layers ?? [{ travel: FLAT_TRAVEL }];
  const all = [...layers, ...travels.map((travel) => ({ travel }))];
  if (!cameraMoves) return all.map(() => STILL);
  const ms = Math.min(input.cameraMs ?? input.ms, timeline.durationMs);
  // Reduced motion holds a flat picture's first frame, and a stack stands still.
  const still = reducedMotion === true && picture.layers === undefined;
  return posesAt(
    {
      timeline,
      clip,
      layers: all,
      camera: picture.camera,
      reducedMotion: still ? false : reducedMotion,
    },
    still ? clip.startMs : ms,
  );
}

export function sceneAt(input: SceneInput): Scene {
  const { picture, clip, reducedMotion = false, effects = true, bats } = input;
  const layers = picture.layers ?? [];
  const stack: readonly StackLayer[] =
    layers.length > 0 ? layers : [{ name: "", file: "", travel: FLAT_TRAVEL }];
  const count = stack.length;

  // Every travel that is not an image's own: the ground's far row, and each effect's.
  const travels: number[] = [];
  const poseIndex = (travel: number): number => count + travels.push(travel) - 1;
  const groundAt = stack.findIndex((layer) => layer.ground !== undefined);
  const ground = stack[groundAt]?.ground;
  const limit = travelLimit({});
  const far = ground === undefined ? -1 : poseIndex(Math.min(ground.far, limit));
  const near = ground === undefined ? -1 : poseIndex(Math.min(ground.near, limit));

  const live = !effects
    ? []
    : picture.visuals.flatMap((visual, order) => {
        const strength = visual.clip.strength * presence(input, visual.clip);
        if (strength <= 0) return [];
        const layer = Math.min(visualLayer(visual.clip, count), count - 1);
        const travel = visualTravel(visual.clip, stack);
        // One in front of an image that moves as one piece shares its place, its sway included.
        const own = stack[layer]?.ground === undefined;
        const pose = own ? layer : "travel" in travel ? poseIndex(travel.travel) : -1;
        return [{ ...visual, strength, layer, pose, order }];
      });

  const poses = posesOf(input, travels);
  const poseAt = (index: number): Pose => poses[index] ?? STILL;
  const groundPlace: Placement | undefined =
    ground === undefined
      ? undefined
      : { kind: "ground", top: ground.top, far: poseAt(far), near: poseAt(near) };
  const placementOf = (pose: number): Placement =>
    pose === -1 && groundPlace !== undefined ? groundPlace : { kind: "flat", pose: poseAt(pose) };

  const since = Math.max(0, input.effectMs - clip.startMs);
  const secondsOf = (speed: number): number =>
    reducedMotion ? STILL_SECONDS : (since / 1000 + STILL_SECONDS) * speed;

  // The figure first, since the light of its room dims while it stands there.
  const figures = live.flatMap((visual) => {
    const { kind, place, atMs, everyMs = FIGURE_EVERY_MS, speed } = visual.clip;
    if (kind !== "figure" || place === undefined || reducedMotion) return [];
    const into =
      atMs === undefined ? figurePass(since * speed, everyMs) : (input.ms - atMs) * speed;
    const figure = into === undefined ? undefined : figureAt(into);
    return figure === undefined ? [] : [{ id: visual.clip.id, visual, place, figure }];
  });
  const shade = (visual: (typeof live)[number]): number => {
    let level = 1;
    for (const one of figures) {
      const { place } = visual.clip;
      const same =
        (visual.mask !== undefined && visual.mask === one.visual.mask) ||
        (place !== undefined && overlaps(place, one.place));
      if (!same) continue;
      const share = Math.min(1, one.visual.strength);
      level *= 1 - 0.3 * share * Math.exp(-one.figure.x * one.figure.x * 1.6);
    }
    return level;
  };

  // A mouth is laid on the paint before any light or water, and shows when effects are off too.
  const paint: PaintEffect[][] = stack.map((_, index) =>
    (input.mouths ?? []).flatMap(({ id, strip, frames, frame, talk }): PaintEffect[] =>
      frame === undefined || index !== (layers.length === 0 ? 0 : talk.image)
        ? []
        : [{ kind: "mouth", id: `mouth ${id}`, strength: 1, strip, frames, frame, talk }],
    ),
  );
  const over: OverEffect[][] = stack.map(() => []);
  const glows: Glow[] = [];
  let ambient = 1;
  let mists = 0;
  for (const visual of [...live].sort(
    (a, b) => (a.clip.row ?? 0) - (b.clip.row ?? 0) || a.order - b.order,
  )) {
    const { strength, mask, art, layer, clip: effect } = visual;
    const { id, place, speed } = effect;
    const shared = { id, strength };
    const seconds = secondsOf(speed);
    const placement = placementOf(visual.pose);
    const paints = paint[layer] ?? [];
    const overs = over[layer] ?? [];
    switch (effect.kind) {
      case "light":
        paints.push({
          ...shared,
          kind: "light",
          mask,
          ...(place === undefined ? {} : { place }),
          level: candleLevel(seconds, visual.order + 1) * shade(visual),
        });
        break;
      case "water":
        if (mask !== undefined) paints.push({ ...shared, kind: "water", mask, seconds });
        break;
      case "figure": {
        const found = figures.find((one) => one.id === id);
        if (found !== undefined && mask !== undefined) {
          paints.push({
            ...shared,
            kind: "figure",
            mask,
            place: found.place,
            figure: found.figure,
            room: shade(visual),
          });
        }
        break;
      }
      case "mist": {
        const travel = placement.kind === "flat" ? (stack[layer]?.travel ?? 0) : 0.12;
        overs.push({
          ...shared,
          kind: "mist",
          mask,
          placement,
          place: place ?? WHOLE,
          color: colorOf(effect.color),
          seconds,
          depth: layers.length === 0 ? 0.15 : Math.min(1, Math.max(0, (travel - 0.04) / 0.2)),
          seed: 3 + 14 * mists,
        });
        mists += 1;
        break;
      }
      case "fire": {
        if (place === undefined) break;
        const level = fireLevel(seconds);
        const x = place.x + place.width / 2;
        if (art === undefined) {
          paints.push({ ...shared, kind: "fire", mask, place, seconds, level });
          const from = { x, y: place.y + place.height * 0.35 };
          const at = { x, y: place.y + place.height * 0.58 };
          const pose = placement.kind === "flat" ? placement.pose : poseAt(far);
          glows.push({ at, pose, level, strength, placed: false, size: place.height / 0.254 });
          overs.push({
            ...shared,
            kind: "smoke",
            strength: strength * 0.35,
            placement,
            from,
            size: place.height / 0.556,
            seconds,
            level,
          });
          break;
        }
        const foot = effect.foot ?? place.y + place.height;
        const at = { x, y: foot };
        const size = place.height / 0.556;
        const pose = placement.kind === "flat" ? placement.pose : STILL;
        glows.push({ at, pose, level, strength, placed: true, size });
        ambient = Math.min(ambient, 1 - (1 - FIRELIT) * Math.min(1, strength));
        overs.push(
          {
            ...shared,
            kind: "smoke",
            placement,
            from: at,
            size,
            seconds,
            level,
            ash: { place, foot },
          },
          { ...shared, kind: "flames", mask, placement, art, place, foot, seconds, level },
        );
        break;
      }
      case "sparks":
        if (place !== undefined)
          overs.push({ ...shared, kind: "sparks", placement, place, seconds });
        break;
      case "bats": {
        if (bats === undefined || reducedMotion) break;
        const bat = batAt(bats, since * speed, {
          everyMs: effect.everyMs,
          behind: layer < count - 1,
          pick: (index) => pick(index, visual.order),
          page: input.page,
        });
        if (bat !== undefined) overs.push({ ...shared, kind: "bat", placement, bat });
        break;
      }
    }
  }

  return {
    images: stack.map((layer, index) => ({
      url: layers[index]?.url ?? picture.url,
      role: index === groundAt ? "ground" : layer.foot === undefined ? "back" : "standing",
      placement:
        index === groundAt && groundPlace !== undefined
          ? groundPlace
          : { kind: "flat", pose: poseAt(index) },
      foot: layer.foot,
      paint: paint[index] ?? [],
      over: over[index] ?? [],
    })),
    glows,
    ambient,
    seconds: live.length === 0 ? 0 : secondsOf(1),
    // An effect between two passes, such as a figure, still has to come.
    moving: !reducedMotion && live.length > 0,
  };
}
