import type { BattleScene } from "bloodtower-protocols";
import { BATTLE_TICK_COPY } from "../../lib/battleEnd.ts";
import { joinNames } from "./FoePanel";

/** Copy table, C4/11 (Loremaster 2026-11-12). Words in braces are filled in by the app. */
export const RETREAT_COPY = {
  retreat: (item: string) => `You fell back. It cost ${item}.`,
  fall: (heroes: string, item: string) => `${heroes} fell. It cost ${item}.`,
  stepUp: "The foe grows stronger.",
  foeLevel: (from: number, to: number) => `Foe level ${from} → ${to}`,
  /** `cost.gold` and `cost.nothing` (packs/base/COPY-battle-and-quest.md). */
  costGold: (gold: number) => `${gold} gold`,
  costNothing: "nothing",
  /** `board.hero-gold`: the purse after the cost, beside the hero's name. */
  heroGold: (gold: number) => `${gold} gold left`,
  tick: BATTLE_TICK_COPY,
} as const;

/** "{item}" for a fall: the gold it cost, or "nothing" so the line never reads "0 gold". */
const fallCost = (gold: number): string =>
  gold === 0 ? RETREAT_COPY.costNothing : RETREAT_COPY.costGold(gold);

/** "{item}" for a retreat: the last attack's hit points, and the move when one was spent (DEC-313). */
export const retreatCost = (lastHit: number | null, moveSpent: boolean): string => {
  const hit = lastHit === null ? null : `${lastHit} hit ${lastHit === 1 ? "point" : "points"}`;
  if (hit && moveSpent) return `${hit} and a move`;
  return hit ?? (moveSpent ? "a move" : RETREAT_COPY.costNothing);
};

const nameOf = (scene: BattleScene, heroId: string): string =>
  scene.heroes.find((hero) => hero.heroId === heroId)?.name ?? heroId;

/** The result line, then the step-up line when the 1-in-3 roll hit (DEC-555). */
export const retreatLines = (scene: BattleScene): string[] => {
  const end = scene.end;
  if (!end) return [];
  const lines =
    end.kind === "fallen"
      ? [
          RETREAT_COPY.fall(
            joinNames(end.fallen.map((id) => nameOf(scene, id))),
            fallCost(end.lost),
          ),
        ]
      : [RETREAT_COPY.retreat(retreatCost(end.lastHit, end.moveSpent))];
  if (end.foeLevel && end.foeLevel.to > end.foeLevel.from) lines.push(RETREAT_COPY.stepUp);
  return lines;
};

/**
 * UI-039 on the Story board (C4/11): what a retreat or a fall cost, the heroes' gold after it, and
 * the foe's step-up when the roll hit. The foe panel above it carries the painting. No Next: the
 * result moves on by itself when its narration ends, or after 4 s (Q-C4-17).
 */
export function RetreatResult({ scene }: { scene: BattleScene }) {
  const end = scene.end;
  if (!end || end.kind === "won") return null;
  const stepped = end.foeLevel !== null && end.foeLevel.to > end.foeLevel.from;
  return (
    <div className="bt-battle-end" data-retreat-result={end.kind}>
      {retreatLines(scene).map((line) => (
        <p
          key={line}
          className="bt-caption"
          {...(line === RETREAT_COPY.stepUp ? { "data-step-up": "" } : { "data-result-line": "" })}
        >
          {line}
        </p>
      ))}
      {stepped && end.foeLevel ? (
        <span className="bt-chip" data-foe-level={`${end.foeLevel.from} → ${end.foeLevel.to}`}>
          {RETREAT_COPY.foeLevel(end.foeLevel.from, end.foeLevel.to)}
        </span>
      ) : null}
      <ul className="bt-list bt-battle-purse" data-battle-purse="">
        {end.purse.map((row) => (
          <li key={row.heroId} className="bt-row" data-hero-gold={row.heroId} data-gold={row.gold}>
            <div className="bt-row__main">
              <div className="bt-row__title">{nameOf(scene, row.heroId)}</div>
            </div>
            <span>{RETREAT_COPY.heroGold(row.gold)}</span>
          </li>
        ))}
      </ul>
      <p data-battle-tick="">{RETREAT_COPY.tick}</p>
    </div>
  );
}
