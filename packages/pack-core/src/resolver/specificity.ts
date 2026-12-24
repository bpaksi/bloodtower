import { type SelectablePool, selectFromPool } from "./pool.ts";

/** Scope dimensions a binding can name. `chapter` and `first_visit` are state guards instead. */
export type BindingScope = Partial<
  Record<
    | "space"
    | "building_type"
    | "kingdom"
    | "terrain"
    | "quest"
    | "quest_type"
    | "character"
    | "boss"
    | "mood"
    | "phase",
    string
  >
>;

/** State a binding needs before it applies. */
export type BindingGuard = {
  first_visit?: boolean;
  chapter?: string;
  flag?: string;
};

export type BeatBinding = {
  /** Unique within its pack layer; names the pool, so its draws are its own. */
  readonly id: string;
  readonly beat: string;
  readonly scope: BindingScope;
  readonly guard?: BindingGuard | undefined;
  readonly pool: SelectablePool;
};

/** What the engine knows when it fires a beat. */
export type BeatContext = BindingScope & {
  first_visit?: boolean;
  chapter?: string;
  flags?: readonly string[];
  /** The heroes' first arrival, as day 1 opens. The opening already told it, so the TV shows it silent. */
  game_start?: boolean;
};

export type BeatLayers = {
  readonly story: readonly BeatBinding[];
  readonly base: readonly BeatBinding[];
};

export type BeatLayerName = "story" | "base";

export type BeatCandidate = {
  readonly layer: BeatLayerName;
  /** Lower is more specific. */
  readonly tier: number;
  readonly binding: BeatBinding;
};

export type BeatResolution = BeatCandidate & {
  /** The drawn ref; `undefined` when the pool is empty. */
  readonly ref: string | undefined;
};

const SCOPE_KEYS = [
  "space",
  "building_type",
  "kingdom",
  "terrain",
  "quest",
  "quest_type",
  "character",
  "boss",
  "mood",
  "phase",
] as const;

const has = (scope: BindingScope, key: (typeof SCOPE_KEYS)[number]): boolean =>
  Object.hasOwn(scope, key) && scope[key] !== undefined;

/**
 * The ladder: a named subject (space, quest, boss, character) first; then a type
 * (building_type, quest_type) with kingdom and terrain; then kingdom/terrain alone; then global.
 */
export function tierOf(scope: BindingScope): number {
  if (has(scope, "space") || has(scope, "quest") || has(scope, "boss") || has(scope, "character")) {
    return 0;
  }
  const k = has(scope, "kingdom");
  const t = has(scope, "terrain");
  if (has(scope, "building_type") || has(scope, "quest_type")) {
    if (k && t) return 1;
    if (k) return 2;
    if (t) return 3;
    return 4;
  }
  if (k && t) return 5;
  if (k) return 6;
  if (t) return 7;
  return 8;
}

function scopeMatches(scope: BindingScope, ctx: BeatContext): boolean {
  for (const key of SCOPE_KEYS) {
    if (!has(scope, key)) continue;
    if (!Object.hasOwn(ctx, key) || ctx[key] !== scope[key]) return false;
  }
  return true;
}

function guardMatches(guard: BindingGuard | undefined, ctx: BeatContext): boolean {
  if (guard === undefined) return true;
  if (guard.first_visit !== undefined && (ctx.first_visit ?? false) !== guard.first_visit) {
    return false;
  }
  if (guard.chapter !== undefined && ctx.chapter !== guard.chapter) return false;
  if (guard.flag !== undefined && !(ctx.flags ?? []).includes(guard.flag)) return false;
  return true;
}

function guardCount(guard: BindingGuard | undefined): number {
  if (guard === undefined) return 0;
  return [guard.first_visit, guard.chapter, guard.flag].filter((g) => g !== undefined).length;
}

const extras = (scope: BindingScope): number =>
  Number(has(scope, "mood")) + Number(has(scope, "phase"));

function rankedMatches(
  layer: BeatLayerName,
  bindings: readonly BeatBinding[],
  beatId: string,
  ctx: BeatContext,
): BeatCandidate[] {
  return bindings
    .map((binding, index) => ({ binding, index }))
    .filter(
      ({ binding }) =>
        binding.beat === beatId &&
        scopeMatches(binding.scope, ctx) &&
        guardMatches(binding.guard, ctx),
    )
    .map(({ binding, index }) => ({ layer, tier: tierOf(binding.scope), binding, index }))
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        guardCount(b.binding.guard) - guardCount(a.binding.guard) ||
        extras(b.binding.scope) - extras(a.binding.scope) ||
        a.index - b.index,
    )
    .map(({ layer: l, tier, binding }) => ({ layer: l, tier, binding }));
}

/**
 * Every binding that applies to this beat, in the order it would be tried: story's matches best
 * first, then base's. Artdesign shows this chain; `resolveBeat` takes its first entry.
 */
export function explainBeat(layers: BeatLayers, beatId: string, ctx: BeatContext): BeatCandidate[] {
  return [
    ...rankedMatches("story", layers.story, beatId, ctx),
    ...rankedMatches("base", layers.base, beatId, ctx),
  ];
}

/**
 * Picks the binding for a beat (story first, base only when story has no match) and draws its
 * ref. Returns `undefined` when nothing matches. The draw is stateless: it depends on the seed,
 * the binding and `drawCount` (how many times this binding was drawn before).
 */
export function resolveBeat(
  layers: BeatLayers,
  beatId: string,
  ctx: BeatContext,
  draw: { seed: string; drawCount: number },
): BeatResolution | undefined {
  const [best] = explainBeat(layers, beatId, ctx);
  if (best === undefined) return undefined;
  const ref = selectFromPool(best.binding.pool, {
    seed: draw.seed,
    poolId: `${best.layer}:${best.binding.id}`,
    drawCount: draw.drawCount,
  });
  return { ...best, ref };
}
