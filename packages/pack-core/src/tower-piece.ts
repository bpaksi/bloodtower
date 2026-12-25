import { z } from "zod";

/*
 * What a `tower_cue` makes the Tower do (decision 0007): lights, one sound, or a drum move. The names
 * are the Tower's own, written out here so a browser that reads packs does not load the Tower's
 * data. A test in the game server compares them with the `packages/tower` inventory. There is no
 * way to write raw bytes, a calibration, a seal or a skull.
 */

export const TOWER_SIDES = ["north", "east", "south", "west"] as const;
export const TOWER_LEVELS = ["top", "middle", "bottom"] as const;
export const TOWER_CORNERS = ["northeast", "southeast", "southwest", "northwest"] as const;
export const TOWER_BASE_LEVELS = ["top", "bottom"] as const;
export const TOWER_LIGHT_STYLES = [
  "off",
  "on",
  "breathe",
  "breatheFast",
  "breathe50percent",
  "flicker",
] as const;
/** The Tower's built-in light sequences, without `rotationDrumMiddle`, which its inventory holds. */
export const TOWER_SEQUENCES = [
  "twinkle",
  "flareThenFade",
  "flareThenFadeBase",
  "flareThenFlicker",
  "angryStrobe01",
  "angryStrobe02",
  "angryStrobe03",
  "gloat01",
  "gloat02",
  "gloat03",
  "defeat",
  "victory",
  "dungeonIdle",
  "sealReveal",
  "rotationAllDrums",
  "rotationDrumTop",
  "rotationDrumBottom",
  "monthStarted",
  "wholeTowerBreathing",
  "slowFlareThenFade",
] as const;
/** The Tower's sounds are numbered from 1 to this. */
export const TOWER_SOUND_COUNT = 113;

/** One of the Tower's own names, or TW-1 with the wrong one in the message. */
const named = <const T extends readonly [string, ...string[]]>(what: string, names: T) =>
  z.enum(names, {
    error: (found) => `TW-1: the Tower has no ${what} ${JSON.stringify(found.input)}.`,
  });

const side = named("side", TOWER_SIDES);
const style = named("light style", TOWER_LIGHT_STYLES);
const lightsSchema = z
  .strictObject({
    doorway: z
      .array(z.strictObject({ position: side, level: named("level", TOWER_LEVELS), style }))
      .optional(),
    ledge: z.array(z.strictObject({ position: named("corner", TOWER_CORNERS), style })).optional(),
    base: z
      .array(
        z.strictObject({
          position: z.strictObject({ side, level: named("base level", TOWER_BASE_LEVELS) }),
          style,
        }),
      )
      .optional(),
  })
  .superRefine((lights, ctx) => {
    const names = [
      ...(lights.doorway ?? []).map((light) => `doorway ${light.level} ${light.position}`),
      ...(lights.ledge ?? []).map((light) => `ledge ${light.position}`),
      ...(lights.base ?? []).map((light) => `base ${light.position.level} ${light.position.side}`),
    ];
    const twice = names.find((name, index) => names.indexOf(name) !== index);
    const empty = Object.entries(lights).find(([, group]) => group?.length === 0)?.[0];
    const problem =
      names.length === 0
        ? "name at least one light."
        : empty !== undefined
          ? `${empty} names no light. Leave it out.`
          : twice !== undefined
            ? `the light ${twice} is named twice.`
            : undefined;
    if (problem !== undefined) ctx.addIssue({ code: "custom", message: `TW-1: ${problem}` });
  });

const SOUND = `TW-1: a Tower sound is a whole number from 1 to ${TOWER_SOUND_COUNT}`;

export const towerPieceSchema = z.discriminatedUnion("kind", [
  /** Named lights, or one built-in sequence. */
  z
    .strictObject({
      kind: z.literal("lights"),
      lights: lightsSchema.optional(),
      sequence: named("light sequence", TOWER_SEQUENCES).optional(),
    })
    .refine((piece) => (piece.lights === undefined) !== (piece.sequence === undefined), {
      message: "TW-1: lights are `lights` or one `sequence`, and not both.",
    }),
  /** One of the Tower's sounds. It has no known length and no end signal. */
  z.strictObject({
    kind: z.literal("sound"),
    sound: z
      .number({ error: (found) => `${SOUND}, not ${JSON.stringify(found.input)}.` })
      .refine((value) => Number.isInteger(value) && value >= 1 && value <= TOWER_SOUND_COUNT, {
        error: (found) => `${SOUND}, not ${String(found.input)}.`,
      }),
  }),
  /** The side each named drum ends on. A drum left out stays where it is. */
  z
    .strictObject({
      kind: z.literal("drums"),
      top: side.optional(),
      middle: side.optional(),
      bottom: side.optional(),
    })
    .refine((piece) => TOWER_LEVELS.some((level) => piece[level] !== undefined), {
      message: "TW-1: a drum move names at least one drum.",
    }),
]);
export type TowerPiece = z.infer<typeof towerPieceSchema>;

/**
 * The pieces that old `cue` words stand for. `battle-flash` is the design's `battle-start` effect
 * (design/game-design/tower-effects-library.md, FX-23) without its sound.
 */
export const CUE_PIECES: Readonly<Record<string, TowerPiece>> = {
  "battle-flash": { kind: "lights", sequence: "angryStrobe01" },
};

/** What a `tower_cue` makes the Tower do, or `undefined` for a word that stands for nothing. */
export function towerPieceOf(asset: {
  readonly tower?: TowerPiece | undefined;
  readonly cue?: string | undefined;
}): TowerPiece | undefined {
  if (asset.tower !== undefined) return asset.tower;
  return asset.cue !== undefined && Object.hasOwn(CUE_PIECES, asset.cue)
    ? CUE_PIECES[asset.cue]
    : undefined;
}

/** Sounds closer than this may cut each other off (design/game-design/tower-effects-library.md). */
export const TOWER_SOUND_GAP_MS = 1_500;
