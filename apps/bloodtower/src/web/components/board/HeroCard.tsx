import type { BoardView } from "bloodtower-protocols";
import { portraitUrl } from "../../lib/portrait.ts";
import { PortraitCard } from "../PortraitCard";

export type PoolHero = BoardView["heroes"][number];

/** Copy row 4 (`card.class`). A role with no word reads unavailable, never a guess. */
export const CLASS_WORDS: Record<string, string> = {
  fighter: "Fighter",
  healer: "Healer",
  "magic-user": "Magic-user",
  scout: "Scout",
  ranger: "Ranger",
  bard: "Bard",
};

export const HERO_UNAVAILABLE = "unavailable"; // Copy row 6a

export const heroField = (label: string, value: number | undefined): string =>
  value === undefined ? `${label} ${HERO_UNAVAILABLE}` : `${label} ${value}`;

export const heroPortraitSrc = (heroId: string): string | undefined =>
  /^hero-[a-f]$/.test(heroId) ? portraitUrl("base", `portrait.${heroId}`) : undefined;

export const heroClassWord = (role: string | undefined): string =>
  role !== undefined ? (CLASS_WORDS[role] ?? HERO_UNAVAILABLE) : HERO_UNAVAILABLE;

/**
 * One hero's card on the Story board at Pick (CU/08, PT-15). Display only: no button, no action
 * (DEC-278). A picked hero stays lit in a gold
 * frame, and once the party is full the others step back (#1182). Every value comes from the pack through
 * the board view; none is written here.
 */
export const HeroCard = ({ hero }: { hero: PoolHero }) => (
  <li
    className="bt-hero-card"
    data-hero={hero.id}
    data-held={hero.held ? "true" : "false"}
    data-fight={hero.fight ?? ""}
    data-hit-points={hero.hitPoints ?? ""}
  >
    <PortraitCard src={heroPortraitSrc(hero.id)} name={hero.name} label={hero.name} compact />
    <p className="bt-hero-card-class" data-card-class="">
      {heroClassWord(hero.role)}
    </p>
    <p className="bt-hero-card-stat" data-card-fight="">
      {heroField("Fight", hero.fight)}
    </p>
    <p className="bt-hero-card-stat" data-card-hp="">
      {heroField("Hit points", hero.hitPoints)}
    </p>
    <p className="bt-hero-card-line" data-card-line="">
      {hero.ability ?? HERO_UNAVAILABLE}
    </p>
    <p className="bt-claim-state">{hero.held ? "Picked" : "Open"}</p>
  </li>
);
