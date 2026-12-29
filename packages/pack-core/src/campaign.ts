import { z } from "zod";
import { conditionSchema } from "./conditions.ts";
import { dungeonSchema } from "./dungeon.ts";
import { effectSchema } from "./effects.ts";
import {
  assetIdSchema,
  idSchema,
  kingdomIdSchema,
  questTypeIdSchema,
  semverSchema,
  spaceIdSchema,
} from "./ids.ts";
import type { PackIssue } from "./lint.ts";
import { type PackTower, towerUnlockIssues } from "./tower.ts";

/*
 * A story's campaign and session structure, ported from pack-v2 `story.ts`: who plays, how a day
 * rolls, where heroes start, the setup steps, the game and chapter entry points, the chapters with
 * their quests, and the seals. Every field is optional on a pack, so a pack without them parses.
 */

/** `when` gates an entry point; its effects run in order. */
export const entryPointSchema = z.strictObject({
  when: conditionSchema.optional(),
  effects: z.array(effectSchema).min(1),
});

export const timedBeatSchema = z.strictObject({
  id: idSchema,
  when: conditionSchema,
  effects: z.array(effectSchema).min(1),
});

/** Where a quest stands (DEC-662, DEC-1040): a village, a citadel or a wild space. */
export const QUEST_PLACE_TYPES = ["village", "citadel", "wild"] as const;

export const questPlaceSchema = z.strictObject({
  space: spaceIdSchema,
  type: z.enum(QUEST_PLACE_TYPES),
});

/**
 * A chapter's quest. The pack-v2 fields, plus pack-v3's `boss`, so a migrated v2 story and a new
 * v3 story both fit.
 */
export const chapterQuestSchema = z.strictObject({
  id: idSchema,
  /** Omitted by a plain-scene quest (C3-19); lint requires a `scene` then. */
  quest_type: questTypeIdSchema.optional(),
  label: z.string().min(1).max(120).optional(),
  when: conditionSchema.optional(),
  /** The space it stands on and whether that is a village or the wild (C3-18, DEC-662). */
  place: questPlaceSchema.optional(),
  /** The plain scene that is this quest's one step (MEC-077), by id in `scenes`. */
  scene: idSchema.optional(),
  /** A named character boss (pack-v3). */
  boss: idSchema.optional(),
  /** What the story says about this dungeon; its `type` is the quest's type. */
  dungeon: dungeonSchema.optional(),
});

export const chapterSchema = z.strictObject({
  id: idSchema,
  index: z.number().int().positive(),
  kingdoms: z.array(kingdomIdSchema).min(1),
  timed_beats: z.array(timedBeatSchema).default([]),
  start: entryPointSchema.optional(),
  end: entryPointSchema.optional(),
  quests: z.array(chapterQuestSchema).default([]),
});

/** The chapters of a story: ids and indexes are unique. */
export const chaptersSchema = z
  .array(chapterSchema)
  .min(1)
  .superRefine((chapters, ctx) => {
    const ids = chapters.map((chapter) => chapter.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each chapter id is unique." });
    }
    const indexes = chapters.map((chapter) => chapter.index);
    if (new Set(indexes).size !== indexes.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each chapter index is unique." });
    }
  });

export const playersSchema = z
  .strictObject({
    min: z.number().int().min(1),
    max: z.number().int().min(1),
  })
  .superRefine((players, ctx) => {
    if (players.min > players.max) {
      ctx.addIssue({ code: "custom", message: "P2-1: players.min is above players.max." });
    }
  });

/** From before #1220, when a story named the dice. Still accepted, and read by nothing. */
export const moveRollSchema = z.strictObject({
  dice: z.literal("2d4"),
  floor: z.number().int().min(1).max(8),
  modifiers: z.literal(false),
});

export const daySchema = z.strictObject({ move_roll: moveRollSchema });

export const startAssignmentSchema = z.strictObject({
  hero: idSchema,
  kingdom: kingdomIdSchema,
});

const startAssignmentsSchema = z.array(startAssignmentSchema).min(1);

/**
 * Where the heroes stand when the game starts. `one-per-kingdom-citadel` puts each at their home
 * kingdom's citadel. `all-same` puts them all on `space` as one party (DEC-1009); the assignments
 * still give each hero's home kingdom and their order.
 */
export const storyStartSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    mode: z.literal("one-per-kingdom-citadel"),
    assignments: startAssignmentsSchema,
  }),
  z.strictObject({
    mode: z.literal("all-same"),
    space: spaceIdSchema,
    assignments: startAssignmentsSchema,
  }),
]);

/** Longest first-move line: a TV caption's limit (DEC-576). */
export const FIRST_MOVE_LINE_MAX = 120;

const firstMoveLineSchema = z
  .string()
  .min(1)
  .refine((text) => [...text].length <= FIRST_MOVE_LINE_MAX, {
    message: `P2-1: a first_move line is at most ${FIRST_MOVE_LINE_MAX} characters.`,
  });

/**
 * What the table reads at the first move (DEC-963): the TV's line, its own wording for one hero
 * (`solo`), and the line above the move buttons on the acting group's iPads.
 */
export const firstMoveSchema = z.strictObject({
  line: firstMoveLineSchema,
  solo: firstMoveLineSchema.optional(),
  ipad: firstMoveLineSchema,
});

/** The engine's own setup step; a pack never lists it. */
export const ENGINE_SETUP_STEP_ID = "seals-and-skulls";

/** A physical setup step the pack adds after the engine seals-and-skulls step. */
export const setupStepSchema = z.strictObject({
  id: idSchema,
  label: z.string().min(1).max(200),
});

export const setupStepsSchema = z
  .array(setupStepSchema)
  .max(16)
  .superRefine((steps, ctx) => {
    const ids = steps.map((step) => step.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each setup step id is unique." });
    }
    if (ids.includes(ENGINE_SETUP_STEP_ID)) {
      ctx.addIssue({
        code: "custom",
        message: "P2-1: seals-and-skulls is an engine setup step, not a pack step.",
      });
    }
  });

/** Quest markers and skulls in the physical box (DEC-1008, DEC-1010): the counts must balance. */
export const QUEST_MARKERS_IN_BOX = 3;
export const SKULLS_IN_BOX = 24;

const pieceCountSchema = z.number().int().min(0);
const pieceLineSchema = z.string().min(1).max(200);

/**
 * What the table sets out for this game (DEC-1010, list C). The engine writes the steps from it, so
 * a pack never repeats a count. `extras` are more lines to set out; `box` is what stays in the box.
 */
export const setupManifestSchema = z
  .strictObject({
    markers: z.strictObject({
      placed: z.array(z.strictObject({ space: spaceIdSchema, count: z.number().int().min(1) })),
      held: pieceCountSchema,
    }),
    skulls: z.strictObject({ in_play: pieceCountSchema, spare: pieceCountSchema }),
    extras: z.array(pieceLineSchema).max(6).optional(),
    box: z.array(z.string().min(1).max(60)).max(16),
  })
  .superRefine((setup, ctx) => {
    const markers =
      setup.markers.placed.reduce((sum, row) => sum + row.count, 0) + setup.markers.held;
    if (markers !== QUEST_MARKERS_IN_BOX) {
      ctx.addIssue({
        code: "custom",
        path: ["markers"],
        message: `P2-1: quest markers placed and held add up to ${QUEST_MARKERS_IN_BOX}, not ${markers}.`,
      });
    }
    const spaces = setup.markers.placed.map((row) => row.space);
    if (new Set(spaces).size !== spaces.length) {
      ctx.addIssue({
        code: "custom",
        path: ["markers", "placed"],
        message: "P2-1: each space is listed once in markers.placed.",
      });
    }
    const skulls = setup.skulls.in_play + setup.skulls.spare;
    if (skulls !== SKULLS_IN_BOX) {
      ctx.addIssue({
        code: "custom",
        path: ["skulls"],
        message: `P2-1: skulls in play and spare add up to ${SKULLS_IN_BOX}, not ${skulls} (DEC-1008).`,
      });
    }
  });

/** A pack's setup: the manifest, or the older list of extra steps. */
export const storySetupSchema = z.union([setupStepsSchema, setupManifestSchema]);

export const gameEntrySchema = z.strictObject({
  start: entryPointSchema.optional(),
  end: entryPointSchema.optional(),
});

/** A story's name and spoken line for one seal, in the order they break (DEC-303, Q-C4-10). */
export const sealSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(80),
  /** The voice asset played at that seal's break; checked against the pack's assets. */
  voice: assetIdSchema.optional(),
});

export const sealsSchema = z
  .array(sealSchema)
  .max(8)
  .superRefine((seals, ctx) => {
    if (new Set(seals.map((seal) => seal.id)).size !== seals.length) {
      ctx.addIssue({ code: "custom", message: "P2-1: each seal id is unique." });
    }
  });

/** The campaign fields a story pack (and the runtime pack compiled from it) may carry. */
export const campaignFields = {
  playable: z.boolean().optional(),
  tagline: z.string().min(1).max(200).optional(),
  engine_min: semverSchema.optional(),
  players: playersSchema.optional(),
  day: daySchema.optional(),
  start: storyStartSchema.optional(),
  setup: storySetupSchema.optional(),
  first_move: firstMoveSchema.optional(),
  game: gameEntrySchema.optional(),
  chapters: chaptersSchema.optional(),
  seals: sealsSchema.optional(),
};

export type EntryPoint = z.infer<typeof entryPointSchema>;
export type Chapter = z.infer<typeof chapterSchema>;
export type ChapterQuest = z.infer<typeof chapterQuestSchema>;
export type Seal = z.infer<typeof sealSchema>;
export type SetupStep = z.infer<typeof setupStepSchema>;
export type StoryStart = z.infer<typeof storyStartSchema>;
export type FirstMove = z.infer<typeof firstMoveSchema>;
export type SetupManifest = z.infer<typeof setupManifestSchema>;

/** The parts of a pack-v3 story the campaign Tower unlock lint reads. */
export interface CampaignTowerStory {
  playable?: boolean | undefined;
  tower?: PackTower | undefined;
  chapters?: Array<{ index: number; quests: Array<{ id: string }> }> | undefined;
  /** Top-level pack-v3 quests, by id. */
  quests?: Record<string, unknown> | undefined;
  items?: Array<{ id: string }> | undefined;
}

/**
 * DEC-645 for a pack-v3 story: the Tower unlock names a declared chapter, quest or item. A quest
 * is declared in a chapter or in the pack's top-level `quests`. A story is playable unless it
 * says `playable: false`.
 */
export function campaignTowerUnlockIssues(story: CampaignTowerStory): PackIssue[] {
  const chapters = story.chapters ?? [];
  const topLevel = Object.keys(story.quests ?? {}).map((id) => ({ id }));
  return towerUnlockIssues({
    playable: story.playable ?? true,
    tower: story.tower,
    // Index 0 is never a real chapter (they start at 1), so it only carries the top-level quests.
    chapters: [...chapters, { index: 0, quests: topLevel }],
    items: story.items,
  });
}
