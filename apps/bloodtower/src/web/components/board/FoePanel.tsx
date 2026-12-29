"use client";

import type { BattleScene } from "bloodtower-protocols";
import { type ReactNode, useMemo } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { BOSS_COPY } from "./BossPhase.tsx";
import { atmosphereLibrary, LivePicture, RoomLivePicture } from "./LivePicture.tsx";
import { foeInRoom, type RoomPicture } from "./roomPicture.ts";
import { ScenePainting } from "./ScenePainting.tsx";

/** A foe painting could not be loaded. Logged and toasted on the Story board (decision 0003). */
export const FOE_PAINTING = "foe-painting";

/** Copy table, C4/09 (Loremaster 2026-11-12; rows 23 and 24 filled 2026-11-16). Braces are filled in. */
export const FOE_COPY = {
  foe: (foe: string, left: number) => `Foe: ${foe}. Strength left: ${left}.`,
  /** Row 25 (Loremaster, 2026-12-05; DEC-563), over the bar. Row 26, how it is worked out, is the
   *  iPad's to explain: the TV shows the foe, not the sum (#1190). */
  strength: (left: number) => `Strength left: ${left}.`,
  cursedLine: (hero: string, total: number) => `${hero} is Cursed: 4 of ${total} count.`,
  cursedChip: (total: number) => `4 of ${total}`,
  corruptionMark: (hero: string) => `${hero} has two corruptions. A third ends the game.`,
  /** C4.09 couch read (#1400): where the fight is, each hero's state and the Warden's numbers. */
  ready: "Ready",
  picking: "Picking",
  fallen: "Fallen",
  phase: (phase: number) => `Phase ${["I", "II", "III"][phase - 1] ?? phase}`,
  wardBroken: "broken",
  rendsLeft: (rends: number) => `Rends left: ${rends}`,
} as const;

/** A hero's one word on their row: down, or whether this round's pick is in. Null between picks. */
const readinessOf = (
  scene: BattleScene,
  hero: BattleScene["heroes"][number],
): { state: "fallen" | "ready" | "picking"; word: string } | null => {
  if (hero.out) return { state: "fallen", word: FOE_COPY.fallen };
  if (scene.stage !== "actions" && scene.stage !== "strike") return null;
  return hero.picked
    ? { state: "ready", word: FOE_COPY.ready }
    : { state: "picking", word: FOE_COPY.picking };
};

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
const GUARDIAN_PAINTINGS: Record<string, string> = {
  barrow: "foe.keep-garrison.webp",
  "grain-cache": "painting.grain-cache.webp",
};

/** The packed painting of The Warden's phase, `foe.warden~phase-1` to `phase-3` (Q-C5-02). */
export const wardenPaintingFile = (phase: number): string => `foe.warden~phase-${phase}.webp`;

/**
 * The painting a battle's foe stands in: the Tower's adversary's own, by phase, at whatever level
 * the difficulty makes him fight (C5/08); a guardian's own; else the one of the level it is.
 */
export const foePainting = (foe: BattleScene["foe"]): { key: string; file: string | null } => {
  if (foe.boss)
    return { key: `warden-phase-${foe.boss.phase}`, file: wardenPaintingFile(foe.boss.phase) };
  const guardian = foe.guardianOf ? GUARDIAN_PAINTINGS[foe.guardianOf] : undefined;
  if (guardian) return { key: `guardian-${foe.guardianOf}`, file: guardian };
  const level = foe.as ?? foe.level;
  return { key: `level-${level}`, file: foePaintingFile(level) };
};

/** Where a fight stands: out on the road, or in a room underground. */
export type BattlePlace = "road" | "tomb" | "tower";

/**
 * The foe's picture (#1403, #1411), the first of these the pack has:
 * - `cutout`: his transparent picture, standing in the room's own beat;
 * - `room`: in a Tomb or the Tower, his painting with its sky taken away, over the room's beat;
 * - `painting`: his painting alone, with mist over it, and sparks underground and round the Warden.
 * The Warden and a guardian keep their own paintings. The Warden's phase may have a beat of its own.
 */
function FoeArt({
  foe,
  room,
  place,
}: {
  foe: BattleScene["foe"];
  room: RoomPicture | null;
  place: BattlePlace;
}) {
  const { key, file } = foePainting(foe);
  const guardian = key.startsWith("guardian");
  const sparks = place !== "road" || Boolean(foe.boss);
  const library = useMemo(
    () => (file ? atmosphereLibrary(packStillImageUrl(file), sparks) : null),
    [file, sparks],
  );
  const isBoss = Boolean(foe.boss);
  const headOf = useMemo(
    () => (file && isBoss ? [packStillImageUrl(file)] : undefined),
    [file, isBoss],
  );
  const painting = file ? <ScenePainting file={file} code={FOE_PAINTING} /> : null;
  const figure = (art: string, picture: ReactNode) => (
    <figure
      className="bt-foe-painting"
      data-foe-painting={key}
      data-foe-art={art}
      aria-hidden="true"
    >
      {picture}
    </figure>
  );
  const roomStill = room ? <ScenePainting file={room.still} code={FOE_PAINTING} still /> : null;
  const inRoom = (
    <>
      {roomStill}
      <div className="bt-foe-figure">{painting}</div>
    </>
  );
  const cutout = foeInRoom(foe, room, guardian);
  if (room && cutout) {
    return figure(
      "cutout",
      <RoomLivePicture
        picture={room}
        foe={cutout}
        under={roomStill}
        fallback={place === "road" ? painting : inRoom}
      />,
    );
  }
  if (room && foe.boss) {
    return figure(
      "beat",
      <RoomLivePicture picture={room} head under={roomStill} fallback={painting} />,
    );
  }
  if (room && !guardian && place !== "road") {
    return figure(
      "room",
      <>
        <RoomLivePicture picture={room} under={roomStill} />
        <div className="bt-foe-figure">{painting}</div>
      </>,
    );
  }
  return figure(
    "painting",
    library && file ? (
      <LivePicture
        id={`foe-${key}`}
        playKey={file}
        library={library}
        beatRef="beat"
        headOf={headOf}
        under={painting}
      />
    ) : null,
  );
}

/** The strength bar is cut into one piece a wound up to here; past it the pieces would be slivers. */
const MAX_SEGMENTS = 40;

/** Hit points at or under a third: one more hit may drop the hero, so the bar says so. */
const inDanger = (hp: { hp: number; max: number }): boolean => hp.hp > 0 && hp.hp * 3 <= hp.max;

/**
 * UI-026 on the TV (#1190): the foe's painting (the pack's still for its level, Q-C4-15) fills the
 * scene. Over it stand its name and trait chips (DEC-068, DEC-579) with the strength bar (DEC-563),
 * the step's words (`heading`, then `children`), and the party along the foot, each hero with the
 * hit points the game knows (a hero sat out at 0 is dimmed).
 * PT-17: a standing hero one corruption from the loss carries a mark with a text alternative.
 * Q-C4-05: a Cursed hero's row says "4 of N count".
 * The bar shows what a won round just cut, and a lost round marks each hero it hit.
 */
export function FoePanel({
  scene,
  heading,
  room = null,
  place = "road",
  children,
}: {
  scene: BattleScene;
  heading?: ReactNode;
  /** The beat of the place they fight in, when the story has one. */
  room?: RoomPicture | null;
  place?: BattlePlace;
  children?: ReactNode;
}) {
  const { foe } = scene;
  const beat = scene.beat?.kind === "round-lost" ? scene.beat : null;
  /** The hit this hero took on the lost round now shown, or null: a Sweep strikes several. */
  const hitOn = (heroId: string): number | null =>
    beat?.swept?.find((row) => row.heroId === heroId)?.hit ??
    (beat?.heroId === heroId ? (beat.hit ?? 0) : null);
  // C5/08 mockup "Round result": his foe line stays with the result, which elsewhere replaces it.
  const bossResult =
    Boolean(foe.boss) && (scene.beat?.kind === "round-won" || scene.beat?.kind === "round-lost");
  const percent = (wounds: number): number =>
    foe.start > 0 ? Math.max(0, Math.min(100, (wounds / foe.start) * 100)) : 0;
  /** What came off the bar just now: the Strike's cut and any spell's (DEC-643: a spell kill has one). */
  const cut =
    scene.beat?.kind === "round-won"
      ? (scene.beat.cut ?? 0) + (scene.beat.bySpell ? 0 : (scene.beat.spellCut ?? 0))
      : scene.beat?.kind === "round-lost"
        ? (scene.beat.spellCut ?? 0)
        : 0;
  // A Howl wins some back after the spells cut, so the cut ended that far below the bar's end.
  const cutFrom = foe.wounds - (scene.beat?.regrown ?? 0);
  return (
    <div
      className="bt-foe-panel"
      data-foe-panel=""
      data-foe-phase={foe.boss?.phase}
      data-foe-cards-left={foe.boss?.cardsLeft}
      data-foe-rends-left={foe.boss?.rendsLeft}
    >
      <FoeArt foe={foe} room={room} place={place} />
      {/* The name and the bar say this on screen; the line is for a screen reader. */}
      {/* @bt-visual-ignore: the round beats and the steps without a heading, named by their variant */}
      {!heading || bossResult ? (
        <p className="bt-visually-hidden" data-foe-caption="">
          {foe.boss ? BOSS_COPY.foe(foe.wounds) : FOE_COPY.foe(foe.name, foe.wounds)}
        </p>
      ) : null}
      <div className="bt-foe-facts">
        {scene.place ? (
          <p className="bt-foe-place" data-battle-place="">
            {scene.place}
          </p>
        ) : null}
        <p className="bt-foe-name" data-foe-name="">
          {foe.name}
        </p>
        <div className="bt-foe-traits">
          {foe.traits.map((trait) => (
            <span key={trait} className="bt-chip" data-foe-trait={trait.toLowerCase()}>
              {trait}
            </span>
          ))}
          {/* DEC-688: the adversary's abilities, apart from the two trait chips (C5/08 `chip.ability`). */}
          {(foe.boss?.abilities ?? []).map((ability) => {
            const broken = ability === "Ward" && foe.wardUsed === true;
            return (
              <span
                key={ability}
                className="bt-foe-ability"
                data-ward={ability === "Ward" ? (broken ? "broken" : "up") : undefined}
              >
                <span
                  className="bt-chip"
                  data-foe-ability={ability.toLowerCase().replace(/\s+/g, "-")}
                >
                  {ability}
                </span>
                {ability === "Crushing blow" && foe.boss?.crushing !== undefined ? (
                  <b data-boss-crushing={foe.boss.crushing}>{` +${foe.boss.crushing}`}</b>
                ) : null}
                {broken ? <b> {FOE_COPY.wardBroken}</b> : null}
              </span>
            );
          })}
          {/* An ordinary foe's Ward (DEC-908): the Warden's stands among his abilities. */}
          {!foe.boss && foe.ward ? (
            <span className="bt-foe-ability" data-ward={foe.wardUsed ? "broken" : "up"}>
              <span className="bt-chip">Ward</span>
              {foe.wardUsed ? <b> {FOE_COPY.wardBroken}</b> : null}
            </span>
          ) : null}
        </div>
        {foe.boss ? (
          <p className="bt-foe-boss" data-boss-status="">
            <span data-boss-phase={foe.boss.phase}>{FOE_COPY.phase(foe.boss.phase)}</span>
            <span data-boss-rends={foe.boss.rendsLeft}>
              {FOE_COPY.rendsLeft(foe.boss.rendsLeft)}
            </span>
          </p>
        ) : null}
        <div className="bt-foe-strength-row">
          <div className="bt-foe-bar" role="img" aria-label={`Strength left ${foe.wounds}`}>
            <div className="bt-foe-bar-fill" style={{ width: `${percent(foe.wounds)}%` }} />
            {foe.start > 1 && foe.start <= MAX_SEGMENTS ? (
              <div
                className="bt-foe-bar-segments"
                data-foe-segments={foe.start}
                style={{ backgroundSize: `${100 / foe.start}% 100%` }}
              />
            ) : null}
            {cut > 0 ? (
              <div
                key={`${scene.beat?.round}-${foe.wounds}`}
                className="bt-foe-bar-cut"
                data-foe-cut={cut}
                style={{
                  left: `${percent(cutFrom)}%`,
                  width: `${percent(cutFrom + cut) - percent(cutFrom)}%`,
                }}
              />
            ) : null}
          </div>
          <p className="bt-foe-strength" data-foe-strength-line="" data-foe-strength={foe.wounds}>
            {FOE_COPY.strength(foe.wounds)}
          </p>
        </div>
      </div>
      <div className="bt-foe-words">
        {/* @bt-visual-ignore: a result or a warning, named by the battle's variant */}
        {heading ? (
          <div className="bt-foe-heading" data-foe-heading="">
            {heading}
          </div>
        ) : null}
        {children}
      </div>
      <ul className="bt-list bt-foe-heroes" data-foe-heroes="">
        {scene.heroes.map((hero) => {
          const hit = hitOn(hero.heroId);
          const share = hero.hp.max > 0 ? Math.min(100, (hero.hp.hp / hero.hp.max) * 100) : 0;
          const readiness = readinessOf(scene, hero);
          return (
            <li
              key={hero.heroId}
              className="bt-foe-hero"
              data-battle-hero={hero.heroId}
              data-out={hero.out ? "true" : undefined}
              data-danger={!hero.out && inDanger(hero.hp) ? "" : undefined}
              data-hit={hit === null ? undefined : ""}
              data-picked={
                (scene.stage === "actions" || scene.stage === "strike") && hero.picked
                  ? "true"
                  : undefined
              }
            >
              <div className="bt-foe-hero-line">
                <span className="bt-row__title">{hero.name}</span>
                {readiness ? (
                  <span className="bt-foe-ready" data-readiness={readiness.state}>
                    {readiness.word}
                  </span>
                ) : null}
                <span data-hp={`${hero.hp.hp}/${hero.hp.max}`}>
                  {hero.hp.hp}/{hero.hp.max}
                </span>
              </div>
              <div className="bt-foe-hero-bar" aria-hidden="true">
                <i style={{ width: `${share}%` }} />
              </div>
              {hit === null ? null : (
                <div className="bt-foe-sub" data-hit-chip={hit}>
                  −{hit} hit points
                </div>
              )}
              {hero.marked ? (
                <div
                  className="bt-foe-sub"
                  data-corruption-mark=""
                  role="img"
                  aria-label={FOE_COPY.corruptionMark(hero.name)}
                >
                  {FOE_COPY.corruptionMark(hero.name)}
                </div>
              ) : null}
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
            </li>
          );
        })}
      </ul>
    </div>
  );
}
