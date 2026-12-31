"use client";

import type { BattleScene as Scene, StageRoomView } from "bloodtower-protocols";
import { useEffect, useRef, useState } from "react";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { BATTLE_TICK_COPY, isEndBeat } from "../../lib/battleEnd.ts";
import { attackWords, firstStrikeWords, lastStandWords } from "../../lib/battleWords.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { BattleReward } from "./BattleReward";
import { BOSS_COPY, BossPhaseCue, bossShakes } from "./BossPhase";
import { type BattlePlace, FOE_COPY, FoePanel, joinNames } from "./FoePanel";
import { HitCue } from "./HitCue.tsx";
import { OutcomeVoice } from "./OutcomeVoice.tsx";
import { RetreatResult } from "./RetreatResult";
import { useRoomPicture } from "./roomPicture.ts";

/** Copy table, C4/09 and C4/10 (Loremaster 2026-11-12). Words in braces are filled in by the app. */
export const BATTLE_COPY = {
  prompt: "Fight or Retreat?",
  waiting: (names: string) => `Waiting on: ${names}.`,
  picked: (name: string) => `${name} has picked.`,
  /** #1472 (Bob 2026-12-29): the Strike window asks for the tap; it is not waiting on a pick. */
  strike: (names: string) => `${names}: Strike.`,
  won: (round: number, hero: string, cut: number) => `Round ${round}: ${hero} struck for ${cut}.`,
  /** #1400: two or more heroes strike as one; a spell that fells the foe names no Strike (DEC-643). */
  party: "The party",
  spellKill: (round: number, cut: number) => `Round ${round}: spells struck for ${cut}.`,
  spellCut: (cut: number) => `Spells cut ${cut}.`,
  wardBlocked: (hero: string, spell: string) => `The Ward blocked ${hero}'s ${spell}.`,
  shields: (guard: string, heroes: string) => `${guard} shields ${heroes}.`,
  /** DEC-969: on the lost round whose blow the reward lightened. */
  softened: "The Last Stand softened the Warden's blow.",
  bold: "Bold",
  onGuard: "On guard",
  /** DEC-312: the rough read of the round, a word and never a percent. */
  odds: (odds: string) => `Odds: ${odds}`,
  lost: (round: number, hero: string) => `Round ${round}: the foe hit ${hero}.`,
  /** DEC-557: a Falter round strikes nobody, so the line names no hero (never `the foe hit .`). */
  faltered: (round: number) => `Round ${round}: the foe faltered.`,
  /** C5/02, DEC-557: a Howl round (Loremaster 2026-12-08). At full strength it reads `regrows 0`. */
  regrown: (round: number, wounds: number) => `Round ${round}: the foe regrows ${wounds}.`,
  victory: "The foe falls. Victory.",
  tick: BATTLE_TICK_COPY,
  // A silent hero with no other iPad to pick for them (DEC-928; Bob 2026-11-29: text only).
  waitingOnHero: (hero: string) => `Waiting on ${hero}`,
  /** C4/10 EV-27: the round total while a card waits to be spent (mockup `#spend`). */
  total: (fight: number, wild: number) => `Round total: ${fight} + ${wild} Wild`,
  warning: (names: string) => `${names}: two corruptions. A third ends the game.`,
} as const;

/**
 * Visual testing (#867): the battle's stages, "warn" for a choice with a hero one corruption from
 * the loss, and each result beat by its kind.
 */
export const BATTLE_VISUAL_STATES = [
  "choice",
  "warn",
  "actions",
  "strike",
  "retreat-guard",
  "beat",
  "closed",
  "round-won",
  "round-lost",
  "boss-phase",
  "victory",
  "reward",
  "taken",
  "retreat",
  "fall",
  "game-lost",
] as const;
export type BattleVariant = (typeof BATTLE_VISUAL_STATES)[number];
export const BATTLE_SCREEN = defineScreen({
  screen: "c4.09-battle",
  role: "storyboard",
  variants: BATTLE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/BattleScene.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C4/09-battle-board/mockup.html",
});

export const battleVariant = (scene: Scene): BattleVariant => {
  if (scene.beat) return scene.beat.kind;
  if (scene.stage === "choice" && scene.warn.length > 0) return "warn";
  return scene.stage;
};

/** The sound a battle opens with (CUE-010, Q-C4-14). A story can replace the base pack's. */
export const HORN_ASSET_ID = "snd.battle_start";

const nameOf = (scene: Scene, heroId: string | null): string =>
  scene.heroes.find((hero) => hero.heroId === heroId)?.name ?? "";

/** The one result line of a beat, or null. */
export const beatLine = (scene: Scene): string | null => {
  const beat = scene.beat;
  if (!beat) return null;
  switch (beat.kind) {
    case "round-won":
      if (beat.bySpell) return BATTLE_COPY.spellKill(beat.round, beat.cut ?? 0);
      return BATTLE_COPY.won(
        beat.round,
        (beat.attackers?.length ?? 0) > 1 ? BATTLE_COPY.party : nameOf(scene, beat.heroId),
        beat.cut ?? 0,
      );
    case "round-lost":
      if (beat.regrown !== undefined) return BATTLE_COPY.regrown(beat.round, beat.regrown);
      // A Falter strikes nobody: no swept rows and no hero hit.
      if (!beat.swept && !nameOf(scene, beat.heroId)) return BATTLE_COPY.faltered(beat.round);
      return BATTLE_COPY.lost(
        beat.round,
        beat.swept
          ? joinNames(beat.swept.map((row) => nameOf(scene, row.heroId)))
          : nameOf(scene, beat.heroId),
      );
    case "boss-phase":
      return BOSS_COPY.phase;
    case "victory":
      // C5/08 `board.falls`: The Warden's own line, in place of an ordinary foe's.
      return scene.foe.boss ? BOSS_COPY.falls : BATTLE_COPY.victory;
    case "reward":
    case "taken":
    case "retreat":
    case "fall":
    case "game-lost":
      return null;
  }
};

type Line = { key: string; attr: string; text: string };

/** The lines under a round's result that say why it came out so: the Guard, the spells, the Ward. */
export const beatDetails = (scene: Scene): Line[] => {
  const beat = scene.beat;
  if (!beat || (beat.kind !== "round-won" && beat.kind !== "round-lost")) return [];
  const lines: Line[] = [];
  const line = (key: string, text: string) => lines.push({ key, attr: `data-battle-${key}`, text });
  if (beat.guarded && beat.shieldedHeroIds?.length) {
    const shielded = beat.shieldedHeroIds.map((id) => nameOf(scene, id));
    line("shield", BATTLE_COPY.shields(nameOf(scene, beat.heroId), joinNames(shielded)));
  }
  if (beat.softened) line("softened", BATTLE_COPY.softened);
  // A spell kill's own line already gives the cut.
  if (beat.spellCut && !beat.bySpell) line("spells", BATTLE_COPY.spellCut(beat.spellCut));
  if (beat.wardCancelled) {
    const { heroId, spell } = beat.wardCancelled;
    const label = scene.heroes
      .find((hero) => hero.heroId === heroId)
      ?.spells.find((row) => row.id === spell)?.label;
    line("ward", BATTLE_COPY.wardBlocked(nameOf(scene, heroId), label ?? "spell"));
  }
  return lines;
};

/**
 * C5/08 `boss.opening`: The Warden's first line, before a round is fought. It stands with the first
 * Fight or Retreat; with no Retreat there is no such step, so it stands with the first picks.
 */
export const showsBossOpening = (scene: Scene): boolean => {
  const arriving =
    scene.stage === "choice"
      ? scene.round === 0
      : scene.stage === "actions" && scene.round === 1 && !scene.canRetreat;
  return Boolean(scene.foe.boss) && !scene.beat && arriving;
};

const openingLines = (scene: Scene): Line[] =>
  showsBossOpening(scene)
    ? [{ key: "opening", attr: "data-boss-opening", text: BOSS_COPY.opening }]
    : [];

/**
 * A result beat's packed narration (#463: the Warden's phase beat and his fall). The host waits
 * for its end. Two beats in a row may speak the same line, so the key names the beat.
 */
const beatVoiceKey = (scene: Scene): string | null => {
  const beat = scene.beat;
  if (!beat?.clip || !beat.lineId) return null;
  return `${scene.battleId}-${beat.kind}-${beat.round}-${beat.phase ?? 0}`;
};

/** The line under the foe panel for the step the battle is on (the board's words, Copy `board.*`). */
const stepLines = (scene: Scene): Line[] => {
  if (scene.beat) {
    const text = beatLine(scene);
    return text ? [{ key: "beat", attr: "data-battle-result", text }, ...beatDetails(scene)] : [];
  }
  if (scene.stage === "choice") {
    const lines: { key: string; attr: string; text: string }[] = [
      { key: "prompt", attr: "data-battle-prompt", text: BATTLE_COPY.prompt },
    ];
    lines.unshift(...openingLines(scene));
    // PT-17: one line naming every standing hero one fall from defeat, beside the prompt.
    const marked = scene.warn.map((id) => nameOf(scene, id));
    if (marked.length > 0) {
      lines.push({
        key: "warning",
        attr: "data-corruption-warning",
        text: BATTLE_COPY.warning(joinNames(marked)),
      });
    }
    return lines;
  }
  if (scene.stage === "retreat-guard") {
    // DEC-680: the guard decides whether they cover the retreat's last attack.
    return [
      {
        key: "waiting",
        attr: "data-battle-waiting",
        text: BATTLE_COPY.waiting(nameOf(scene, scene.guard)),
      },
    ];
  }
  if (scene.stage === "strike") {
    // DEC-331: the board is never input (DEC-278); it names who is shown Strike.
    const shown = (scene.strike?.shownTo ?? []).map((id) => nameOf(scene, id));
    return [
      { key: "waiting", attr: "data-battle-waiting", text: BATTLE_COPY.strike(joinNames(shown)) },
      ...(scene.spendTotal
        ? [
            {
              key: "total",
              attr: "data-battle-total",
              text: BATTLE_COPY.total(scene.spendTotal.fight, scene.spendTotal.wild),
            },
          ]
        : []),
    ];
  }
  if (scene.stage === "actions") {
    const lines: Line[] = openingLines(scene);
    // A silent hero no iPad can pick for has a line of their own below, so this one leaves them out.
    const alone = scene.pickFor.filter((offer) => offer.shownTo.length === 0);
    const waiting = scene.waiting
      .filter((id) => !alone.some((offer) => offer.heroId === id))
      .map((id) => nameOf(scene, id));
    if (waiting.length > 0) {
      lines.push({
        key: "waiting",
        attr: "data-battle-waiting",
        text: BATTLE_COPY.waiting(joinNames(waiting)),
      });
    }
    for (const hero of scene.heroes) {
      if (hero.picked) {
        lines.push({
          key: `picked-${hero.heroId}`,
          attr: "data-battle-picked",
          text: BATTLE_COPY.picked(hero.name),
        });
      }
    }
    if (scene.spendTotal) {
      lines.push({
        key: "total",
        attr: "data-battle-total",
        text: BATTLE_COPY.total(scene.spendTotal.fight, scene.spendTotal.wild),
      });
    }
    // The board is never input (DEC-278): it names the hero and offers nothing.
    for (const offer of alone) {
      lines.push({
        key: `pick-for-${offer.heroId}`,
        attr: "data-board-pick-for",
        text: BATTLE_COPY.waitingOnHero(offer.name),
      });
    }
    return lines;
  }
  return [];
};

/**
 * Pure transition for `BattleHorn`:
 * - Initial mount (`seen === undefined`): records `battleId` without playing (reload/Continue quiet,
 *   even when mounted while paused).
 * - `battleId === null` or unchanged `battleId === seen`: never replays (keeps last `seen` across
 *   transient `null` and pause/unpause).
 * - New `battleId` while `paused === true`: defers without marking seen, so unpausing plays once.
 */
export const nextHornPlay = (
  seen: string | null | undefined,
  battleId: string | null,
  paused: boolean,
): { seen: string | null; play: boolean } => {
  if (seen === undefined) return { seen: battleId, play: false };
  if (battleId === null || battleId === seen) return { seen, play: false };
  if (paused) return { seen, play: false };
  return { seen: battleId, play: true };
};

/**
 * The battle's opening sound plays once at its start (CUE-010), from the running story's pack: a
 * compiled story holds its own sound, or the base pack's when it has none. It plays only on a battle
 * this page saw begin: a board that loads in the middle of one (a reload, a Continue) stays quiet,
 * and pausing/unpausing never replays it. A refused play is a warning, not an error.
 * `data-cue-plays` counts the plays for the e2e.
 */
export function BattleHorn({
  battleId,
  paused = false,
  packId,
  origin,
}: {
  battleId: string | null;
  /** True while a pause overlay is up: never replays on unpause, and defers an unseen battle until unpaused. */
  paused?: boolean;
  /** The running story's pack; null while no beat has said which it is. */
  packId: string | null;
  origin?: string;
}) {
  // The last pack named stays: a new address would cut off a sound that is playing.
  const [soundPack, setSoundPack] = useState(packId);
  if (packId !== null && packId !== soundPack) setSoundPack(packId);
  const seen = useRef<string | null | undefined>(undefined);
  const plays = useRef(0);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const step = nextHornPlay(seen.current, battleId, paused);
    seen.current = step.seen;
    if (!step.play) return;
    plays.current += 1;
    const node = audio.current;
    if (!node) return;
    node.setAttribute("data-cue-plays", String(plays.current));
    node.currentTime = 0;
    node.play().catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      void reportPageLog({
        level: "warn",
        code: "battle-horn",
        message: `The battle sound ${HORN_ASSET_ID} did not play: ${detail}`,
        source: "board",
      });
    });
  }, [battleId, paused]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: a one-shot sound cue has no speech to caption
    <audio
      ref={audio}
      data-battle-cue={HORN_ASSET_ID}
      data-cue-plays="0"
      preload="none"
      src={packedFileUrl(soundPack ?? "base", HORN_ASSET_ID, origin ?? "")}
    />
  );
}

/**
 * The last round's result, kept for the choice that follows it (#1190): the table decides Fight or
 * Retreat with the blow it just took still in front of it. It is what this page saw, so a board that
 * loads between rounds shows none.
 */
const useLastRound = (scene: Scene): { kind: string; text: string } | null => {
  const [last, setLast] = useState<{ battleId: string; kind: string; text: string } | null>(null);
  const kind = scene.beat?.kind;
  const text = kind === "round-won" || kind === "round-lost" ? beatLine(scene) : null;
  useEffect(() => {
    if (kind && text) setLast({ battleId: scene.battleId, kind, text });
  }, [scene.battleId, kind, text]);
  return last && last.battleId === scene.battleId ? last : null;
};

/**
 * UI-026 on the TV (C4/09, #1190): the foe fills the scene, with the party at its feet and the line
 * for the step the battle is on between them. Display only; the choices are on the iPads (C4/10).
 * Each result beat has a look of its own (`scenes.css`, by `data-battle-beat`) and no Next: it moves
 * on by itself (Q-C4-17).
 */
export function BattleScene({
  scene,
  framed = true,
  place = "road",
  room = null,
  volume = 1,
  onLineEnd,
}: {
  scene: Scene;
  /** False in the Tower's view half, where the scene has the half and not the frame (C5/07). */
  framed?: boolean;
  place?: BattlePlace;
  /** The host's room, when it is the one this battle stands in. */
  room?: StageRoomView | null;
  /** The board's voice level, 0 to 1. */
  volume?: number;
  /** Sends a narration line's end to the host. False means it did not go. */
  onLineEnd?: ((lineId: string) => boolean) | undefined;
}) {
  const picture = useRoomPicture(room);
  const lines = stepLines(scene);
  const attack = scene.attack ? attackWords(scene.attack, Boolean(scene.foe.boss)) : null;
  const firstStrike = firstStrikeWords(scene);
  const lastStand = lastStandWords(scene);
  const odds =
    scene.odds && !scene.beat ? (
      <p className="bt-foe-odds" data-battle-odds={scene.odds}>
        {BATTLE_COPY.odds(scene.odds)}
      </p>
    ) : null;
  const lastRound = useLastRound(scene);
  const cursed = scene.heroes.filter((hero) => hero.cursed && !hero.out);
  const endBeat = scene.beat !== null && isEndBeat(scene.beat.kind);
  const won = scene.beat?.kind === "reward" || scene.beat?.kind === "taken";
  const voiceKey = beatVoiceKey(scene);
  const drawn = lines.map((line) => (
    <p
      key={line.key}
      // The hero's own row says Ready on screen; the sentence stays for a screen reader.
      className={line.attr === "data-battle-picked" ? "bt-visually-hidden" : undefined}
      {...{ [line.attr]: "" }}
    >
      {line.text}
    </p>
  ));
  // A result, and Fight or Retreat? with its warning, are the scene's heading.
  const onTop =
    lines.length > 0 &&
    (scene.beat !== null || (scene.stage === "choice" && scene.warn.length > 0));
  return (
    <section
      {...screenMark(BATTLE_SCREEN, battleVariant(scene), {
        round: scene.round,
        foe: scene.foe.id,
        heroes: scene.heroes.length,
        cursed: cursed.length,
        guardianOf: scene.foe.guardianOf,
      })}
      className="bt-battle"
      data-battle-scene={scene.stage}
      data-battle-round={scene.round}
      data-battle-beat={scene.beat?.kind ?? undefined}
      data-battle-size={framed ? "full" : "half"}
      data-boss={scene.foe.boss ? "" : undefined}
      data-boss-shake={bossShakes(scene) ? "" : undefined}
    >
      <div className="bt-battle-stage" role="status">
        <FoePanel scene={scene} heading={onTop ? drawn : undefined} room={picture} place={place}>
          <div className="bt-battle-lines" data-battle-lines="">
            {/* DEC-979: the attack coming this round, before the iPads are asked. */}
            {/* @bt-visual-ignore: the attack stands on the "actions" look */}
            {attack ? (
              <div className="bt-battle-attack" data-battle-attack={scene.attack?.kind}>
                <p data-attack-name="">{attack.name}</p>
                <p data-attack-consequence="">{attack.consequence}</p>
                {odds}
              </div>
            ) : (
              odds
            )}
            {/* @bt-visual-ignore: the Last Stand's reward is optional copy over the first attack */}
            {lastStand ? <p data-last-stand={scene.lastStand?.opener}>{lastStand}</p> : null}
            {/* @bt-visual-ignore: the first strike is optional copy over the first choice */}
            {firstStrike ? (
              <div className="bt-battle-stance" data-stance={scene.firstStrike?.by}>
                <strong>
                  {scene.firstStrike?.by === "party" ? BATTLE_COPY.bold : BATTLE_COPY.onGuard}
                </strong>
                <p data-first-strike={scene.firstStrike?.by}>{firstStrike}</p>
              </div>
            ) : null}
            {/* @bt-visual-ignore: the last round's line is optional copy over the choice */}
            {scene.stage === "choice" && !scene.beat && lastRound ? (
              <p data-last-round={lastRound.kind}>{lastRound.text}</p>
            ) : null}
            {onTop ? null : drawn}
            {cursed.map((hero) => (
              <p key={hero.heroId} data-cursed-line={hero.heroId}>
                {FOE_COPY.cursedLine(hero.name, hero.cursed?.total ?? 0)}
              </p>
            ))}
            {/* @bt-visual-ignore: the tick shows on the round beats, named by their variant */}
            {scene.beat && !endBeat ? <p data-battle-tick="">{BATTLE_COPY.tick}</p> : null}
          </div>
          {/* @bt-visual-ignore: the reward is the "reward" and "taken" variants */}
          {endBeat && won ? <BattleReward scene={scene} /> : null}
          {/* @bt-visual-ignore: the result is the "retreat", "fall" and "game-lost" variants */}
          {endBeat && !won ? <RetreatResult scene={scene} /> : null}
        </FoePanel>
      </div>
      {/* @bt-visual-ignore: the phase sound has no picture; the shake is the "boss-phase" variant */}
      {scene.foe.boss ? <BossPhaseCue scene={scene} /> : null}
      {/* @bt-visual-ignore: the hit sound has no picture */}
      <HitCue scene={scene} volume={volume} />
      {/* @bt-visual-ignore: the voice draws nothing; it only plays the clip */}
      {voiceKey && scene.beat?.lineId ? (
        <OutcomeVoice
          key={voiceKey}
          lineId={scene.beat.lineId}
          holdMs={scene.beat.holdMs}
          volume={volume}
          onEnd={onLineEnd}
        />
      ) : null}
    </section>
  );
}
