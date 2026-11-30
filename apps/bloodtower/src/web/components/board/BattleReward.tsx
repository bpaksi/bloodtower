import type { BattleScene } from "bloodtower-protocols";
import { BATTLE_TICK_COPY } from "../../lib/battleEnd.ts";

/** Copy table, C4/11 (Loremaster 2026-11-12). Words in braces are filled in by the app. */
export const REWARD_COPY = {
  victory: (gold: number) => `Victory. You found ${gold} gold and a card.`,
  /** A gold-only win (a level-3 foe in 1.0, DEC-120). No Copy row yet; this drops the card words. */
  victoryGoldOnly: (gold: number) => `Victory. You found ${gold} gold.`,
  whoTakes: (item: string) => `Who takes ${item}?`,
  taken: (hero: string, item: string) => `${hero} takes ${item}.`,
  gold: (gold: number) => `${gold} gold`,
  tick: BATTLE_TICK_COPY,
} as const;

const nameOf = (scene: BattleScene, heroId: string | null): string =>
  scene.heroes.find((hero) => hero.heroId === heroId)?.name ?? "";

/** The Reveal's lines: the victory, then who takes the card (or who took it). */
export const rewardLines = (scene: BattleScene): string[] => {
  const end = scene.end;
  if (!end) return [];
  const card = end.card;
  if (scene.beat?.kind === "taken") {
    return card ? [REWARD_COPY.taken(nameOf(scene, end.takenBy), card.name)] : [];
  }
  if (!card) return [REWARD_COPY.victoryGoldOnly(end.gold)];
  const lines = [REWARD_COPY.victory(end.gold)];
  lines.push(
    end.takenBy
      ? REWARD_COPY.taken(nameOf(scene, end.takenBy), card.name)
      : REWARD_COPY.whoTakes(card.name),
  );
  return lines;
};

/**
 * UI-040 on the Story board (C4/11): the reward Reveal, the gold and the drawn card, and then
 * "{hero} takes {item}." Display only: who takes the card is picked on the iPads. The Reveal waits
 * for that pick; with no pick to make, and on "taken", it moves on by itself (Q-C4-17).
 */
export function BattleReward({ scene }: { scene: BattleScene }) {
  const end = scene.end;
  if (!end) return null;
  const waits = scene.beat?.waitsForPick === true;
  return (
    <div className="bt-battle-end" data-battle-reward={scene.beat?.kind ?? "reward"}>
      {rewardLines(scene).map((line) => (
        <p key={line} className="bt-caption" data-reward-line="">
          {line}
        </p>
      ))}
      {scene.beat?.kind === "reward" ? (
        <ul className="bt-list" data-reveal="">
          <li className="bt-row" data-reveal-gold={end.gold}>
            <div className="bt-row__main">
              <div className="bt-row__title">{REWARD_COPY.gold(end.gold)}</div>
            </div>
          </li>
          {end.card ? (
            <li
              className="bt-row"
              data-reveal-card={end.card.id}
              data-placeholder={end.card.placeholder ? "reward card: 1.0 stand-in deck" : undefined}
            >
              <div className="bt-row__main">
                <div className="bt-row__title">{end.card.name}</div>
              </div>
            </li>
          ) : null}
        </ul>
      ) : null}
      {waits ? null : <p data-battle-tick="">{REWARD_COPY.tick}</p>}
    </div>
  );
}
