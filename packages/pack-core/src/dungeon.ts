import { z } from "zod";
import { CAPTION_MAX } from "./assets.ts";
import {
  addCounterEffectSchema,
  clearFlagEffectSchema,
  openLeadEffectSchema,
  setFlagEffectSchema,
} from "./effects.ts";
import { assetIdSchema, idSchema, type questTypeIdSchema } from "./ids.ts";
import { TOWER_SIDES } from "./tower-piece.ts";

/*
 * What a story says about one dungeon quest (MEC-026 to MEC-031), discriminated by the quest type.
 * Every block is optional on a quest, and so is its `effects`: what the story remembers when a
 * visit ends one way or another.
 */

/** The story effects a dungeon outcome may run. Narration and tokens are not outcome effects. */
export const dungeonEffectSchema = z.discriminatedUnion("kind", [
  setFlagEffectSchema,
  clearFlagEffectSchema,
  addCounterEffectSchema,
  openLeadEffectSchema,
]);
export type DungeonEffect = z.infer<typeof dungeonEffectSchema>;

const effectList = z.array(dungeonEffectSchema).min(1).max(8);

/** How a dungeon visit ends. `left` and `failed` may happen on more than one visit. */
export const DUNGEON_OUTCOMES = ["done", "left", "failed"] as const;
export type DungeonOutcome = (typeof DUNGEON_OUTCOMES)[number];

export const dungeonEffectsSchema = z.strictObject({
  done: effectList.optional(),
  left: effectList.optional(),
  failed: effectList.optional(),
});
export type DungeonEffects = z.infer<typeof dungeonEffectsSchema>;

/** A line the TV shows, within a caption's limit (DEC-576). */
const line = z
  .string()
  .min(1)
  .refine((text) => [...text].length <= CAPTION_MAX, {
    message: `P2-1: a dungeon line is at most ${CAPTION_MAX} characters (DEC-576).`,
  });
const label = z.string().min(1).max(60);
const gold = z.number().int().min(1).max(999);

const distinct = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;

type Ctx = z.RefinementCtx;
const fail = (ctx: Ctx, path: Array<string | number>, message: string): void => {
  ctx.addIssue({ code: "custom", path, message: `P2-1: ${message}` });
};

/**
 * A Tomb's own words on the TV (DEC-1043). In a pack each is the id of a caption asset, so the words
 * are edited in one place; the loader puts the caption's text in its place for the game. One left
 * out reads as the game's own words.
 */
const tombSkinSchema = z.strictObject({
  title: assetIdSchema.optional(),
  /** The first room, before anything is chosen. */
  descent: assetIdSchema.optional(),
  /** At the guardian's door. */
  threshold: assetIdSchema.optional(),
  exit: assetIdSchema.optional(),
  /** Under the item the guardian leaves. */
  item: assetIdSchema.optional(),
});
export type TombSkin = z.infer<typeof tombSkinSchema>;

/** MEC-026, with the empty-room discoveries of DEC-1048. */
const tombSchema = z.strictObject({
  type: z.literal("tomb"),
  /** Absent: standard. A short one has 4 or 5 rooms (DEC-1040). */
  length: z.enum(["short", "standard"]).optional(),
  skin: tombSkinSchema.optional(),
  discoveries: z
    .array(z.strictObject({ caption: line, flag: idSchema.optional() }))
    .min(1)
    .max(24)
    .optional(),
  effects: dungeonEffectsSchema.optional(),
});

/** MEC-027. */
const caveSchema = z.strictObject({
  type: z.literal("cave"),
  behavior: z.enum(["predator", "territorial"]),
  length: z.enum(["short", "standard", "long"]).optional(),
  /** A Beast foe in place of the quest's foe. */
  foe: idSchema.optional(),
  effects: dungeonEffectsSchema.optional(),
});

const campChoiceSchema = z.strictObject({
  id: idSchema,
  label,
  price: z.union([z.strictObject({ gold }), z.strictObject({ item: idSchema })]).optional(),
  temper: z.number().int().min(-6).max(6),
  /** Rolls the haggle die for the discount (DEC-760). */
  haggle: z.boolean().optional(),
  once: z.boolean().optional(),
  gives: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("prize") }),
    z.strictObject({ kind: z.literal("item"), item: idSchema }),
    z.strictObject({ kind: z.literal("flag"), flag: idSchema }),
    z.strictObject({ kind: z.literal("goods"), goods: idSchema }),
  ]),
});

/** MEC-028. */
const encampmentSchema = z
  .strictObject({
    type: z.literal("encampment"),
    /** The story's own choices; without them the engine words Buy and Haggle hard. */
    choices: z.array(campChoiceSchema).min(2).max(3).optional(),
    full_temper: z.enum(["fight", "flee"]),
    /** The flag that records the warning a fleeing camp carries. */
    flee_flag: idSchema.optional(),
    effects: dungeonEffectsSchema.optional(),
  })
  .superRefine((camp, ctx) => {
    if (camp.flee_flag !== undefined && camp.full_temper !== "flee") {
      fail(ctx, ["flee_flag"], "a flee_flag needs full_temper flee.");
    }
    if (!camp.choices) return;
    if (!distinct(camp.choices.map((choice) => choice.id))) {
      fail(ctx, ["choices"], "each camp choice id is unique.");
    }
    if (!camp.choices.some((choice) => choice.gives.kind === "prize")) {
      fail(ctx, ["choices"], "one camp choice gives the prize, so the camp can be finished.");
    }
  });

/** The fortress's Main Gate, where every assault starts. It is not a position. */
export const FORTRESS_GATE = "gate";

const fortressPositionSchema = z.strictObject({
  id: idSchema,
  role: z.enum(["keep", "watchtower", "barracks", "armory", "infirmary", "gatehouse"]),
  /** The positions, or `gate`, that a wall or path joins this one to. A join runs both ways. */
  joins: z.array(idSchema).min(1),
  key: z.union([z.strictObject({ flag: idSchema }), z.strictObject({ item: idSchema })]).optional(),
  /** The one path a standing Gatehouse keeps shut. */
  shuts: z.strictObject({ from: idSchema, to: idSchema }).optional(),
});
type FortressPosition = z.infer<typeof fortressPositionSchema>;

const joined = (positions: FortressPosition[], a: string, b: string): boolean =>
  positions.some((p) => (p.id === a && p.joins.includes(b)) || (p.id === b && p.joins.includes(a)));

/** Every place reachable from the gate, with the `shut` path left out. */
const reachable = (
  positions: FortressPosition[],
  shut?: { from: string; to: string },
): Set<string> => {
  const seen = new Set<string>([FORTRESS_GATE]);
  // A Set walks the entries added while it runs, so this is the queue.
  for (const at of seen) {
    for (const next of [FORTRESS_GATE, ...positions.map((p) => p.id)]) {
      const blocked =
        shut && ((shut.from === at && shut.to === next) || (shut.from === next && shut.to === at));
      if (!blocked && joined(positions, at, next)) seen.add(next);
    }
  }
  return seen;
};

/** MEC-029. */
const fortressSchema = z
  .strictObject({
    type: z.literal("fortress"),
    positions: z.array(fortressPositionSchema).min(3).max(5),
    /** A named commander in place of the quest's foe one level up. */
    commander: idSchema.optional(),
    effects: dungeonEffectsSchema.optional(),
  })
  .superRefine((fort, ctx) => {
    const ids = fort.positions.map((p) => p.id);
    if (!distinct(ids) || ids.includes(FORTRESS_GATE)) {
      fail(ctx, ["positions"], "each position id is unique and none is called gate.");
    }
    const known = new Set([...ids, FORTRESS_GATE]);
    if (fort.positions.filter((p) => p.role === "keep").length !== 1) {
      fail(ctx, ["positions"], "a fortress has exactly one keep.");
    }
    for (const [index, position] of fort.positions.entries()) {
      for (const join of position.joins) {
        if (!known.has(join) || join === position.id) {
          fail(ctx, ["positions", index, "joins"], `${position.id} joins unknown ${join}.`);
        }
      }
      if (position.role === "keep" && position.key) {
        fail(ctx, ["positions", index, "key"], "a key never neutralizes the keep.");
      }
      if ((position.role === "gatehouse") !== (position.shuts !== undefined)) {
        fail(
          ctx,
          ["positions", index, "shuts"],
          "a gatehouse, and only a gatehouse, shuts a path.",
        );
      }
      if (position.shuts && !joined(fort.positions, position.shuts.from, position.shuts.to)) {
        fail(ctx, ["positions", index, "shuts"], "the shut path is not one of the joins.");
      }
    }
    const open = reachable(fort.positions);
    if (ids.some((id) => !open.has(id))) {
      fail(ctx, ["positions"], "every position is joined to the gate.");
    }
    for (const position of fort.positions) {
      if (position.shuts && !reachable(fort.positions, position.shuts).has(position.id)) {
        fail(ctx, ["positions"], `${position.id} cannot be reached past the path it shuts.`);
      }
    }
  });

const dialClueSchema = z.strictObject({
  text: line,
  /** Which of the three dials, from 0, and the symbols the clue leaves it. */
  dial: z.number().int().min(0).max(2),
  allows: z.array(idSchema).min(1),
});

const dialsSchema = z.strictObject({
  kind: z.literal("dials"),
  dials: z
    .array(z.strictObject({ symbols: z.array(idSchema).min(2).max(8), answer: idSchema }))
    .length(3),
  clues: z.array(dialClueSchema).min(1),
  extra_clue: dialClueSchema.optional(),
});

const deductionClueSchema = z.strictObject({
  text: line,
  rules_out: z.array(idSchema).min(1),
});

const deductionSchema = z.strictObject({
  kind: z.literal("deduction"),
  candidates: z
    .array(z.strictObject({ id: idSchema, name: label }))
    .min(2)
    .max(6),
  answer: idSchema,
  clues: z.array(deductionClueSchema).min(1),
  extra_clue: deductionClueSchema.optional(),
});

/** The two v1 puzzles (DEC-1047). */
const puzzleSchema = z.discriminatedUnion("kind", [dialsSchema, deductionSchema]);

const drumSide = z.enum(TOWER_SIDES);

/** MEC-030. */
const ruinsSchema = z
  .strictObject({
    type: z.literal("ruins"),
    /** The points of interest. The engine places the clues and hazards among them by seed. */
    points: z
      .array(z.strictObject({ id: idSchema, name: label }))
      .min(3)
      .max(5),
    puzzle: puzzleSchema,
    /** Where the drums turn for Wake the vault. A drum left out stays where it is. */
    drum: z
      .strictObject({
        top: drumSide.optional(),
        middle: drumSide.optional(),
        bottom: drumSide.optional(),
      })
      .refine((drum) => drum.top ?? drum.middle ?? drum.bottom, {
        message: "P2-1: drum names at least one drum.",
      })
      .optional(),
    effects: dungeonEffectsSchema.optional(),
  })
  .superRefine((ruins, ctx) => {
    if (!distinct(ruins.points.map((point) => point.id))) {
      fail(ctx, ["points"], "each point id is unique.");
    }
    const { puzzle } = ruins;
    if (puzzle.clues.length > ruins.points.length) {
      fail(ctx, ["puzzle", "clues"], "there are more clues than points of interest to hold them.");
    }
    if (puzzle.kind === "dials") {
      const clues = [...puzzle.clues, ...(puzzle.extra_clue ? [puzzle.extra_clue] : [])];
      for (const clue of clues) {
        const dial = puzzle.dials[clue.dial];
        if (!dial) continue;
        if (!clue.allows.includes(dial.answer)) {
          fail(ctx, ["puzzle", "clues"], `a clue for dial ${clue.dial} rules out its answer.`);
        }
        if (clue.allows.some((symbol) => !dial.symbols.includes(symbol))) {
          fail(ctx, ["puzzle", "clues"], `a clue for dial ${clue.dial} names an unknown symbol.`);
        }
      }
      for (const [index, dial] of puzzle.dials.entries()) {
        if (!distinct(dial.symbols) || !dial.symbols.includes(dial.answer)) {
          fail(ctx, ["puzzle", "dials", index], "symbols are unique and hold the answer.");
        }
        const left = dial.symbols.filter((symbol) =>
          puzzle.clues.every((clue) => clue.dial !== index || clue.allows.includes(symbol)),
        );
        if (left.length !== 1) {
          fail(
            ctx,
            ["puzzle", "clues"],
            `the point clues leave dial ${index} ${left.length} ways.`,
          );
        }
      }
      return;
    }
    const names = puzzle.candidates.map((candidate) => candidate.id);
    if (!distinct(names) || !names.includes(puzzle.answer)) {
      fail(ctx, ["puzzle", "candidates"], "candidate ids are unique and hold the answer.");
    }
    const clues = [...puzzle.clues, ...(puzzle.extra_clue ? [puzzle.extra_clue] : [])];
    for (const id of clues.flatMap((clue) => clue.rules_out)) {
      if (!names.includes(id) || id === puzzle.answer) {
        fail(ctx, ["puzzle", "clues"], `a clue rules out ${id}, the answer or no candidate.`);
      }
    }
    const left = names.filter((id) => puzzle.clues.every((clue) => !clue.rules_out.includes(id)));
    if (left.length !== 1) {
      fail(ctx, ["puzzle", "clues"], `the point clues leave ${left.length} answers, not one.`);
    }
  });

const altarSchema = z.strictObject({
  id: idSchema,
  name: label,
  offering: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("gold"), amount: gold }),
    z.strictObject({ kind: z.literal("hp"), amount: z.number().int().min(1).max(20) }),
    z.strictObject({ kind: z.literal("corruption") }),
    z.strictObject({ kind: z.literal("item"), item: idSchema }),
    z.strictObject({ kind: z.literal("oath"), flag: idSchema }),
  ]),
  blessing: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("gold"), amount: gold }),
    z.strictObject({ kind: z.literal("heal-full") }),
    z.strictObject({ kind: z.literal("item"), item: idSchema }),
  ]),
  flag: idSchema,
  /** Lighting one closes the other. */
  rival: idSchema.optional(),
  /** What Magic shows before the group offers. */
  hidden: line.optional(),
});
type Altar = z.infer<typeof altarSchema>;

/** The offerings a party can always make (DEC-088): gold, hit points and an oath. */
const SURE_OFFERINGS = new Set(["gold", "hp", "oath"]);

/** Whether the limit can still be lit, whatever was offered first. */
const neverLocks = (altars: Altar[], limit: number): boolean => {
  const rivals = (a: Altar, b: Altar): boolean => a.rival === b.id || b.rival === a.id;
  const open = (lit: Altar[]): Altar[] =>
    altars.filter((a) => !lit.includes(a) && !lit.some((b) => rivals(a, b)));
  const sure = (lit: Altar[]): boolean =>
    lit.length >= limit ||
    open(lit)
      .filter((a) => SURE_OFFERINGS.has(a.offering.kind))
      .some((a) => sure([...lit, a]));
  const every = (lit: Altar[]): boolean =>
    lit.length >= limit || (sure(lit) && open(lit).every((a) => every([...lit, a])));
  return every([]);
};

/** MEC-031. A shrine has no battle and no offering fells a hero, so it has no `failed`. */
const shrineSchema = z
  .strictObject({
    type: z.literal("shrine"),
    /** How many flames finish it. */
    flames: z.number().int().min(1).max(3).default(2),
    altars: z.array(altarSchema).length(3),
    effects: dungeonEffectsSchema.omit({ failed: true }).optional(),
  })
  .superRefine((shrine, ctx) => {
    const ids = shrine.altars.map((altar) => altar.id);
    if (!distinct(ids)) fail(ctx, ["altars"], "each altar id is unique.");
    for (const [index, altar] of shrine.altars.entries()) {
      if (altar.rival !== undefined && (altar.rival === altar.id || !ids.includes(altar.rival))) {
        fail(ctx, ["altars", index, "rival"], `${altar.id} names no other altar as rival.`);
      }
    }
    if (!neverLocks(shrine.altars, shrine.flames)) {
      fail(
        ctx,
        ["altars"],
        "gold, hit-point or oath offerings must always reach the flames, whatever is lit first.",
      );
    }
  });

export const dungeonSchema = z.discriminatedUnion("type", [
  tombSchema,
  caveSchema,
  encampmentSchema,
  fortressSchema,
  ruinsSchema,
  shrineSchema,
]);
export type DungeonConfig = z.infer<typeof dungeonSchema>;
export type DungeonType = z.infer<typeof questTypeIdSchema>;

/** Every story flag a dungeon block can write, for the flag coverage lint (P2-3). */
export function dungeonFlagWrites(dungeon: DungeonConfig): string[] {
  const effects: DungeonEffects = dungeon.effects ?? {};
  const flags = DUNGEON_OUTCOMES.flatMap((outcome) => effects[outcome] ?? []).flatMap((effect) =>
    effect.kind === "set-flag" || effect.kind === "clear-flag" ? [effect.flag] : [],
  );
  if (dungeon.type === "tomb") {
    for (const found of dungeon.discoveries ?? []) if (found.flag) flags.push(found.flag);
  } else if (dungeon.type === "encampment") {
    if (dungeon.flee_flag) flags.push(dungeon.flee_flag);
    for (const { gives } of dungeon.choices ?? []) {
      if (gives.kind === "flag") flags.push(gives.flag);
    }
  } else if (dungeon.type === "shrine") {
    for (const altar of dungeon.altars) {
      flags.push(altar.flag);
      if (altar.offering.kind === "oath") flags.push(altar.offering.flag);
    }
  }
  return flags;
}

/** The story flags a dungeon block reads: a fortress key. */
export function dungeonFlagReads(dungeon: DungeonConfig): string[] {
  if (dungeon.type !== "fortress") return [];
  return dungeon.positions.flatMap((p) => (p.key && "flag" in p.key ? [p.key.flag] : []));
}

/** The caption assets a Tomb's skin names, by field. */
export const tombSkinRefs = (dungeon: DungeonConfig): Array<[keyof TombSkin, string]> =>
  dungeon.type === "tomb"
    ? (Object.entries(dungeon.skin ?? {}) as Array<[keyof TombSkin, string]>)
    : [];

/** Every item a dungeon block names, with the path to it inside the block. */
export function dungeonItemRefs(dungeon: DungeonConfig): Array<{ path: string; item: string }> {
  const refs: Array<{ path: string; item: string }> = [];
  if (dungeon.type === "encampment") {
    for (const [i, choice] of (dungeon.choices ?? []).entries()) {
      if (choice.price && "item" in choice.price) {
        refs.push({ path: `choices.${i}.price.item`, item: choice.price.item });
      }
      if (choice.gives.kind === "item") {
        refs.push({ path: `choices.${i}.gives.item`, item: choice.gives.item });
      }
    }
  } else if (dungeon.type === "fortress") {
    for (const [i, position] of dungeon.positions.entries()) {
      if (position.key && "item" in position.key) {
        refs.push({ path: `positions.${i}.key.item`, item: position.key.item });
      }
    }
  } else if (dungeon.type === "shrine") {
    for (const [i, altar] of dungeon.altars.entries()) {
      if (altar.offering.kind === "item") {
        refs.push({ path: `altars.${i}.offering.item`, item: altar.offering.item });
      }
      if (altar.blessing.kind === "item") {
        refs.push({ path: `altars.${i}.blessing.item`, item: altar.blessing.item });
      }
    }
  }
  return refs;
}
