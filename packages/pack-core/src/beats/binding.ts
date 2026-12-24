import { z } from "zod";
import { poolModeSchema } from "../assets.ts";
import {
  assetIdSchema,
  buildingTypeIdSchema,
  idSchema,
  kingdomIdSchema,
  questTypeIdSchema,
  spaceIdSchema,
  terrainSchema,
} from "../ids.ts";
import type { BeatBinding } from "../resolver/specificity.ts";
import { type BeatScopeDimension, getBeat } from "./registry.ts";

/*
 * A Beat Registry binding in a pack: which assets play when the engine fires a beat, and how
 * specific the moment has to be. The parsed shape is the resolver's `BeatBinding`, so a runtime
 * pack's `beats.story` and `beats.base` go straight into `resolveBeat`. There is no `venue`
 * dimension (dropped until a story needs sub-locations).
 */

/** The scope dimensions a binding names. `chapter` and `first_visit` are guards instead. */
export const beatScopeSchema = z.strictObject({
  space: spaceIdSchema.optional(),
  building_type: buildingTypeIdSchema.optional(),
  kingdom: kingdomIdSchema.optional(),
  terrain: terrainSchema.optional(),
  quest: idSchema.optional(),
  quest_type: questTypeIdSchema.optional(),
  character: idSchema.optional(),
  boss: idSchema.optional(),
  mood: idSchema.optional(),
  phase: z.string().min(1).max(64).optional(),
});

/** State the binding needs before it applies. `flag` is open to any beat. */
export const beatGuardSchema = z.strictObject({
  first_visit: z.boolean().optional(),
  chapter: idSchema.optional(),
  flag: idSchema.optional(),
});

/** The assets a binding draws from (decision 0005). `weights`, when given, has one per ref. */
export const beatPoolSchema = z
  .strictObject({
    refs: z.array(assetIdSchema),
    mode: poolModeSchema.default("shuffle-bag"),
    weights: z.array(z.number().positive()).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.weights !== undefined && value.weights.length !== value.refs.length) {
      ctx.addIssue({
        code: "custom",
        path: ["weights"],
        message: "`weights` needs exactly one weight per ref.",
      });
    }
  });

const bindingFields = {
  /** Unique within its pack layer; names the pool, so its draws are its own. */
  id: idSchema,
  /** An Engine Beat Registry id, such as `space.arrive`. */
  beat: z.string().min(1),
  scope: beatScopeSchema.default({}),
  guard: beatGuardSchema.optional(),
  pool: beatPoolSchema,
};

/** The most text a beat's context, or a style, may hold. */
export const CONTEXT_MAX = 4000;
export const STYLE_MAX = 2000;

/** How pictures and sound should look and feel. Authoring words: the compiler strips them. */
export const styleSchema = z.string().max(STYLE_MAX);

/** A source binding may carry authoring words; the compiler strips them. */
export const beatBindingSchema = z.strictObject({
  ...bindingFields,
  notes: z.string().max(1000).optional(),
  /** What happens in this beat. */
  context: z.string().max(CONTEXT_MAX).optional(),
  /** This beat's own style, in place of its story's or the base pack's. */
  style: styleSchema.optional(),
});

/** A runtime binding: no authoring words. */
export const runtimeBeatBindingSchema = z.strictObject(bindingFields);

export type StyleLevel = "beat" | "story" | "base";

/**
 * The style a beat uses and the level it comes from: the beat's own, then its story's, then the
 * base pack's. A blank style counts as none. `undefined` when no level has one.
 */
export function beatStyle(
  binding: { style?: string | undefined } | undefined,
  story: { style?: string | undefined } | undefined,
  base: { style?: string | undefined } | undefined,
): { style: string; from: StyleLevel } | undefined {
  const levels = [
    ["beat", binding],
    ["story", story],
    ["base", base],
  ] as const;
  for (const [from, holder] of levels) {
    const style = holder?.style?.trim();
    if (style) return { style, from };
  }
  return undefined;
}

type BindingLike = {
  id: string;
  beat: string;
  scope: Record<string, unknown>;
  guard?: { first_visit?: boolean | undefined; chapter?: string | undefined } | undefined;
};

/** Registry checks for one pack layer: known beats, allowed dimensions, unique ids. */
function checkBindings(bindings: BindingLike[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  for (const [index, binding] of bindings.entries()) {
    if (seen.has(binding.id)) {
      ctx.addIssue({
        code: "custom",
        path: [index, "id"],
        message: `P2-1: beat binding ${binding.id} is listed twice in this layer.`,
      });
    }
    seen.add(binding.id);
    // `getBeat` reads a Map, so a prototype key like `constructor` never matches.
    const template = getBeat(binding.beat);
    if (template === undefined) {
      ctx.addIssue({
        code: "custom",
        path: [index, "beat"],
        message: `P2-2: beat "${binding.beat}" does not exist in the Engine Beat Registry.`,
      });
      continue;
    }
    const allowed = new Set<string>(template.scopes);
    const named: Array<[string, BeatScopeDimension]> = [];
    for (const key of Object.keys(binding.scope)) {
      if (binding.scope[key] !== undefined) named.push(["scope", key as BeatScopeDimension]);
    }
    for (const key of ["first_visit", "chapter"] as const) {
      if (binding.guard?.[key] !== undefined) named.push(["guard", key]);
    }
    for (const [where, key] of named) {
      if (!allowed.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [index, where, key],
          message: `P2-1: beat ${binding.beat} cannot be scoped by ${key}.`,
        });
      }
    }
  }
}

/** One pack layer of bindings. */
export const beatBindingsSchema = z.array(beatBindingSchema).superRefine(checkBindings);
export const runtimeBeatBindingsSchema = z
  .array(runtimeBeatBindingSchema)
  .superRefine(checkBindings);

/** A runtime pack keeps the story and base layers apart, so story bindings win over base. */
export const runtimeBeatLayersSchema = z
  .strictObject({
    story: runtimeBeatBindingsSchema.default([]),
    base: runtimeBeatBindingsSchema.default([]),
  })
  .default({ story: [], base: [] });

export type SourceBeatBinding = z.infer<typeof beatBindingSchema>;
export type RuntimeBeatBinding = z.infer<typeof runtimeBeatBindingSchema>;
export type RuntimeBeatLayers = z.infer<typeof runtimeBeatLayersSchema>;

// A compile-time check that a parsed binding is the resolver's `BeatBinding`.
const _isBeatBinding = (binding: RuntimeBeatBinding): BeatBinding => binding;
void _isBeatBinding;
