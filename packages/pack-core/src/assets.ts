import { z } from "zod";
import { assetIdSchema, idSchema, relativeFileSchema } from "./ids.ts";
import { stackSchema } from "./stack.ts";
import {
  mouthFramesSchema,
  runtimeVoicePartSchema,
  talksSchema,
  VOICE_PARTS_MAX,
  voicePartSchema,
} from "./talk.ts";
import { timelineRefs, timelineSchema } from "./timeline.ts";
import { towerPieceSchema } from "./tower-piece.ts";
import { FOE_EFFECTS_MAX, foeEffectSchema } from "./visual.ts";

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
  "data",
]);
export type AtomicKind = z.infer<typeof atomicKindSchema>;

/** DEC-576: a caption shows at most this many code points. */
export const CAPTION_MAX = 120;

/** The A1 lint rule for a caption over `CAPTION_MAX`. */
export const CAPTION_RULE = "A1-13";

const PAUSE_MARKER = /\[pause[^\]]*\]?/gi;
const VALID_PAUSE = /^\[pause\s+[0-9]+(?:\.[0-9]+)?\]$/i;

export type CaptionText = { ok: true; text: string } | { ok: false; error: string };

/**
 * The text a caption shows: `[pause N]` markers removed and the spoken parts joined by one space,
 * as v2's `dialogFileText` does. A malformed or unclosed marker is an error, not text (#962).
 */
export function captionShownText(text: string): CaptionText {
  const parts: string[] = [];
  let cursor = 0;
  for (const match of text.matchAll(PAUSE_MARKER)) {
    const raw = match[0];
    const index = match.index;
    const speech = text.slice(cursor, index).trim();
    if (speech.length > 0) parts.push(speech);
    if (!VALID_PAUSE.test(raw)) {
      return {
        ok: false,
        error: raw.endsWith("]") ? `invalid pause marker ${raw}` : "unclosed pause marker",
      };
    }
    cursor = index + raw.length;
  }
  const tail = text.slice(cursor).trim();
  if (tail.length > 0) parts.push(tail);
  return { ok: true, text: parts.join(" ") };
}

/** The A1-13 message for a caption's text, or `undefined` when it fits the cap. */
export function captionCapMessage(text: string, label = "a caption"): string | undefined {
  const shown = captionShownText(text);
  if (!shown.ok) return `${CAPTION_RULE}: ${label} has bad pause markup: ${shown.error}.`;
  const length = [...shown.text].length;
  if (length <= CAPTION_MAX) return undefined;
  return `${CAPTION_RULE}: ${label} is ${length} characters; at most ${CAPTION_MAX} (DEC-576). Split the line.`;
}

/** Which payload a kind carries: a media file, caption text, or what the Tower does. */
function payloadOf(kind: AtomicKind): "file" | "text" | "cue" {
  if (kind === "caption") return "text";
  if (kind === "tower_cue") return "cue";
  return "file";
}

function checkPayload(
  value: {
    kind: AtomicKind;
    file?: string;
    text?: string;
    cue?: string;
    camera?: unknown;
    stack?: unknown;
    mask_of?: unknown;
    tower?: unknown;
    parts?: unknown;
    mouth_map?: unknown;
    frames?: unknown;
    talks?: unknown;
    foeEffects?: unknown;
  },
  ctx: z.RefinementCtx,
  fileRequired: boolean,
): void {
  const needs = payloadOf(value.kind);
  if (value.camera !== undefined && value.kind !== "image") {
    ctx.addIssue({
      code: "custom",
      path: ["camera"],
      message: `only an image has a camera move, not a ${value.kind}.`,
    });
  }
  if (value.stack !== undefined && value.kind !== "image") {
    ctx.addIssue({
      code: "custom",
      path: ["stack"],
      message: `only an image can be a stack, not a ${value.kind}.`,
    });
  }
  if (value.mask_of !== undefined && value.kind !== "image") {
    ctx.addIssue({
      code: "custom",
      path: ["mask_of"],
      message: `only an image can be a mask, not a ${value.kind}.`,
    });
  }
  if (value.foeEffects !== undefined && value.kind !== "image") {
    ctx.addIssue({
      code: "custom",
      path: ["foeEffects"],
      message: `only an image can carry foeEffects, not a ${value.kind}.`,
    });
  }
  const only = (
    field: "parts" | "mouth_map" | "frames" | "talks",
    kinds: readonly AtomicKind[],
  ) => {
    if (value[field] === undefined || kinds.includes(value.kind)) return;
    ctx.addIssue({
      code: "custom",
      path: [field],
      message: `only a ${kinds.join(" or ")} has \`${field}\`, not a ${value.kind}.`,
    });
  };
  only("parts", ["voice"]);
  only("mouth_map", ["voice"]);
  only("frames", ["mouth_set"]);
  only("talks", ["image", "portrait"]);
  if (needs === "text" && value.text === undefined) {
    ctx.addIssue({ code: "custom", path: ["text"], message: "a caption needs `text`." });
  }
  const capMessage =
    needs === "text" && value.text !== undefined ? captionCapMessage(value.text) : undefined;
  if (capMessage !== undefined) {
    ctx.addIssue({ code: "custom", path: ["text"], message: capMessage });
  }
  if (needs === "cue" && value.cue === undefined && value.tower === undefined) {
    ctx.addIssue({ code: "custom", path: ["cue"], message: "a tower_cue needs `tower` or `cue`." });
  }
  if (needs !== "cue" && value.tower !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["tower"],
      message: `only a tower_cue plays the Tower, not a ${value.kind}.`,
    });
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

/**
 * One point of a picture's camera move (#1029): at `at` (0 to 1 of the move), the frame is zoomed
 * `zoom` times toward the point `x`, `y` (0 to 1 of the frame), which stays where it is. A zoom of
 * 1 is the whole frame; panning is a change of `x` or `y` while zoomed in.
 */
export const cameraKeyframeSchema = z.strictObject({
  at: z.number().min(0).max(1),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  zoom: z.number().min(1).max(4),
});

export const CAMERA_KEYFRAMES_MAX = 8;

/** A Painting's pan and zoom motion over one `image` asset. */
export const cameraMoveSchema = z
  .strictObject({
    durationMs: z.number().int().positive(),
    keyframes: z.array(cameraKeyframeSchema).min(2).max(CAMERA_KEYFRAMES_MAX),
  })
  .superRefine((move, ctx) => {
    if (move.keyframes.some((frame, i) => i > 0 && frame.at <= (move.keyframes[i - 1]?.at ?? 0))) {
      ctx.addIssue({
        code: "custom",
        path: ["keyframes"],
        message: "camera keyframes must be in time order, each `at` later than the one before.",
      });
    }
  });
export type CameraMove = z.infer<typeof cameraMoveSchema>;

/** The old review mark. Packs still carry it; nothing reads or writes it (decision 0008). */
export const assetStatusSchema = z.enum(["draft", "final"]);
export type AssetStatus = z.infer<typeof assetStatusSchema>;

/** What talking needs on the pieces themselves. The runtime pack has these fields too. */
const talkFields = {
  /** The mouth map of this recording, a JSON file beside it. */
  mouth_map: relativeFileSchema.optional(),
  /** How many mouths a mouth set holds. Left out, it is four. */
  frames: mouthFramesSchema.optional(),
  /** Where each character's mouth is on this picture. */
  talks: talksSchema.optional(),
};

/**
 * Source atomic: authoring fields (`prompt`, `lore`, `redo` notes and rejected files) allowed; the file may not exist yet. The compiler strips every authoring field.
 */
export const sourceAtomicSchema = z
  .strictObject({
    type: z.literal("atomic"),
    kind: atomicKindSchema,
    file: relativeFileSchema.optional(),
    text: z.string().optional(),
    /** An older word for a piece (`CUE_PIECES`). `tower` wins when both are there. */
    cue: z.string().min(1).optional(),
    /** What a `tower_cue` makes the Tower do (decision 0007). */
    tower: towerPieceSchema.optional(),
    prompt: z.string().optional(),
    lore: z.string().optional(),
    status: assetStatusSchema.optional(),
    redo: z.string().optional(),
    rejects: z.array(relativeFileSchema).optional(),
    camera: cameraMoveSchema.optional(),
    /** The picture as 3 or 4 images, back to front. `file` is still what shows without it. */
    stack: stackSchema.optional(),
    /** The painting this image is a mask of: white where an effect shows (decision 0007). */
    mask_of: assetIdSchema.optional(),
    /** Procedural foe-owned visual effects carried by a transparent foe image (#1410). */
    foeEffects: z.array(foeEffectSchema).max(FOE_EFFECTS_MAX).optional(),
    /** Who says what in this recording, in order (decision 0006). */
    parts: z.array(voicePartSchema).min(1).max(VOICE_PARTS_MAX).optional(),
    ...talkFields,
  })
  .superRefine((value, ctx) => checkPayload(value, ctx, false));

/**
 * Runtime atomic: no authoring text; media is always a relative file.
 * `missing` is set only by a dev compile, so `shell.intro` can fall back. `status` is kept so a
 * manifest compiled before decision 0008 still loads.
 */
export const runtimeAtomicSchema = z
  .strictObject({
    type: z.literal("atomic"),
    kind: atomicKindSchema,
    file: relativeFileSchema.optional(),
    text: z.string().optional(),
    cue: z.string().min(1).optional(),
    tower: towerPieceSchema.optional(),
    status: assetStatusSchema.optional(),
    missing: z.literal(true).optional(),
    camera: cameraMoveSchema.optional(),
    stack: stackSchema.optional(),
    mask_of: assetIdSchema.optional(),
    foeEffects: z.array(foeEffectSchema).max(FOE_EFFECTS_MAX).optional(),
    parts: z.array(runtimeVoicePartSchema).min(1).max(VOICE_PARTS_MAX).optional(),
    ...talkFields,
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
  timelineSchema,
]);
export const runtimeAssetSchema = z.discriminatedUnion("type", [
  runtimeAtomicSchema,
  poolSchema,
  compositeSchema,
  chainSchema,
  timelineSchema,
]);
export type SourceAsset = z.infer<typeof sourceAssetSchema>;
export type RuntimeAsset = z.infer<typeof runtimeAssetSchema>;

export const assetMapSchema = <T extends z.ZodType>(asset: T) => z.record(assetIdSchema, asset);

/** Every asset id a node points at. */
export function refsOf(node: SourceAsset | RuntimeAsset): string[] {
  switch (node.type) {
    case "atomic":
      return Object.values(node.talks ?? {}).flatMap(({ mouths }) => mouths ?? []);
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
    case "timeline":
      return timelineRefs(node);
  }
}

/** The characters a node shows speaking: a composite's speaker, or a timeline's mouths. */
export function speakersOf(
  node: SourceAsset | RuntimeAsset,
): { character: string; mood?: string | undefined }[] {
  if (node.type === "composite") return node.layers.speaker ? [node.layers.speaker] : [];
  if (node.type !== "timeline") return [];
  return node.clips.flatMap((clip) =>
    clip.track === "mouth" ? [{ character: clip.character, mood: clip.mood }] : [],
  );
}

/** Each voice a node plays with the character who speaks it. */
export function spokenLines(
  node: SourceAsset | RuntimeAsset,
): { voice: string; character: string; mood?: string | undefined }[] {
  if (node.type === "composite") {
    const { speaker, voice } = node.layers;
    return speaker && voice ? [{ voice, ...speaker }] : [];
  }
  if (node.type !== "timeline") return [];
  return node.clips.flatMap((clip) => {
    if (clip.track !== "mouth") return [];
    const line = node.clips.find((other) => other.id === clip.follows);
    return line?.track === "dialogue" && line.voice !== undefined
      ? [{ voice: line.voice, character: clip.character, mood: clip.mood }]
      : [];
  });
}
