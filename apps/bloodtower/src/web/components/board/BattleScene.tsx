"use client";

import type { BattleScene as Scene } from "bloodtower-protocols";
import { useEffect, useRef } from "react";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { BattleReward } from "./BattleReward";
import { DialogFrame } from "./DialogFrame";
import { FOE_COPY, FoePanel, joinNames } from "./FoePanel";
import { RetreatResult } from "./RetreatResult";

/** Copy table, C4/09 and C4/10 (Loremaster 2026-11-12). Words in braces are filled in by the app. */
export const BATTLE_COPY = {
  prompt: "Fight or Retreat?",
  waiting: (names: string) => `Waiting on: ${names}.`,
  picked: (name: string) => `${name} has picked.`,
  won: (round: number, hero: string, cut: number) => `Round ${round}: ${hero} struck for ${cut}.`,
  lost: (round: number, hero: string) => `Round ${round}: the foe hit ${hero}.`,
  victory: "The foe falls. Victory.",
  tick: "Moves on by itself.",
  // C4/10 Copy `button.pick-for` and `ipad.pick-for.note`, drawn on the board for a solo hero (DEC-928).
  pickFor: (hero: string) => `Pick for ${hero}`,
  pickForNote: "Sets Guard, or a normal attack if they cannot Guard.",
  warning: (names: string) => `${names}: two corruptions. A third ends the game.`,
} as const;

/** The close's beats, drawn by C4/11's BattleReward and RetreatResult, not by a line here. */
const END_BEATS: readonly string[] = ["reward", "taken", "retreat", "fall"];

/** SND-037, the horn (CUE-010). The board plays it when no tower is linked (Q-C4-14). */
export const HORN_ASSET_ID = "snd.battle_start";

const nameOf = (scene: Scene, heroId: string | null): string =>
  scene.heroes.find((hero) => hero.heroId === heroId)?.name ?? "";

/** The one result line of a beat, or null. */
export const beatLine = (scene: Scene): string | null => {
  const beat = scene.beat;
  if (!beat) return null;
  switch (beat.kind) {
    case "round-won":
      return BATTLE_COPY.won(beat.round, nameOf(scene, beat.heroId), beat.cut ?? 0);
    case "round-lost":
      return BATTLE_COPY.lost(beat.round, nameOf(scene, beat.heroId));
    case "victory":
      return BATTLE_COPY.victory;
    case "reward":
    case "taken":
    case "retreat":
    case "fall":
    case "game-lost":
      return null;
  }
};

/** The line under the foe panel for the step the battle is on (the board's words, Copy `board.*`). */
const stepLines = (scene: Scene): { key: string; attr: string; text: string }[] => {
  if (scene.beat) {
    const text = beatLine(scene);
    return text ? [{ key: "beat", attr: "data-battle-result", text }] : [];
  }
  if (scene.stage === "choice") {
    const lines: { key: string; attr: string; text: string }[] = [
      { key: "prompt", attr: "data-battle-prompt", text: BATTLE_COPY.prompt },
    ];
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
  if (scene.stage === "actions") {
    const lines: { key: string; attr: string; text: string }[] = [];
    const waiting = scene.waiting.map((id) => nameOf(scene, id));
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
    // DEC-928: with no other iPad to show it on (a solo hero), Pick for shows on the Story board.
    for (const offer of scene.pickFor) {
      if (offer.shownTo.length > 0) continue;
      lines.push({
        key: `pick-for-${offer.heroId}`,
        attr: "data-board-pick-for",
        text: `${BATTLE_COPY.pickFor(offer.name)}. ${BATTLE_COPY.pickForNote}`,
      });
    }
    return lines;
  }
  return [];
};

/**
 * The horn plays once at the battle's start (CUE-010). It plays only on a battle this page saw
 * begin: a board that loads in the middle of one (a reload, a Continue) stays quiet. With no
 * tower the board speaker plays it (Q-C4-14); the file is not packed yet, so a refusal is a
 * warning, not an error. `data-cue-plays` counts the plays for the e2e.
 */
export function BattleHorn({ battleId, origin }: { battleId: string | null; origin?: string }) {
  const seen = useRef<string | null | undefined>(undefined);
  const plays = useRef(0);
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const previous = seen.current;
    seen.current = battleId;
    if (previous === undefined || battleId === null || previous === battleId) return;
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
        message: `The horn ${HORN_ASSET_ID} did not play: ${detail}. It is not packed yet.`,
        source: "board",
      });
    });
  }, [battleId]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: a one-shot sound cue has no speech to caption
    <audio
      ref={audio}
      data-battle-cue={HORN_ASSET_ID}
      data-cue-plays="0"
      preload="none"
      src={packedFileUrl("base", HORN_ASSET_ID, origin ?? "")}
    />
  );
}

/**
 * UI-026 on the Story board (C4/09): the foe panel, the present heroes and the line for the step
 * the battle is on. Display only; the choices are on the iPads (C4/10). A result beat has no Next:
 * it moves on by itself (Q-C4-17).
 */
export function BattleScene({ scene }: { scene: Scene }) {
  const lines = stepLines(scene);
  const cursed = scene.heroes.filter((hero) => hero.cursed && !hero.out);
  const endBeat = scene.beat !== null && END_BEATS.includes(scene.beat.kind);
  const won = scene.beat?.kind === "reward" || scene.beat?.kind === "taken";
  return (
    <section
      className="bt-battle"
      data-battle-scene={scene.stage}
      data-battle-round={scene.round}
      data-battle-beat={scene.beat?.kind ?? undefined}
    >
      <DialogFrame size="default" className="bt-ink-in" role="status">
        <FoePanel scene={scene} />
        <div className="bt-battle-lines" data-battle-lines="">
          {lines.map((line) => (
            <p key={line.key} {...{ [line.attr]: "" }}>
              {line.text}
            </p>
          ))}
          {cursed.map((hero) => (
            <p key={hero.heroId} data-cursed-line={hero.heroId}>
              {FOE_COPY.cursedLine(hero.name, hero.cursed?.total ?? 0)}
            </p>
          ))}
          {scene.beat && !endBeat ? <p data-battle-tick="">{BATTLE_COPY.tick}</p> : null}
        </div>
        {endBeat && won ? <BattleReward scene={scene} /> : null}
        {endBeat && !won ? <RetreatResult scene={scene} /> : null}
      </DialogFrame>
    </section>
  );
}
