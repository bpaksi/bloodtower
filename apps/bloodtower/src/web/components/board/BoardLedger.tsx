"use client";

import type { BoardView } from "bloodtower-protocols";
import { HeroCorruptionMarks, HeroCorruptions } from "./DayPanels.tsx";

type Table = NonNullable<BoardView["table"]>;
type TableGroup = Table["groups"][number];

export interface LedgerHero {
  heroId: string;
  heroName: string;
  hp: { hp: number; max: number } | null;
  out: boolean;
  /** Null when corruption count is unknown (shown as unavailable, never 0). */
  corruptions: number | null;
}

export interface BalancedLedger<T> {
  left: T[];
  right: T[];
}

const groupHeroCount = (group: Pick<TableGroup, "heroes">): number => group.heroes?.length ?? 1;

/**
 * Distribute 1–4 party groups across the left and right side borders (game-look.md §4b, #1056):
 * - 1 group: left border only.
 * - 2 groups: 1 left, 1 right.
 * - 3 groups: largest (2-hero) group on the left border, two 1-hero groups stacked on the right.
 * - 4 groups: 2 left, 2 right.
 */
export function balanceLedgerGroups<T extends Pick<TableGroup, "heroes">>(
  groups: readonly T[],
): BalancedLedger<T> {
  if (groups.length === 0) return { left: [], right: [] };
  if (groups.length === 1) return { left: [...groups], right: [] };
  if (groups.length === 2) return { left: [groups[0] as T], right: [groups[1] as T] };
  if (groups.length === 3) {
    let largestIdx = 0;
    let largestSize = groupHeroCount(groups[0] as T);
    for (let i = 1; i < groups.length; i += 1) {
      const size = groupHeroCount(groups[i] as T);
      if (size > largestSize) {
        largestSize = size;
        largestIdx = i;
      }
    }
    const left = [groups[largestIdx] as T];
    const right = groups.filter((_, index) => index !== largestIdx);
    return { left, right };
  }
  const split = Math.ceil(groups.length / 2);
  return {
    left: groups.slice(0, split),
    right: groups.slice(split),
  };
}

interface PresentHero {
  heroId: string;
  name: string;
  hp: { hp: number; max: number } | null;
}

/** Resolve the hero rows for one group, preferring live `group.heroes` (#1054) with legacy fallback. */
function heroesForGroup(
  group: TableGroup,
  table: Table,
  present: readonly PresentHero[],
  bandHero: (heroId: string) => { hp: { hp: number; max: number } | null } | undefined,
): LedgerHero[] {
  if (group.heroes && group.heroes.length > 0) {
    return group.heroes.map((hero) => {
      const overrideHp = bandHero(hero.heroId)?.hp;
      const hp = hero.hp ?? overrideHp ?? null;
      return {
        heroId: hero.heroId,
        heroName: hero.heroName,
        hp,
        out: hero.out || (hp !== null && hp.hp === 0),
        corruptions: hero.corruptions,
      };
    });
  }

  // Legacy views without `group.heroes`: lead hero + any non-lead present heroes in event/party.
  const corruptionByHero = new Map(
    (table.corruptions ?? []).map((row) => [row.heroId, row.count] as const),
  );
  const leadHp = bandHero(group.heroId)?.hp ?? null;
  const rows: LedgerHero[] = [
    {
      heroId: group.heroId,
      heroName: group.heroName,
      hp: leadHp,
      out: leadHp !== null && leadHp.hp === 0,
      corruptions: corruptionByHero.has(group.heroId)
        ? (corruptionByHero.get(group.heroId) ?? null)
        : null,
    },
  ];

  if (present.some((hero) => hero.heroId === group.heroId)) {
    for (const hero of present) {
      if (table.groups.some((other) => other.heroId === hero.heroId)) continue;
      rows.push({
        heroId: hero.heroId,
        heroName: hero.name,
        hp: hero.hp,
        out: hero.hp !== null && hero.hp.hp === 0,
        corruptions: corruptionByHero.has(hero.heroId)
          ? (corruptionByHero.get(hero.heroId) ?? null)
          : null,
      });
    }
  }

  return rows;
}

function LedgerHeroSlot({ hero, asHeroPanel }: { hero: LedgerHero; asHeroPanel: boolean }) {
  const isOut = hero.out || (hero.hp !== null && hero.hp.hp === 0);
  return (
    <div
      className={isOut ? "bt-v4-hero is-out" : "bt-v4-hero"}
      data-ledger-hero={hero.heroId}
      data-hero-out={isOut ? "true" : undefined}
      data-hero-panel={asHeroPanel ? hero.heroId : undefined}
    >
      <div className="bt-v4-hero-name">{hero.heroName}</div>
      {isOut ? (
        <div
          className="bt-v4-hero-hp"
          data-health={hero.hp ? `${hero.hp.hp}/${hero.hp.max}` : "0/0"}
        >
          <span className="bt-v4-out-pill" data-out-pill="">
            Out
          </span>
        </div>
      ) : hero.hp !== null ? (
        <div className="bt-v4-hero-hp" data-health={`${hero.hp.hp}/${hero.hp.max}`}>
          HP {hero.hp.hp}/{hero.hp.max}
        </div>
      ) : (
        <div className="bt-v4-hero-hp" data-health="unavailable">
          HP <span className="bt-v4-unknown">unavailable</span>
        </div>
      )}
      {hero.corruptions === null ? (
        <div className="bt-v4-hero-cor" data-ledger-corruptions="unavailable">
          ✠ <span className="bt-v4-unknown">unavailable</span>
        </div>
      ) : (
        <div className="bt-v4-hero-cor" data-ledger-corruptions={hero.corruptions}>
          {hero.corruptions === 0 ? "✠ none" : "✠".repeat(hero.corruptions)}
        </div>
      )}
    </div>
  );
}

/**
 * Left & right side-border group stats for the Story board v4.1 shell (#1056, game-look.md §4b).
 * Top-aligned in the left/right margins flanking the bronze frame so the bottom-left lantern and
 * bottom-right flourish stay completely clear. Items stay in Gear -> Current Party.
 */
export function BoardLedger({
  table,
  present,
  bandHero,
  foePanel,
}: {
  table: Table;
  present: readonly PresentHero[];
  bandHero: (heroId: string) => { hp: { hp: number; max: number } | null } | undefined;
  foePanel: boolean;
}) {
  const indexed = table.groups.map((group, index) => ({ group, number: index + 1 }));
  const { left, right } = balanceLedgerGroups(
    indexed.map((item) => ({ ...item, heroes: item.group.heroes })),
  );
  const totalGroups = table.groups.length;
  const presentIds = new Set(present.map((hero) => hero.heroId));

  const renderGroup = (item: { group: TableGroup; number: number }) => {
    const { group, number } = item;
    const title = totalGroups === 1 ? "Party" : `Party ${number}`;
    const groupHeroes = heroesForGroup(group, table, present, bandHero);
    return (
      <div
        key={group.heroId}
        className="bt-v4-group"
        data-group={group.heroId}
        data-hero-panel={group.heroId}
      >
        <h3 className="bt-v4-group-title">{title}</h3>
        {groupHeroes.map((hero) => (
          <LedgerHeroSlot
            key={hero.heroId}
            hero={hero}
            asHeroPanel={hero.heroId !== group.heroId && presentIds.has(hero.heroId)}
          />
        ))}
        {/* Preserve corruption warning mark & counts for live table compatibility (CU/10, C4/09). */}
        <div className="bt-v4-group-marks">
          {foePanel ? null : <HeroCorruptionMarks table={table} heroId={group.heroId} />}
          <HeroCorruptions table={table} heroId={group.heroId} />
        </div>
      </div>
    );
  };

  return (
    <>
      <aside className="bt-v4-rail bt-v4-rail--left" data-rail="left" data-hud="">
        {left.map(renderGroup)}
      </aside>
      <aside className="bt-v4-rail bt-v4-rail--right" data-rail="right" data-hud="">
        {right.map(renderGroup)}
      </aside>
    </>
  );
}
