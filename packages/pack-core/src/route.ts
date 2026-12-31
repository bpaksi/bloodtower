import { z } from "zod";
import { assetIdSchema, idSchema, spaceIdSchema } from "./ids.ts";

/**
 * The route through a story's chapters (DEC-967, DEC-968): which quests a chapter's exit and the
 * Tower's unlock wait for, and which are optional detours the party may skip. A pack names its own
 * (DEC-1043). A Ruined Keep pack from before that is recognised by its six quests.
 */
export type StoryRoute = {
  /** Quests a chapter's exit waits for, by chapter index. A detour is never in the list. */
  required: Record<number, string[]>;
  /** Optional quests: open from their chapter on, closed for good at the first Tower entry. */
  detours: StoryDetour[];
  /** The quest whose completion unlocks the Tower (the finale chapter's required quest). */
  unlockQuest: string;
  /**
   * The quest whose completion starts the Warden roaming the Board (DEC-791, DEC-1036). Null: the
   * pack's own route has no such quest. Absent: a save from before the field (#1161).
   */
  wardenRoamsAfter?: string | null;
};

/** Where a missed job's skull goes (DEC-1042): in with the night's skulls, or on a building's space. */
export const MISS_TOWER = "tower";

export type StoryDetour = {
  id: string;
  chapter: number;
  /** The days it stays open, counted from its chapter's first (DEC-1042). Absent: no timer. */
  days?: number;
  /** What missing it costs. The loader puts the caption's words in `line`. Absent: nothing. */
  miss?: { line: string; skull: string };
};

/** The route with no timer and no cost on any side job. */
export const untimedRoute = (route: StoryRoute): StoryRoute => ({
  ...route,
  detours: route.detours.map(({ id, chapter }) => ({ id, chapter })),
});

/** A story pack's own route (DEC-1043). A quest's chapter is the chapter that lists it. */
export const packRouteSchema = z.strictObject({
  required: z.array(idSchema).min(1),
  detours: z
    .array(
      z.strictObject({
        id: idSchema,
        /** The required quest, of an earlier chapter, that opens this one (DEC-1040). */
        unlocks_after: idSchema.optional(),
        /** Days on the Board before the job is missed (DEC-1042). */
        days: z.number().int().min(1).max(99).optional(),
        /** The caption that says what a miss costs, and where its 1 skull goes. */
        miss: z
          .strictObject({
            line: assetIdSchema,
            skull: z.union([z.literal(MISS_TOWER), spaceIdSchema]),
          })
          .optional(),
      }),
    )
    .default([]),
  unlock_quest: idSchema,
  warden_roams_after: idSchema.optional(),
});
export type PackRoute = z.infer<typeof packRouteSchema>;

type RouteChapters = ReadonlyArray<{ index: number; quests: ReadonlyArray<{ id: string }> }>;

const repeated = (ids: readonly string[]): string[] => [
  ...new Set(ids.filter((id, at) => ids.indexOf(id) !== at)),
];

/**
 * What is wrong with a pack's route. The source and the runtime schema both ask, so a manifest made
 * by hand cannot get past it. A detour's `unlocks_after` is of an earlier chapter because tokens go
 * down only as a chapter opens (Set the table): a quest opened mid-chapter would never reach the Board.
 */
export const routeIssues = (
  route: PackRoute,
  chapters: RouteChapters,
): Array<{ path: Array<string | number>; message: string }> => {
  const issues: Array<{ path: Array<string | number>; message: string }> = [];
  const add = (path: Array<string | number>, message: string) =>
    issues.push({ path: ["route", ...path], message: `P2-1: ${message}` });
  const listed = chapters.flatMap((chapter) => chapter.quests.map((quest) => quest.id));
  const chapterOf = new Map(
    chapters.flatMap((chapter) => chapter.quests.map((quest) => [quest.id, chapter.index])),
  );
  const last = Math.max(...chapters.map((chapter) => chapter.index));
  const named = [...route.required, ...route.detours.map((detour) => detour.id)];
  for (const id of repeated(listed)) add([], `quest ${id} is in the chapters more than once.`);
  for (const id of repeated(named)) add([], `quest ${id} is in the route more than once.`);
  for (const id of new Set(named)) {
    if (!chapterOf.has(id)) add([], `the route names ${id}, which no chapter lists.`);
  }
  for (const id of new Set(listed)) {
    if (!named.includes(id)) add([], `quest ${id} is neither required nor a detour.`);
  }
  const required = (id: string) => route.required.includes(id);
  for (const chapter of chapters) {
    if (!chapter.quests.some((quest) => required(quest.id))) {
      add(["required"], `chapter ${chapter.index} has no required quest, so it could not end.`);
    }
  }
  const finale = route.required.filter((id) => chapterOf.get(id) === last);
  if (finale.length !== 1 || finale[0] !== route.unlock_quest) {
    add(
      ["unlock_quest"],
      `the last chapter's one required quest is ${route.unlock_quest}, the unlock_quest.`,
    );
  }
  const before = (id: string, chapter: number) =>
    required(id) && (chapterOf.get(id) ?? Number.POSITIVE_INFINITY) < chapter;
  const roams = route.warden_roams_after;
  if (roams !== undefined && !before(roams, last)) {
    add(["warden_roams_after"], `${roams} is not a required quest of a chapter before the last.`);
  }
  for (const [at, { id, unlocks_after: after }] of route.detours.entries()) {
    if (after !== undefined && !before(after, chapterOf.get(id) ?? Number.NEGATIVE_INFINITY)) {
      add(
        ["detours", at, "unlocks_after"],
        `${id} unlocks after ${after}, which is not a required quest of an earlier chapter.`,
      );
    }
  }
  return issues;
};

/** The route check as the pack schemas run it. A route needs chapters to go through. */
export const checkRoute = (
  pack: { route?: PackRoute | undefined; chapters?: RouteChapters | undefined },
  ctx: z.RefinementCtx,
): void => {
  if (!pack.route) return;
  for (const { path, message } of routeIssues(pack.route, pack.chapters ?? [])) {
    ctx.addIssue({ code: "custom", path, message });
  }
};

/** A checked pack route as the engine reads it. */
export const routeFromPack = (route: PackRoute, chapters: RouteChapters): StoryRoute => {
  const inRoute = (ids: readonly string[]) =>
    chapters.map((chapter) => ({
      index: chapter.index,
      ids: ids.filter((id) => chapter.quests.some((quest) => quest.id === id)),
    }));
  return {
    required: Object.fromEntries(inRoute(route.required).map(({ index, ids }) => [index, ids])),
    detours: route.detours.flatMap(({ id, days, miss }) =>
      inRoute([id]).flatMap(({ index, ids }) =>
        ids.length > 0
          ? [{ id, chapter: index, ...(days ? { days } : {}), ...(miss ? { miss } : {}) }]
          : [],
      ),
    ),
    unlockQuest: route.unlock_quest,
    wardenRoamsAfter: route.warden_roams_after ?? null,
  };
};

/** DEC-967, DEC-1036: Herald and Ambush, Barrow with Shrine optional, Lock with Last Stand optional. */
export const RUINED_KEEP_ROUTE: StoryRoute = {
  required: { 1: ["herald", "ambush"], 2: ["barrow"], 3: ["lock"] },
  detours: [
    { id: "shrine", chapter: 2 },
    { id: "last-stand", chapter: 3 },
  ],
  unlockQuest: "lock",
  wardenRoamsAfter: "barrow",
};

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id));

/** The route of an older pack whose chapters are The Ruined Keep's, else null (every other story). */
export const storyRouteOf = (
  chapters: ReadonlyArray<{ index: number; quests: ReadonlyArray<{ id: string }> }>,
): StoryRoute | null => {
  const route = RUINED_KEEP_ROUTE;
  const ids = (index: number) => chapters.find((c) => c.index === index)?.quests.map((q) => q.id);
  const expected: Record<number, string[]> = {
    1: route.required[1] ?? [],
    2: [...(route.required[2] ?? []), "shrine"],
    3: [...(route.required[3] ?? []), "last-stand"],
  };
  if (chapters.length !== 3) return null;
  for (const [index, quests] of Object.entries(expected)) {
    const found = ids(Number(index));
    if (!found || !sameSet(found, quests)) return null;
  }
  return route;
};
