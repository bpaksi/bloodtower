"use client";

import type { BattleScene, DeviceView } from "bloodtower-protocols";

/** Copy table, C4/11 (Loremaster 2026-11-12). Words in braces are filled in by the app. */
export const TAKER_COPY = {
  give: (hero: string) => `Give to ${hero}`,
  seeBoard: "See the Story board.",
  tick: "Moves on by itself.",
} as const;

/** The help sheet of every C4/11 state (Copy `help.reward-and-retreat`). */
export const REWARD_HELP_SCREEN = "reward-and-retreat";

const END_BEATS: readonly string[] = ["reward", "taken", "retreat", "fall"];

/** True while the battle shows one of C4/11's states: the reward Reveal, Card taken, retreat, fall. */
export const showsBattleEnd = (scene: BattleScene): boolean =>
  scene.beat !== null && scene.end !== null && END_BEATS.includes(scene.beat.kind);

/**
 * The reward's own states, drawn by RewardTaker. The retreat and fall results keep the round
 * picker's body (C4/10 EV-05: the group's Retreat and both buttons off), with the tick under it.
 */
export const showsRewardTaker = (scene: BattleScene): boolean =>
  showsBattleEnd(scene) && (scene.beat?.kind === "reward" || scene.beat?.kind === "taken");

/** "Moves on by itself." under a C4/11 state that has no button (Q-C4-17). */
export function EndTick() {
  return <p data-battle-tick="">{TAKER_COPY.tick}</p>;
}

/**
 * UI-040 on the iPad (C4/11): while the reward Reveal waits, one "Give to {hero}" per present hero;
 * the first press from any iPad of the group gives the card. Every other C4/11 state (Card taken,
 * the retreat and fall results, a Reveal with no pick) has no button: it points at the board and
 * moves on by itself. The buttons are the host's offered actions; a closed pick has none to press.
 */
export function RewardTaker({
  view,
  scene,
  live,
  onAct,
}: {
  view: DeviceView;
  scene: BattleScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const end = scene.end;
  const picking = scene.beat?.kind === "reward" && scene.beat.waitsForPick && end?.card;
  if (!picking || !end?.card) {
    return (
      <section className="bt-round-picker" data-reward-taker="board">
        <p data-see-board="">{TAKER_COPY.seeBoard}</p>
        <p data-battle-tick="">{TAKER_COPY.tick}</p>
      </section>
    );
  }
  return (
    <section className="bt-round-picker" data-reward-taker="give">
      <h2 data-reward-card={end.card.id}>{end.card.name}</h2>
      {end.give.map((row) => {
        const action = view.actions.find((offer) => offer.promptId === row.promptId);
        return (
          <button
            key={row.promptId}
            type="button"
            className="bt-secondary"
            data-give={row.heroId}
            data-prompt-id={row.promptId}
            data-action-id="battle"
            data-action="battle"
            disabled={!live || !action?.open}
            onClick={() => onAct(row.promptId, "battle")}
          >
            {TAKER_COPY.give(row.name)}
          </button>
        );
      })}
    </section>
  );
}
