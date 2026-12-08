"use client";

import type { DeviceView, LastChoiceScene } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { VOTE_COPY } from "../board/OutcomeVote.tsx";
import { FightHeading } from "./TowerMark.tsx";

/** Visual testing (#867): what the last choice looks like on an iPad. */
export const VOTE_VISUAL_STATES = ["vote", "see-board"] as const;
export const VOTE_SCREEN = defineScreen({
  screen: "c5.09-vote",
  role: "device",
  variants: VOTE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/device/Vote.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C5/09-finale-and-endings/mockup.html",
});

/** Every press of the last choice rides the one action id. */
export const LAST_CHOICE_ACTION_ID = "last-choice";

/** The last choice on the iPad, while the Tower asks it. */
export const lastChoiceFor = (view: DeviceView): LastChoiceScene | null =>
  view.screen === "play" ? (view.table?.lastChoice ?? null) : null;

/**
 * UI-069 on a hero's iPad (C5/09): one button per option for each hero it holds who has not voted,
 * and "Vote for <hero>" with both options for a silent or absent seat (DEC-954): whoever presses
 * picks. The buttons are the host's offered actions, so a press the host did not offer cannot be
 * sent. Nothing votes by itself.
 */
export function Vote({
  view,
  choice,
  live,
  onAct,
}: {
  view: DeviceView;
  choice: LastChoiceScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const held = view.heroes.map((hero) => hero.id);
  const buttons = (prompts: LastChoiceScene["voters"][number]["prompts"]) =>
    prompts.flatMap(({ optionId, promptId }) => {
      const action = view.actions.find((row) => row.promptId === promptId);
      if (!action) return [];
      return [
        <button
          key={promptId}
          type="button"
          className="bt-secondary"
          data-vote-option={optionId}
          data-prompt-id={action.promptId}
          data-action-id={action.actionId}
          data-action={action.actionId}
          disabled={!live || !action.open}
          onClick={() => onAct(action.promptId, action.actionId)}
        >
          {action.label}
        </button>,
      ];
    });
  const own = choice.voters
    .filter((voter) => held.includes(voter.heroId))
    .flatMap((voter) => buttons(voter.prompts));
  const others = choice.voteFor
    .filter((offer) => offer.shownTo.some((heroId) => held.includes(heroId)))
    .map((offer) => ({ ...offer, buttons: buttons(offer.prompts) }))
    .filter((offer) => offer.buttons.length > 0);
  const variant = own.length > 0 || others.length > 0 ? "vote" : "see-board";
  const label = choice.round === 2 ? VOTE_COPY.ipadAgain : VOTE_COPY.ipadLabel;
  const title =
    variant === "see-board"
      ? VOTE_COPY.seeBoard
      : choice.round === 2
        ? VOTE_COPY.tie
        : VOTE_COPY.ipadHeading;
  return (
    <section
      {...screenMark(VOTE_SCREEN, variant, { round: choice.round })}
      className="flex flex-col gap-3"
      data-last-choice={variant}
      data-vote-round={choice.round}
    >
      <FightHeading label={label}>
        <h2 className="bt-title" data-fight-title="">
          {title}
        </h2>
      </FightHeading>
      {own}
      {others.map((offer) => (
        <div key={offer.heroId} className="flex flex-col gap-3" data-vote-for={offer.heroId}>
          <h3 className="mt-3 text-center text-lg font-medium">{VOTE_COPY.voteFor(offer.name)}</h3>
          {offer.buttons}
        </div>
      ))}
    </section>
  );
}
