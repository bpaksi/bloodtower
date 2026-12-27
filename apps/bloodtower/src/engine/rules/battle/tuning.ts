/*
 * The numbers a battle reads (DEC-703 placeholders, DEC-500, DEC-131). They come from the
 * tuning object, never from a literal in the loop. A missing number takes the base placeholder,
 * except the silent-seat seconds (PT-20): the engine holds no value for it, so a tuning object
 * without `battle.silent_seat_seconds` is an error, never a quiet default.
 */

export const DEFAULT_ODDS_BANDS = { grimMax: 0.42, evenMax: 0.64 } as const;

export type OddsBands = { grimMax: number; evenMax: number };

export type BattleTuning = {
  perLevel: number;
  perExtraHero: number;
  oddsMinPercent: number;
  oddsMaxPercent: number;
  /** DEC-312 rough odds cutoffs (`Grim` < grimMax, `Even` < evenMax, else `Good`). */
  oddsBands: OddsBands;
  heroesDivisor: number;
  wonRoundMinimum: number;
  /** DEC-557, DEC-688: how much bigger than a Claw a trait card hits. */
  traitExtraHitPoints: number;
  /** The Tower's adversary (DEC-567, DEC-688): phase lines, Crushing blow and Howl's regrowth. */
  warden: {
    phaseLines: { n: number; d: number }[];
    crushingHitPoints: number;
    crushingPerPhase: number;
    howlRegrow: number;
  };
  stepUp: { n: number; d: number };
  /** Flat cut of each spell (the file stores them negative). */
  spellCut: { magic_missile: number; lightning: number; fireball: number };
  goldPerLevelWon: number;
  goldPerLevelLost: number;
  /** Seconds a seat is silent before "Pick for <hero>" is offered (PT-20). */
  silentSeatSeconds: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const whole = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isInteger(value) ? value : fallback;

const rec = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

const phaseLinesFrom = (value: unknown): { n: number; d: number }[] =>
  Array.isArray(value)
    ? value.map((row) => ({ n: whole(rec(row).n, 0), d: Math.max(1, whole(rec(row).d, 1)) }))
    : [
        { n: 2, d: 3 },
        { n: 1, d: 3 },
      ];

const oddsBandsFrom = (odds: Record<string, unknown>): OddsBands => {
  const rawGrim = odds.grim_max_percent;
  const rawEven = odds.even_max_percent;
  if (rawGrim === undefined && rawEven === undefined) return { ...DEFAULT_ODDS_BANDS };
  const check = (value: unknown, fallback: number, name: string): number => {
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value >= 100) {
      throw new Error(`battle.round_odds.${name} must be an integer between 1 and 99.`);
    }
    return value;
  };
  const grimPct = check(rawGrim, Math.round(DEFAULT_ODDS_BANDS.grimMax * 100), "grim_max_percent");
  const evenPct = check(rawEven, Math.round(DEFAULT_ODDS_BANDS.evenMax * 100), "even_max_percent");
  if (grimPct >= evenPct) {
    throw new Error(
      "battle.round_odds.grim_max_percent must be less than battle.round_odds.even_max_percent.",
    );
  }
  return { grimMax: grimPct / 100, evenMax: evenPct / 100 };
};

export const battleTuningFrom = (source?: unknown): BattleTuning => {
  const root = rec(source);
  const battle = rec(root.battle);
  const odds = rec(battle.round_odds);
  const won = rec(battle.won_round);
  const step = rec(rec(battle.step_up).chance);
  const spells = rec(root.spells);
  const gold = rec(root.gold);
  const warden = rec(rec(root.tower).warden);
  const crushing = rec(warden.crushing_blow);
  const silent = battle.silent_seat_seconds;
  if (typeof silent !== "number" || !Number.isFinite(silent) || silent <= 0) {
    throw new Error(
      "The tuning has no battle.silent_seat_seconds (PT-20); the engine holds no value for it.",
    );
  }
  const cut = (value: unknown, fallback: number) => Math.abs(whole(value, -fallback));
  return {
    perLevel: whole(rec(battle.foe_count).per_level, 4),
    perExtraHero: whole(rec(battle.foe_count).per_extra_hero, 1),
    oddsMinPercent: whole(odds.min_percent, 10),
    oddsMaxPercent: whole(odds.max_percent, 90),
    oddsBands: oddsBandsFrom(odds),
    heroesDivisor: Math.max(1, whole(odds.heroes_divisor, 2)),
    wonRoundMinimum: whole(won.minimum, 2),
    traitExtraHitPoints: whole(battle.trait_extra_hit_points, 1),
    warden: {
      phaseLines: phaseLinesFrom(warden.phase_lines),
      crushingHitPoints: whole(crushing.hit_points, 1),
      crushingPerPhase: whole(crushing.per_phase, 1),
      howlRegrow: whole(warden.howl_regrow, 2),
    },
    stepUp: { n: whole(step.n, 1), d: Math.max(1, whole(step.d, 3)) },
    spellCut: {
      magic_missile: cut(spells.magic_missile, 2),
      lightning: cut(spells.lightning, 4),
      fireball: cut(spells.fireball, 4),
    },
    goldPerLevelWon: whole(rec(gold.won_battle).per_level, 2),
    goldPerLevelLost: whole(rec(gold.lost_on_fall).per_level, 2),
    silentSeatSeconds: silent,
  };
};
