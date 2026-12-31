import { z } from "zod";
import { CAPTION_MAX } from "./assets.ts";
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
import type { PackRoute } from "./route.ts";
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

/** Longest number a `{days}` line has to fit; a side job runs for a few days (DEC-1041). */
const DAYS_SAMPLE = "99";
/** Longest objective, side job or goal: the TV's band has two short lines for each (DEC-1039). */
export const OBJECTIVE_LINE_MAX = 64;
/** What the game writes for `{place}` is the space's name and its side, like "Utar's Barrows (East)". */
const SIDE_SUFFIX = " (North)";

const questLineSchema = z.strictObject({ quest: idSchema, line: assetIdSchema });

/**
 * What the party is told to do next (DEC-1039). Each line names one of the pack's captions.
 * `current` is the required quests in route order, then the Tower; `side` has a line for every
 * detour; the goal changes once, after a required quest; a clue is kept from the quest it came from.
 */
export const packObjectivesSchema = z.strictObject({
  current: z.array(questLineSchema).min(1),
  tower: assetIdSchema,
  side: z.array(questLineSchema).default([]),
  goal: z.strictObject({
    before: assetIdSchema,
    after: assetIdSchema,
    changes_after: idSchema,
  }),
  clues: z.array(questLineSchema).default([]),
  /** The countdown on a side job (DEC-1042): `{days}` left, and its last day. */
  timer: z.strictObject({ days_left: assetIdSchema, last_day: assetIdSchema }),
});
export type PackObjectives = z.infer<typeof packObjectivesSchema>;

/** The piece that marks a quest on the Board (DEC-1040). */
export const QUEST_PIECES = ["quest-marker", "dungeon-token", "foe-token"] as const;
export type QuestPiece = (typeof QUEST_PIECES)[number];

/** Most lines one prompt asks for. Set the table has room for these beside its seal and skulls. */
export const PIECE_LINES_MAX = 3;
const pieceLinesSchema = z.array(assetIdSchema).min(1).max(PIECE_LINES_MAX);

/**
 * Which piece each quest stands as, and when the table is asked for it (DEC-1040, #1385). A quest
 * with `opens_after` stays off the Board until that quest of the same chapter is done. `remove` holds
 * the line for each way a piece comes off; the game fills in `{place}`.
 */
export const packPiecesSchema = z.strictObject({
  quests: z
    .array(
      z.strictObject({
        quest: idSchema,
        piece: z.enum(QUEST_PIECES),
        opens_after: idSchema.optional(),
      }),
    )
    .min(1),
  place: z
    .array(
      z.union([
        z.strictObject({ quest_done: idSchema, lines: pieceLinesSchema }),
        z.strictObject({ chapter: z.number().int().min(2), lines: pieceLinesSchema }),
      ]),
    )
    .default([]),
  remove: z.strictObject({ done: assetIdSchema, expired: assetIdSchema, tower: assetIdSchema }),
});
export type PackPieces = z.infer<typeof packPiecesSchema>;

type LadderChapters = ReadonlyArray<{
  index: number;
  quests: ReadonlyArray<{ id: string; place?: { space: string } | undefined }>;
}>;
export type LadderInput = {
  route?: PackRoute | undefined;
  chapters?: LadderChapters | undefined;
  objectives?: PackObjectives | undefined;
  pieces?: PackPieces | undefined;
};
type LadderIssue = { path: Array<string | number>; message: string };

const repeated = (ids: readonly (string | number)[]) => [
  ...new Set(ids.filter((id, at) => ids.indexOf(id) !== at)),
];

const objectiveIssues = (
  objectives: PackObjectives,
  route: PackRoute,
  chapters: LadderChapters,
): LadderIssue[] => {
  const issues: LadderIssue[] = [];
  const add = (path: Array<string | number>, message: string) =>
    issues.push({ path: ["objectives", ...path], message: `P2-1: ${message}` });
  const current = objectives.current.map((row) => row.quest);
  if (current.join() !== route.required.join()) {
    add(["current"], `current lists the route's required quests in order: ${route.required}.`);
  }
  const detours = route.detours.map((detour) => detour.id);
  const side = objectives.side.map((row) => row.quest);
  if ([...side].sort().join() !== [...detours].sort().join()) {
    add(
      ["side"],
      `side has one line for each of the route's detours: ${detours.join() || "none"}.`,
    );
  }
  const { changes_after: after } = objectives.goal;
  if (!route.required.includes(after)) {
    add(["goal", "changes_after"], `the goal changes after ${after}, which is not required.`);
  }
  const listed = chapters.flatMap((chapter) => chapter.quests.map((quest) => quest.id));
  const clues = objectives.clues.map((row) => row.quest);
  for (const id of repeated(clues)) add(["clues"], `quest ${id} has more than one clue.`);
  for (const id of new Set(clues)) {
    if (!listed.includes(id)) add(["clues"], `a clue names ${id}, which no chapter lists.`);
  }
  return issues;
};

const pieceIssues = (
  pieces: PackPieces,
  route: PackRoute,
  chapters: LadderChapters,
): LadderIssue[] => {
  const issues: LadderIssue[] = [];
  const add = (path: Array<string | number>, message: string) =>
    issues.push({ path: ["pieces", ...path], message: `P2-1: ${message}` });
  const chapterOf = new Map(
    chapters.flatMap((chapter) => chapter.quests.map((quest) => [quest.id, chapter.index])),
  );
  const named = pieces.quests.map((row) => row.quest);
  for (const id of repeated(named)) add(["quests"], `quest ${id} is listed more than once.`);
  for (const id of new Set(named)) {
    if (!chapterOf.has(id)) add(["quests"], `${id} has a piece, and no chapter lists it.`);
  }
  for (const quest of chapters.flatMap((chapter) => chapter.quests)) {
    if (quest.place && !named.includes(quest.id)) {
      add(["quests"], `quest ${quest.id} stands on the Board, so it needs a piece.`);
    }
  }
  const prompted = pieces.place.flatMap((row) => ("quest_done" in row ? [row.quest_done] : []));
  const set = pieces.place.flatMap((row) => ("chapter" in row ? [row.chapter] : []));
  for (const id of repeated([...prompted, ...set])) {
    add(["place"], `${id} asks for pieces more than once.`);
  }
  for (const [at, { quest, opens_after: after }] of pieces.quests.entries()) {
    if (after === undefined) continue;
    const path = ["quests", at, "opens_after"];
    // Only a required quest may wait inside its chapter: a detour opens with its chapter (DEC-1040).
    if (
      route.required.indexOf(after) < 0 ||
      route.required.indexOf(quest) <= route.required.indexOf(after) ||
      chapterOf.get(after) !== chapterOf.get(quest)
    ) {
      add(path, `${quest} opens after ${after}: both are required, of one chapter, in that order.`);
    }
    if (!prompted.includes(after)) {
      add(path, `${quest} opens after ${after}, and place never asks for its piece then.`);
    }
  }
  const opens = pieces.quests.map((row) => row.opens_after);
  for (const id of new Set(prompted)) {
    if (!opens.includes(id)) add(["place"], `${id} asks for pieces, and no quest opens after it.`);
  }
  const first = Math.min(...chapters.map((chapter) => chapter.index));
  for (const { index } of chapters) {
    if (index !== first && !set.includes(index)) {
      add(["place"], `chapter ${index} never asks the table for its pieces.`);
    }
  }
  for (const index of new Set(set)) {
    if (index === first || !chapters.some((chapter) => chapter.index === index)) {
      add(["place"], `chapter ${index} is not a chapter after the first.`);
    }
  }
  return issues;
};

/**
 * A side job's timer shows in the objective band, and what a miss costs is asked for in the prompt
 * that takes its piece off (DEC-1042). Without them a job would run out where nobody sees it.
 */
const timerIssues = ({ route, objectives, pieces }: LadderInput): LadderIssue[] =>
  (route?.detours ?? []).flatMap(({ id, days, miss }, at) => {
    const add = (field: "days" | "miss", needs: string) => ({
      path: ["route", "detours", at, field],
      message: `P2-1: ${id} has ${field}, which needs the pack's ${needs}.`,
    });
    return [
      ...(days !== undefined && !(objectives && pieces)
        ? [add("days", "objectives and pieces")]
        : []),
      ...(miss !== undefined && !pieces ? [add("miss", "pieces")] : []),
    ];
  });

/** What is wrong with a pack's objectives and pieces, both of which go by its route (DEC-1039). */
export const ladderIssues = (pack: LadderInput): LadderIssue[] => {
  const { route, objectives, pieces } = pack;
  const chapters = pack.chapters ?? [];
  if (!route) {
    return (["objectives", "pieces"] as const)
      .filter((field) => pack[field] !== undefined)
      .map((field) => ({ path: [field], message: `P2-1: ${field} needs the pack's own route.` }));
  }
  return [
    ...(objectives ? objectiveIssues(objectives, route, chapters) : []),
    ...(pieces ? pieceIssues(pieces, route, chapters) : []),
    ...timerIssues(pack),
  ];
};

/** The objectives and pieces check as the source and runtime schemas run it. */
export const checkLadder = (pack: LadderInput, ctx: z.RefinementCtx): void => {
  for (const { path, message } of ladderIssues(pack)) {
    ctx.addIssue({ code: "custom", path, message });
  }
};

/** A caption the pack names, the blank its words must hold, and whether the TV's band shows it. */
export type LadderLine = {
  path: Array<string | number>;
  line: string;
  blank?: "{days}" | "{place}";
  band?: boolean;
};

/** Every caption the objectives, the pieces and the side jobs' costs name. */
export const ladderLines = (
  pack: Pick<LadderInput, "route" | "objectives" | "pieces">,
): LadderLine[] => {
  const { route, objectives, pieces } = pack;
  const rows = (field: "current" | "side" | "clues") =>
    (objectives?.[field] ?? []).map(({ line }, at) => ({
      path: ["objectives", field, at, "line"],
      line,
      band: field !== "clues",
    }));
  return [
    ...rows("current"),
    ...rows("side"),
    ...rows("clues"),
    ...(objectives
      ? [
          { path: ["objectives", "tower"], line: objectives.tower, band: true },
          ...(["before", "after"] as const).map((when) => ({
            path: ["objectives", "goal", when],
            line: objectives.goal[when],
            band: true,
          })),
          {
            path: ["objectives", "timer", "days_left"],
            line: objectives.timer.days_left,
            blank: "{days}" as const,
            band: true,
          },
          {
            path: ["objectives", "timer", "last_day"],
            line: objectives.timer.last_day,
            band: true,
          },
        ]
      : []),
    ...(pieces
      ? [
          ...pieces.place.flatMap((row, at) =>
            row.lines.map((line, index) => ({
              path: ["pieces", "place", at, "lines", index],
              line,
            })),
          ),
          ...(["done", "expired", "tower"] as const).map((way) => ({
            path: ["pieces", "remove", way],
            line: pieces.remove[way],
            blank: "{place}" as const,
          })),
        ]
      : []),
    ...(route?.detours ?? []).flatMap(({ miss }, at) =>
      miss ? [{ path: ["route", "detours", at, "miss", "line"], line: miss.line }] : [],
    ),
  ];
};

/** What is wrong with a line's words, or null: its blank is missing, or it is too long once filled. */
export const ladderLineFault = (
  text: string,
  { blank, band }: Pick<LadderLine, "blank" | "band">,
  spaceNames: readonly string[],
): string | null => {
  if (blank !== undefined && !text.includes(blank)) return `has no ${blank}`;
  const longest = spaceNames.reduce((a, b) => ([...b].length > [...a].length ? b : a), "");
  const filled = text
    .replaceAll("{days}", blank === "{days}" ? DAYS_SAMPLE : "{days}")
    .replaceAll("{place}", blank === "{place}" ? longest + SIDE_SUFFIX : "{place}");
  if (/[{}]/.test(filled)) return "has a blank the game does not fill";
  const max = band ? OBJECTIVE_LINE_MAX : CAPTION_MAX;
  const length = [...filled].length;
  if (length <= max) return null;
  const why = blank ? ` once ${blank} is filled in` : "";
  return `is ${length} characters${why}; at most ${max}${band ? " fit the objective band" : ""}`;
};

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
  /** The objective band and what the party knows (DEC-1039). `checkLadder` holds the rules. */
  objectives: packObjectivesSchema.optional(),
  /** The Board piece of each quest, and its prompts (DEC-1040, #1385). */
  pieces: packPiecesSchema.optional(),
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
