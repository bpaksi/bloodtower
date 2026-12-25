import { z } from "zod";
import { assetIdSchema, idSchema } from "./ids.ts";

/*
 * Talking pictures (decision 0006): who says what in a recording, when each mouth shape shows, and
 * where a character's mouth is on a picture.
 */

/** The Loremaster speaks in every pack, whether or not it says anything about them. */
export const NARRATOR_ID = "narrator";

const ms = z.number().int().nonnegative().max(3_600_000);

/** One part of a recorded line. Its times are both there, or both missing while nobody set them. */
export const runtimeVoicePartSchema = z.strictObject({
  who: idSchema,
  startMs: ms.optional(),
  endMs: ms.optional(),
});
export const voicePartSchema = runtimeVoicePartSchema.extend({
  /** The story's words. */
  words: z.string().min(1).max(2_000),
  /** The words as they sound, where that differs. */
  spoken: z.string().min(1).max(1_000).optional(),
});
export type VoicePart = z.infer<typeof voicePartSchema>;
export type RuntimeVoicePart = z.infer<typeof runtimeVoicePartSchema>;
export const VOICE_PARTS_MAX = 12;

/** How many mouths a set holds, side by side. One that does not say holds four. */
export const mouthFramesSchema = z.union([z.literal(4), z.literal(8)]);
export type MouthFrames = z.infer<typeof mouthFramesSchema>;

/** Rhubarb's shapes. X is a closed mouth at rest, and A is one closed on an M, B or P. */
export const MOUTH_MAP_SHAPES = ["X", "A", "B", "C", "D", "E", "F", "G", "H"] as const;
export type MouthMapShape = (typeof MOUTH_MAP_SHAPES)[number];

/** The file beside a recording. It belongs to the recording with this hash and fits no other. */
export const mouthMapSchema = z
  .strictObject({
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    seconds: z.number().positive(),
    shapes: z
      .array(
        z.strictObject({
          shape: z.enum(MOUTH_MAP_SHAPES),
          start: z.number().nonnegative(),
          end: z.number().nonnegative(),
        }),
      )
      .min(1),
  })
  .refine(
    ({ shapes }) =>
      shapes.every(
        ({ start, end }, at) => end >= start && (at === 0 || start >= (shapes[at - 1]?.start ?? 0)),
      ),
    { message: "the shapes are in order of time." },
  );
export type MouthMap = z.infer<typeof mouthMapSchema>;

const share = z.number().min(0).max(1);

/** Where one character's mouth is on a picture. Shares of the painting, from its top left corner. */
export const talkSchema = z.strictObject({
  /** The middle of the mouth. */
  x: share,
  y: share,
  /** How wide the mouth pictures are drawn, as a share of the painting's width. */
  width: z.number().min(0.005).max(1),
  /** Degrees, clockwise. */
  tilt: z.number().min(-180).max(180).optional(),
  /** The height where the chin ends. Nothing of a mouth is drawn below it. */
  chin: share.optional(),
  mouths: assetIdSchema.optional(),
  /** The author turned talking off here. The place is kept. */
  off: z.boolean().optional(),
  /** On a stack: the image the mouth moves with, counted from 0 at the back. */
  image: z.number().int().nonnegative().max(3).optional(),
  /** The picture changed since the mouth was placed. It stays closed until somebody looks. */
  check: z.boolean().optional(),
});
export type Talk = z.infer<typeof talkSchema>;
export const talksSchema = z.record(idSchema, talkSchema);

/** Everything a mouth needs on its picture is there, and nobody turned it off. */
export const canTalk = (talk: Talk | undefined): talk is Talk & { mouths: string } =>
  talk !== undefined && talk.mouths !== undefined && !talk.off && !talk.check;

/**
 * What a character says in a recording. `all` is a recording with no parts, or one part that is
 * theirs; `untimed` is one whose parts nobody has set the times of.
 */
export function saidBy(
  parts: readonly RuntimeVoicePart[] | undefined,
  who: string,
): "all" | "none" | "untimed" | { startMs: number; endMs: number }[] {
  if (parts === undefined || parts.length === 0) return "all";
  if (!parts.some((part) => part.who === who)) return "none";
  if (parts.length === 1) return "all";
  if (parts.some((part) => part.startMs === undefined || part.endMs === undefined))
    return "untimed";
  return parts.flatMap(({ who: speaker, startMs, endMs }) =>
    speaker === who && startMs !== undefined && endMs !== undefined ? [{ startMs, endMs }] : [],
  );
}

/** Does this character speak `atMs` into the recording? */
export function speaksAt(
  parts: readonly RuntimeVoicePart[] | undefined,
  who: string,
  atMs: number,
): boolean {
  const said = saidBy(parts, who);
  if (typeof said === "string") return said === "all";
  return said.some(({ startMs, endMs }) => atMs >= startMs && atMs < endMs);
}

/** TK-1: parts that cannot be one recording. */
export function partProblems(parts: readonly RuntimeVoicePart[]): string[] {
  let at = 0;
  return parts.flatMap(({ who, startMs, endMs }, index) => {
    const name = `part ${index + 1} (${who})`;
    if (startMs === undefined && endMs === undefined) return [];
    if (startMs === undefined || endMs === undefined) return [`${name} has half of its times.`];
    if (endMs <= startMs) return [`${name} ends before it starts.`];
    const before = at;
    at = Math.max(at, endMs);
    return startMs < before ? [`${name} starts before the part before it ends.`] : [];
  });
}
