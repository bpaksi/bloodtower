import { z } from "zod";
import { assetIdSchema } from "./ids.ts";
import { type Ground, groundTravelAt, type StackLayer } from "./stack.ts";

/*
 * Effects you see (decision 0007): light, mist, fire, sparks, water, a figure and bats, each on one
 * picture of a beat. The sound track is `effects`; this one is `visual`.
 */

export const VISUAL_KINDS = ["light", "mist", "fire", "sparks", "water", "figure", "bats"] as const;
export type VisualKind = (typeof VISUAL_KINDS)[number];

/** How often a figure crosses its window when the clip does not say (Bob, 2026-12-24). */
export const FIGURE_EVERY_MS = 80_000;

const share = z.number().min(0).max(1);
/** Room for a sum such as 0.7 + 0.3, which floats make a hair over 1. */
const HAIR = 1e-9;

/** A box inside the painting, from its top left corner, each number a share of its width or height. */
export const placeSchema = z
  .strictObject({
    x: share,
    y: share,
    width: share.positive(),
    height: share.positive(),
  })
  .refine((box) => box.x + box.width <= 1 + HAIR && box.y + box.height <= 1 + HAIR, {
    message: "a place stays inside the painting: x + width and y + height are at most 1.",
  });
export type Place = z.infer<typeof placeSchema>;

const everyMs = z.number().int().min(1_000).max(3_600_000);

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "a color is # and six hex digits.");

/** A point inside the painting, normalized 0..1 from the top left corner. */
export const anchorSchema = z.strictObject({
  x: share,
  y: share,
});
export type Anchor = z.infer<typeof anchorSchema>;

/** Ground contact shadow ellipse beneath a composited foe's feet. */
export const foeShadowSchema = z.strictObject({
  opacity: share.default(0.55),
  width: share.positive().default(0.32),
  height: share.positive().default(0.08),
  blur: share.default(0.35),
  offsetY: z.number().min(-0.2).max(0.2).default(0),
});
export type FoeShadow = z.infer<typeof foeShadowSchema>;

/** Environment lighting and color grading applied to a composited foe. */
export const foeTintSchema = z.strictObject({
  color: hexColor,
  strength: share.default(0.35),
  brightness: z.number().min(0.2).max(2).default(1),
  contrast: z.number().min(0.2).max(2).default(1),
});
export type FoeTint = z.infer<typeof foeTintSchema>;

/** Where and how an encounter environment beat composites an independent transparent foe. */
export const foeSlotSchema = z.strictObject({
  /** Bottom-center foot anchor of the foe in painting-normalized coordinates (0..1). */
  anchor: anchorSchema.default({ x: 0.5, y: 0.88 }),
  /** Foe rendered height as a share of the painting's height (0.05..3). */
  scale: z.number().min(0.05).max(3).default(0.75),
  /** Stack image index the foe stands in front of (0 at back). Left out: in front of the last image. */
  over: z.number().int().nonnegative().max(3).optional(),
  shadow: foeShadowSchema.optional(),
  tint: foeTintSchema.optional(),
});
export type FoeSlot = z.infer<typeof foeSlotSchema>;

/** Procedural foe-owned visual effects carried by a transparent foe image (no external asset refs). */
export const FOE_EFFECT_KINDS = ["glow", "aura", "smoke", "sparks"] as const;
export type FoeEffectKind = (typeof FOE_EFFECT_KINDS)[number];

export const foeEffectSchema = z.strictObject({
  kind: z.enum(FOE_EFFECT_KINDS),
  /** Box in foe-local normalized coordinates (0..1). Defaults to the full foe box. */
  place: placeSchema.optional(),
  color: hexColor.optional(),
  strength: z.number().min(0).max(2).default(1),
  speed: z.number().positive().max(4).default(1),
});
export type FoeEffect = z.infer<typeof foeEffectSchema>;

export const FOE_EFFECTS_MAX = 8;

/** The fields of an effect besides its track, id, row and times. */
export const visualFields = {
  kind: z.enum(VISUAL_KINDS),
  /** The stack image it is drawn in front of, 0 at the back. Left out: in front of everything. */
  over: z.number().int().nonnegative().max(3).optional(),
  /** An image with `mask_of`, white where the effect shows. */
  mask: assetIdSchema.optional(),
  place: placeSchema.optional(),
  /** Where a placed fire or sparks stand on a ground. Left out: the bottom of `place`. */
  foot: share.optional(),
  /** A fire cut from another painting, on black. Without it the painted fire moves. */
  art: assetIdSchema.optional(),
  /** The colour of mist. */
  color: hexColor.optional(),
  /** 0 is the untouched painting, 1 the approved look, 2 the most. */
  strength: z.number().min(0).max(2).default(1),
  /** 1 is the approved speed. */
  speed: z.number().positive().max(4).default(1),
  /** How often a figure or bats cross. */
  everyMs: everyMs.optional(),
  /** One pass of a figure, at this time in the beat. */
  atMs: z.number().int().nonnegative().max(3_600_000).optional(),
};

type Option = "mask" | "place" | "foot" | "art" | "color" | "everyMs" | "atMs";
const OPTIONS: readonly Option[] = ["mask", "place", "foot", "art", "color", "everyMs", "atMs"];

/** What each kind needs (every group has one of its fields), and what else it takes. */
export const VISUAL_RULES: Readonly<
  Record<VisualKind, { needs: readonly (readonly Option[])[]; takes: readonly Option[] }>
> = {
  light: { needs: [["mask", "place"]], takes: ["mask", "place"] },
  mist: { needs: [], takes: ["mask", "place", "color"] },
  fire: { needs: [["place"]], takes: ["place", "mask", "art", "foot"] },
  sparks: { needs: [["place"]], takes: ["place", "foot"] },
  water: { needs: [["mask"]], takes: ["mask", "place"] },
  figure: { needs: [["mask"], ["place"]], takes: ["mask", "place", "everyMs", "atMs"] },
  bats: { needs: [], takes: ["everyMs"] },
};

export interface VisualLike {
  readonly kind: VisualKind;
  readonly over?: number | undefined;
  readonly mask?: string | undefined;
  readonly place?: Place | undefined;
  readonly foot?: number | undefined;
  readonly art?: string | undefined;
}

/** EF-5: what an effect lacks for its kind, or has that its kind cannot use. */
export function visualShapeProblems(clip: VisualLike): string[] {
  const { needs, takes } = VISUAL_RULES[clip.kind];
  const has = (name: Option) => (clip as Partial<Record<Option, unknown>>)[name] !== undefined;
  return [
    ...needs
      .filter((group) => !group.some(has))
      .map((group) => `is ${clip.kind}, which needs a ${group.join(" or a ")}.`),
    ...OPTIONS.filter((name) => has(name) && !takes.includes(name)).map(
      (name) => `is ${clip.kind}, which takes no \`${name}\`.`,
    ),
    ...(clip.kind === "fire" && clip.foot !== undefined && clip.art === undefined
      ? ["has a `foot`, and only a fire with `art` stands: the painted fire moves with its image."]
      : []),
  ];
}

/** An effect that stands on a ground instead of lying on the painting. */
export const visualStands = (clip: VisualLike): boolean =>
  clip.kind === "sparks" || (clip.kind === "fire" && clip.art !== undefined);

/** The index of the stack image an effect is drawn in front of. */
export const visualLayer = (clip: VisualLike, images: number): number => clip.over ?? images - 1;

/**
 * How an effect moves with its picture's stack: one `travel` for the whole effect, or row by row
 * exactly as the ground's own pixels do.
 */
export function visualTravel(
  clip: VisualLike,
  stack: readonly StackLayer[],
): { travel: number } | { ground: Ground } {
  const layer = stack[visualLayer(clip, stack.length)];
  if (layer === undefined) return { travel: 0 };
  const { ground } = layer;
  if (ground === undefined) return { travel: layer.travel };
  if (clip.kind === "bats") return { travel: ground.far };
  if (!visualStands(clip)) return { ground };
  const bottom = clip.place === undefined ? 1 : clip.place.y + clip.place.height;
  return { travel: groundTravelAt(ground, clip.foot ?? bottom) };
}
