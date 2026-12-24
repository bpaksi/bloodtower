import { z } from "zod";
import { relativeFileSchema } from "./ids.ts";

/*
 * A picture as a stack of 3 or 4 images, back to front (decision 0006). Every image is the size of
 * the painting, so the spare it needs to move comes from drawing it larger than the screen.
 */

/**
 * The widest an image may travel over a whole move, end to end, as a share of its own size along
 * the way it moves. It is drawn at most `1 + STACK_SPARE` times the screen, half the spare on each
 * side, so an edge never shows.
 */
export const STACK_SPARE = 0.35;

/** The part of the spare a drifting image keeps for its sway, end to end. */
export const STACK_DRIFT_SPARE = 0.1;
/** What is left for it to travel. Written out, since 0.35 - 0.1 is a hair under 0.25 in floats. */
export const STACK_DRIFTING_SPARE = 0.25;

/** The furthest an image may travel over a whole move. */
export const travelLimit = (layer: { readonly drift?: number | undefined }): number =>
  layer.drift === undefined ? STACK_SPARE : STACK_DRIFTING_SPARE;

export const stackLayerSchema = z.strictObject({
  /** What the image holds, such as "Near trees". */
  name: z.string().min(1).max(80),
  file: relativeFileSchema,
  /** How far it crosses the screen over a whole move at strength 1, as a share of its size. */
  travel: z.number().nonnegative().max(1),
  /** It also sways by itself, at most this share of its width a second. Never the back. */
  drift: z.number().positive().max(0.1).optional(),
});
export type StackLayer = z.infer<typeof stackLayerSchema>;

const COUNT = "ST-1: a stack is 3 or 4 images, back to front.";

export const stackSchema = z.array(stackLayerSchema).min(3, COUNT).max(4, COUNT);

/** The rules about a stack that need no file: ST-4 (a drifting back) and ST-6 (too wide a travel). */
export function stackIssues(
  stack: readonly StackLayer[],
): { rule: string; code: string; index: number; message: string }[] {
  return stack.flatMap((layer, index) => {
    const found = [];
    if (index === 0 && layer.drift !== undefined) {
      found.push({
        rule: "ST-4",
        code: "stack-back",
        index,
        message: `"${layer.name}" is the back, and the back does not drift by itself.`,
      });
    }
    const spare = travelLimit(layer);
    if (layer.travel > spare) {
      found.push({
        rule: "ST-6",
        code: "stack-travel",
        index,
        message: `"${layer.name}" travels ${layer.travel} of its size, past its spare of ${spare}, so its edge would show.`,
      });
    }
    return found;
  });
}

type Entry = Record<string, unknown>;

/** Move files into a stored asset's `rejects`, each listed once and last. */
export function setAside(entry: Entry, files: readonly string[]): void {
  if (files.length === 0) return;
  const old: unknown[] = Array.isArray(entry.rejects) ? entry.rejects : [];
  entry.rejects = [...old.filter((file) => !files.includes(file as string)), ...new Set(files)];
}

/**
 * Take the stack off a stored picture that is getting another take: its images were cut from the
 * old one and would still show it. The files are kept in `rejects`.
 */
export function dropStack(entry: Entry): void {
  if (entry.stack === undefined) return;
  const layers: unknown[] = Array.isArray(entry.stack) ? entry.stack : [];
  const files = layers.map((layer) => (layer as { file?: unknown } | null)?.file);
  setAside(
    entry,
    files.filter((file) => typeof file === "string"),
  );
  delete entry.stack;
}
