// A talking face's own folder: its `manifest.json`, its mouth pictures and its lines (#1336).
// Parts of this file are taken from asset-studio's `@asset-studio/formats` and `player` 0.5.0.
// MIT License. Copyright (c) 2026 asset-studio contributors. The notice is in ./talking-face.LICENSE.

import { MOUTH_MAP_SHAPES, type MouthMapShape } from "@dark-tower/pack-core";
import { z } from "zod";

/** Relative to the face's folder, and never out of it. */
const inFolder = (path: string): boolean =>
  !path.startsWith("/") &&
  !path.includes("\\") &&
  // A scheme (`http:`) or a drive letter.
  !/^[a-z][a-z0-9+.-]*:/i.test(path) &&
  !path.split("/").includes("..");
const pathSchema = z.string().min(1).refine(inFolder, "path must be relative to the avatar folder");

const lineSchema = z.object({
  line_id: z.string().min(1),
  audio: pathSchema,
  timing: pathSchema,
  text: z.string().min(1),
});

export const avatarManifestSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  portrait: pathSchema,
  anchor: pathSchema,
  /** Whole pictures of the face, one for each of Rhubarb's shapes. */
  mouths: z.record(z.enum(MOUTH_MAP_SHAPES), pathSchema),
  mouthMode: z.literal("frame").optional(),
  lines: z.array(lineSchema).superRefine((lines, ctx) => {
    const seen = new Set<string>();
    for (const [index, { line_id }] of lines.entries()) {
      if (seen.has(line_id)) {
        ctx.addIssue({
          code: "custom",
          message: `duplicate line_id "${line_id}"`,
          path: [index, "line_id"],
        });
      }
      seen.add(line_id);
    }
  }),
});
export type AvatarManifest = z.infer<typeof avatarManifestSchema>;

/** Rhubarb's own JSON. Its cues are in order and do not overlap. */
export const rhubarbSchema = z.object({
  metadata: z.object({ soundFile: z.string(), duration: z.number().nonnegative() }),
  mouthCues: z
    .array(
      z.object({
        start: z.number().nonnegative(),
        end: z.number().nonnegative(),
        value: z.enum(MOUTH_MAP_SHAPES),
      }),
    )
    .superRefine((cues, ctx) => {
      for (const [index, { start, end }] of cues.entries()) {
        const before = cues[index - 1];
        if (end < start) {
          ctx.addIssue({
            code: "custom",
            message: `cue ${index} ends before it starts`,
            path: [index, "end"],
          });
        }
        if (before !== undefined && start < before.end) {
          ctx.addIssue({
            code: "custom",
            message: `cue ${index} starts at ${start} before cue ${index - 1} ends at ${before.end}`,
            path: [index, "start"],
          });
        }
      }
    }),
});

/** A path of the manifest under the folder's own address, such as `/avatars/keeper/`. */
export const avatarUrl = (baseUrl: string, path: string): string =>
  `${baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`}${path.replace(/^(\.\/)+/, "")}`;

/** Each mouth picture once: two shapes may share one. */
export const mouthFiles = (mouths: Readonly<Record<MouthMapShape, string>>): string[] => [
  ...new Set(MOUTH_MAP_SHAPES.map((shape) => mouths[shape])),
];
