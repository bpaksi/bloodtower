"use client";

import type { BattleScene } from "bloodtower-protocols";
import { packStillImageUrl } from "../../lib/packAsset";
import { reportPageLog } from "../../lib/pageLog.ts";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { HeroIcon } from "../HeroIcon.tsx";

/** A foe painting could not be loaded. Logged and toasted on the Story board (decision 0003). */
export const FOE_PAINTING = "foe-painting";

/** Copy table, C4/09 (Loremaster 2026-11-12; rows 23 and 24 filled 2026-11-16). Braces are filled in. */
export const FOE_COPY = {
  foe: (foe: string, left: number) => `Foe: ${foe}. Strength left: ${left}.`,
  /** Rows 25 and 26 (Loremaster, 2026-12-05; DEC-563), shown together beside the bar. */
  strength: (left: number) => `Strength left: ${left}.`,
  strengthExplain: "4 per level, plus 1 for each hero after the first.",
  cursedLine: (hero: string, total: number) => `${hero} is Cursed: 4 of ${total} count.`,
  cursedChip: (total: number) => `4 of ${total}`,
  corruptionMark: (hero: string) => `${hero} has two corruptions. A third ends the game.`,
} as const;

/** The names a line joins: "A", "A and B", "A, B and C". */
export const joinNames = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** The foe levels with a packed painting, `foe.level-1` to `foe.level-4` (Q-C4-15, PR #653). */
const PAINTED_LEVELS: readonly number[] = [1, 2, 3, 4];

/** The packed painting file for a foe level, or null for a level with none. */
export const foePaintingFile = (level: number): string | null =>
  PAINTED_LEVELS.includes(level) ? `foe.level-${level}.webp` : null;

/** The pack's own painting of a Tomb's guardian, by quest id (DEC-608). */
const GUARDIAN_PAINTINGS: Record<string, string> = { barrow: "foe.keep-garrison.webp" };

/** The painting a battle's foe stands in: a guardian's own, else the one of the level it is. */
export const foePainting = (foe: BattleScene["foe"]): { key: string; file: string | null } => {
  const guardian = foe.guardianOf ? GUARDIAN_PAINTINGS[foe.guardianOf] : undefined;
  if (guardian) return { key: `guardian-${foe.guardianOf}`, file: guardian };
  const level = foe.as ?? foe.level;
  return { key: `level-${level}`, file: foePaintingFile(level) };
};

/**
 * UI-026 on the Story board: the foe's painting (the pack's still for its level, Q-C4-15), its name and two trait chips (DEC-068, DEC-579), the strength bar (DEC-563) and the
 * present heroes, each with the hit points the game knows (a hero sat out at 0 is dimmed).
 * PT-17: a standing hero one corruption from the loss carries a mark with a text alternative.
 * Q-C4-05: a Cursed hero's row says "4 of N count".
 */
export function FoePanel({ scene }: { scene: BattleScene }) {
  const { foe } = scene;
  const { key, file: painting } = foePainting(foe);
  const paintingSrc = painting ? packStillImageUrl(painting) : null;
  const share = foe.start > 0 ? Math.max(0, Math.min(100, (foe.wounds / foe.start) * 100)) : 0;
  return (
    <div className="bt-foe-panel" data-foe-panel="">
      <FightTowerMark />
      <p className="bt-caption" data-foe-caption="">
        Foe: {foe.name}. Strength left: <span data-foe-strength={foe.wounds}>{foe.wounds}</span>.
      </p>
      <div className="bt-foe-halves">
        <figure className="bt-foe-painting" data-foe-painting={key} aria-hidden="true">
          {painting && paintingSrc ? (
            // biome-ignore lint/performance/noImgElement: pack stills are static files on the session host
            <img
              src={paintingSrc}
              alt=""
              onError={() => {
                void reportPageLog({
                  level: "error",
                  code: FOE_PAINTING,
                  message: `The foe painting ${painting} could not be loaded from ${paintingSrc}.`,
                  source: "board",
                });
              }}
            />
          ) : null}
        </figure>
        <div className="bt-foe-facts">
          <p className="bt-label" data-foe-name="">
            {foe.name}
          </p>
          <div className="bt-foe-traits">
            {foe.traits.map((trait) => (
              <span key={trait} className="bt-chip" data-foe-trait={trait.toLowerCase()}>
                {trait}
              </span>
            ))}
          </div>
          <p className="bt-foe-strength" data-foe-strength-line="">
            {FOE_COPY.strength(foe.wounds)} ({FOE_COPY.strengthExplain})
          </p>
          <div className="bt-foe-bar" role="img" aria-label={`Strength left ${foe.wounds}`}>
            <div className="bt-foe-bar-fill" style={{ width: `${share}%` }} />
          </div>
        </div>
      </div>
      <ul className="bt-list bt-foe-heroes" data-foe-heroes="">
        {scene.heroes.map((hero) => (
          <li
            key={hero.heroId}
            className="bt-row bt-hero-row bt-foe-hero"
            data-battle-hero={hero.heroId}
            data-out={hero.out ? "true" : undefined}
            data-picked={scene.stage === "actions" && hero.picked ? "true" : undefined}
          >
            <HeroIcon />
            <div className="bt-row__main">
              <div className="bt-row__title">{hero.name}</div>
              <div className="bt-foe-hero-facts">
                <span data-hp={`${hero.hp.hp}/${hero.hp.max}`}>
                  {hero.hp.hp}/{hero.hp.max}
                </span>
                {hero.cursed ? (
                  <span
                    className="bt-chip"
                    data-cursed-chip={hero.cursed.total}
                    data-cursed-counted={hero.cursed.counted.join(" ")}
                    data-cursed-dimmed={hero.cursed.dimmed.join(" ")}
                  >
                    {FOE_COPY.cursedChip(hero.cursed.total)}
                  </span>
                ) : null}
                {hero.marked ? (
                  <span
                    className="bt-chip bt-chip--warn"
                    data-corruption-mark=""
                    role="img"
                    aria-label={FOE_COPY.corruptionMark(hero.name)}
                    title={FOE_COPY.corruptionMark(hero.name)}
                  >
                    <span aria-hidden="true">!</span>
                    <span className="bt-visually-hidden">{FOE_COPY.corruptionMark(hero.name)}</span>
                  </span>
                ) : null}
                {scene.beat?.kind === "round-lost" && scene.beat.heroId === hero.heroId ? (
                  <span className="bt-chip bt-chip--hit" data-hit-chip={scene.beat.hit ?? 0}>
                    −{scene.beat.hit ?? 0} hit points
                  </span>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
