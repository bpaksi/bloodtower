import { z } from "zod";
import { assetIdSchema, idSchema, relativeFileSchema } from "./ids.ts";

export const atomicKindSchema = z.enum([
  "image",
  "portrait",
  "mouth_set",
  "voice",
  "sfx",
  "ambient",
  "music",
  "tower_cue",
  "caption",
]);
export type AtomicKind = z.infer<typeof atomicKindSchema>;

/** DEC-576: a caption shows at most this many code points. */
export const CAPTION_MAX = 120;

/** The A1 lint rule for a caption over `CAPTION_MAX`. */
export const CAPTION_RULE = "A1-13";

/** Which payload a kind carries: a media file, caption text, or a tower cue name. */
function payloadOf(kind: AtomicKind): "file" | "text" | "cue" {
  if (kind === "caption") return "text";
  if (kind === "tower_cue") return "cue";
  return "file";
}

function checkPayload(
  value: { kind: AtomicKind; file?: string; text?: string; cue?: string },
  ctx: z.RefinementCtx,
  fileRequired: boolean,
): void {
  const needs = payloadOf(value.kind);
  if (needs === "text" && value.text === undefined) {
    ctx.addIssue({ code: "custom", path: ["text"], message: "a caption needs `text`." });
  }
  if (needs === "text" && value.text !== undefined && [...value.text].length > CAPTION_MAX) {
    ctx.addIssue({
      code: "custom",
      path: ["text"],
      message: `${CAPTION_RULE}: a caption is at most ${CAPTION_MAX} characters (DEC-576). Split the line.`,
    });
  }
  if (needs === "cue" && value.cue === undefined) {
    ctx.addIssue({ code: "custom", path: ["cue"], message: "a tower_cue needs `cue`." });
  }
  if (needs === "file" && fileRequired && value.file === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["file"],
      message: `a ${value.kind} needs \`file\` in a runtime pack.`,
    });
  }
  if (needs !== "file" && value.file !== undefined) {
    ctx.addIssue({ code: "custom", path: ["file"], message: `a ${value.kind} has no file.` });
  }
}

/** Source atomic: authoring fields (`prompt`, `lore`) allowed; the file may not exist yet. */
export const sourceAtomicSchema = z
  .strictObject({
    type: z.literal("atomic"),
    kind: atomicKindSchema,
    file: relativeFileSchema.optional(),
    text: z.string().optional(),
    cue: z.string().min(1).optional(),
    prompt: z.string().optional(),
    lore: z.string().optional(),
  })
  .superRefine((value, ctx) => checkPayload(value, ctx, false));

/** Runtime atomic: no authoring text; media is always a relative file. */
export const runtimeAtomicSchema = z
  .strictObject({
    type: z.literal("atomic"),
    kind: atomicKindSchema,
    file: relativeFileSchema.optional(),
    text: z.string().optional(),
    cue: z.string().min(1).optional(),
  })
  .superRefine((value, ctx) => checkPayload(value, ctx, true));

export const poolModeSchema = z.enum(["shuffle-bag", "random"]);

/** A pool holds 0, 1 or N refs. `weights`, when given, has one positive weight per ref. */
export const poolSchema = z
  .strictObject({
    type: z.literal("pool"),
    refs: z.array(assetIdSchema),
    mode: poolModeSchema.default("shuffle-bag"),
    weights: z.array(z.number().positive()).optional(),
    /** In a story pack: `true` replaces the base pool's refs; default appends to them. */
    replace: z.boolean().default(false),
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
export type Pool = z.infer<typeof poolSchema>;

export const compositeSchema = z
  .strictObject({
    type: z.literal("composite"),
    layers: z.strictObject({
      backdrop: assetIdSchema.optional(),
      speaker: z.strictObject({ character: idSchema, mood: idSchema.optional() }).optional(),
      voice: assetIdSchema.optional(),
      sfx: assetIdSchema.optional(),
      tower_cue: assetIdSchema.optional(),
    }),
  })
  .superRefine((value, ctx) => {
    if (Object.keys(value.layers).length === 0) {
      ctx.addIssue({ code: "custom", path: ["layers"], message: "a composite needs a layer." });
    }
  });

export const transitionSchema = z.enum(["cut", "fade", "crossfade", "wait"]);

export const chainSchema = z.strictObject({
  type: z.literal("chain"),
  steps: z
    .array(
      z.strictObject({
        ref: assetIdSchema,
        transition: transitionSchema.default("cut"),
        durationMs: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1),
  /** Beds that play under the whole chain. */
  ambient: assetIdSchema.optional(),
  music: assetIdSchema.optional(),
});

export const sourceAssetSchema = z.discriminatedUnion("type", [
  sourceAtomicSchema,
  poolSchema,
  compositeSchema,
  chainSchema,
]);
export const runtimeAssetSchema = z.discriminatedUnion("type", [
  runtimeAtomicSchema,
  poolSchema,
  compositeSchema,
  chainSchema,
]);
export type SourceAsset = z.infer<typeof sourceAssetSchema>;
export type RuntimeAsset = z.infer<typeof runtimeAssetSchema>;

export const assetMapSchema = <T extends z.ZodType>(asset: T) => z.record(assetIdSchema, asset);

/** Every asset id a node points at. */
export function refsOf(node: SourceAsset | RuntimeAsset): string[] {
  switch (node.type) {
    case "atomic":
      return [];
    case "pool":
      return node.refs;
    case "composite": {
      const { backdrop, voice, sfx, tower_cue } = node.layers;
      return [backdrop, voice, sfx, tower_cue].filter((ref): ref is string => ref !== undefined);
    }
    case "chain":
      return [
        ...node.steps.map((step) => step.ref),
        ...(node.ambient ? [node.ambient] : []),
        ...(node.music ? [node.music] : []),
      ];
  }
}
