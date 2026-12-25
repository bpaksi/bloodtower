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

/** What ST-8 says after an image's name. The number may be one an earlier save filled in. */
export const rootedText = (typed: number, rooted: number): string =>
  `travels ${typed}, and the ground takes it ${Number(rooted.toFixed(4))}. Remove its \`travel\`: it is worked out.`;

/** The furthest an image may travel over a whole move. */
export const travelLimit = (layer: { readonly drift?: number | undefined }): number =>
  layer.drift === undefined ? STACK_SPARE : STACK_DRIFTING_SPARE;

/**
 * How the ground moves (decision 0007): `far` at the height `top` and above, `near` at the bottom
 * edge, and evenly more row by row between them. Heights are shares, 0 at the top of the painting.
 */
export const groundSchema = z.strictObject({
  top: z.number().min(0).max(0.99),
  far: z.number().nonnegative().max(1),
  near: z.number().nonnegative().max(1),
});
export type Ground = z.infer<typeof groundSchema>;

/** How far the ground travels at height `y`. Standing images and effects use this same number. */
export function groundTravelAt(ground: Ground, y: number): number {
  const part = Math.min(1, Math.max(0, (y - ground.top) / (1 - ground.top)));
  return ground.far + (ground.near - ground.far) * part;
}

/** An image as it is written. `travel` is worked out for a ground and for a standing image. */
export const stackLayerSchema = z.strictObject({
  /** What the image holds, such as "Near trees". */
  name: z.string().min(1).max(80),
  file: relativeFileSchema,
  /** How far it crosses the screen over a whole move at strength 1, as a share of its size. */
  travel: z.number().nonnegative().max(1).optional(),
  /** It also sways by itself, at most this share of its width a second. Never the back. */
  drift: z.number().positive().max(0.1).optional(),
  /** This image is the ground. */
  ground: groundSchema.optional(),
  /** This image stands on the ground: the height where it touches it. */
  foot: z.number().min(0).max(1).optional(),
});
type WrittenLayer = z.infer<typeof stackLayerSchema>;
export type StackLayer = Omit<WrittenLayer, "travel"> & { travel: number };
type RootedLayer = Pick<WrittenLayer, "ground" | "foot">;

/** The travel the ground gives an image, or `undefined` for one that types its own. */
export function rootedTravel(
  stack: readonly RootedLayer[],
  layer: RootedLayer,
): number | undefined {
  if (layer.ground !== undefined) return layer.ground.near;
  const ground = stack.find((other) => other.ground !== undefined)?.ground;
  if (layer.foot === undefined || ground === undefined) return undefined;
  return groundTravelAt(ground, layer.foot);
}

/** Two travels a person would write the same way, such as 0.182 and 0.1822. */
export const sameTravel = (a: number, b: number): boolean => Math.abs(a - b) <= 0.001;

const COUNT = "ST-1: a stack is 3 or 4 images, back to front.";

export const stackSchema = z
  .array(stackLayerSchema)
  .min(3, COUNT)
  .max(4, COUNT)
  .superRefine((stack, ctx) => {
    for (const [index, layer] of stack.entries()) {
      if (layer.travel !== undefined || layer.ground || layer.foot !== undefined) continue;
      ctx.addIssue({
        code: "custom",
        path: [index, "travel"],
        message: `"${layer.name}" needs a travel, unless it is the ground or has a foot.`,
      });
    }
  })
  // A foot with no ground gets 0, and ST-7 refuses it.
  .transform((stack): StackLayer[] =>
    stack.map((layer) => ({
      ...layer,
      travel: layer.travel ?? rootedTravel(stack, layer) ?? 0,
    })),
  );

/**
 * The rules about a stack that need no file: ST-4 (a drifting back), ST-6 (too wide a travel), ST-7
 * (a foot or a ground that cannot work) and ST-8 (a typed travel the ground does not give).
 */
export function stackIssues(
  stack: readonly StackLayer[],
): { rule: string; code: string; index: number; message: string }[] {
  const ground = stack.findIndex((layer) => layer.ground !== undefined);
  return stack.flatMap((layer, index) => {
    const found = [];
    const add = (rule: string, code: string, text: string) =>
      found.push({ rule, code, index, message: `"${layer.name}" ${text}` });
    const rooted = rootedTravel(stack, layer);
    if (layer.ground !== undefined && index !== ground) {
      add("ST-7", "stack-ground", "is a second ground, and a stack has one.");
    }
    if (layer.ground !== undefined && layer.foot !== undefined) {
      add("ST-7", "stack-ground", "is the ground, so it has no foot.");
    }
    if (layer.ground !== undefined && layer.ground.far > layer.ground.near) {
      add("ST-7", "stack-ground", "moves more far away than near, and ground does the opposite.");
    }
    if (layer.foot !== undefined && ground === -1) {
      add("ST-7", "stack-ground", "has a foot, and no image of the stack is the ground.");
    }
    if ((layer.foot !== undefined || layer.ground !== undefined) && layer.drift !== undefined) {
      add("ST-7", "stack-ground", "is rooted, so it does not drift by itself.");
    }
    if (rooted !== undefined && !sameTravel(layer.travel, rooted)) {
      add("ST-8", "stack-rooted", rootedText(layer.travel, rooted));
    }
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
 * old one and would still show it. The files are kept in `rejects`. A mouth on it no longer moves
 * with one image.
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
  eachTalk(entry, ({ image: _i, ...kept }) => kept);
}

/**
 * Everything that belongs to the file an asset had, off it: call it wherever another take goes in. A
 * picture's stack goes, and each mouth placed on it waits for a look. A recording's mouth map goes, and
 * its parts keep who says what and lose their times. Files are kept in `rejects`.
 */
export function dropFileData(entry: Entry): void {
  dropStack(entry);
  if (typeof entry.mouth_map === "string") setAside(entry, [entry.mouth_map]);
  delete entry.mouth_map;
  if (Array.isArray(entry.parts)) {
    entry.parts = entry.parts.map((part) => {
      if (!isEntry(part)) return part;
      const { startMs: _s, endMs: _e, ...kept } = part;
      return kept;
    });
  }
  checkTalks(entry);
}

/** Change every mouth placed on a stored picture. */
function eachTalk(entry: Entry, change: (talk: Entry) => Entry): void {
  if (!isEntry(entry.talks)) return;
  entry.talks = Object.fromEntries(
    Object.entries(entry.talks).map(([who, talk]) => [who, isEntry(talk) ? change(talk) : talk]),
  );
}

/** The picture is another one, or has new images: each mouth on it stays closed until a look. */
export const checkTalks = (entry: Entry): void =>
  eachTalk(entry, (talk) => ({ ...talk, check: true }));

const isEntry = (value: unknown): value is Entry =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Send the masks of a painting that is getting another take to their `rejects`: each was cut from
 * the old one and would light the wrong places. `pack` is a whole `pack.json`, edited in place, and
 * only masks this pack holds are touched, never its base's. Each becomes a draft with no file.
 * Returns the ids it changed.
 */
export function rejectMasksOf(pack: Entry, painting: string): string[] {
  const own = isEntry(pack.assets) ? Object.entries(pack.assets) : [];
  const overrides = isEntry(pack.overrides) ? pack.overrides.assets : undefined;
  const replaced = Object.entries(isEntry(overrides) ? overrides : {}).flatMap(([id, change]) =>
    isEntry(change) && change.op === "replace" ? [[id, change.value] as const] : [],
  );
  return [...own, ...replaced].flatMap(([id, entry]) => {
    if (!isEntry(entry) || entry.mask_of !== painting || typeof entry.file !== "string") return [];
    setAside(entry, [entry.file]);
    delete entry.file;
    entry.status = "draft";
    return [id];
  });
}
