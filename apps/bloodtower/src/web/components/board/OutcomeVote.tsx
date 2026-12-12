"use client";

import type { LastChoiceScene } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { HeroIcon } from "../HeroIcon.tsx";
import { DialogFrame } from "./DialogFrame";

/** Copy table, C5/09 (Loremaster 2026-10-31). Words in braces are filled in by the app. */
export const VOTE_COPY = {
  line: [
    "The Warden falls. Beneath the keep lies the shard he swore to guard.",
    "Shatter it for good, or swear his oath and guard it in his place.",
  ],
  together: "Choose together.",
  waitingOn: (heroes: string) => `Waiting on: ${heroes}.`,
  hasVoted: (hero: string) => `${hero} has voted.`,
  tie: "A tie. Vote once more.",
  ipadHeading: "Your vote",
  ipadLabel: "Last choice",
  ipadAgain: "Vote again",
  seeBoard: "See the Story board.",
  /** DEC-954's offer, the words of its card. */
  voteFor: (hero: string) => `Vote for ${hero}`,
} as const;

/** Visual testing (#867): the board's looks while the last choice is asked. */
export const OUTCOME_VOTE_VISUAL_STATES = ["ask", "ticks", "tie"] as const;
export const OUTCOME_VOTE_SCREEN = defineScreen({
  screen: "c5.09-last-choice",
  role: "storyboard",
  variants: OUTCOME_VOTE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/OutcomeVote.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C5/09-finale-and-endings/mockup.html",
});

const InfoIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="32"
    height="32"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M12 10.5v6.5M10.5 17h3" />
    <circle cx="12" cy="7.3" r=".6" fill="currentColor" />
  </svg>
);

const CheckIcon = () => (
  <svg
    viewBox="0 0 24 24"
    width="32"
    height="32"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4.5 12.5 9.5 17.5 19.5 6.5" />
  </svg>
);

/**
 * The last choice on the Story board (C5/09): the line and both options, then who has voted. It
 * never shows what anyone chose. A solo hero's "Vote for" offer has no other iPad to go to, so it
 * is shown here (DEC-954); the board takes no input (DEC-278). A larger party held on one iPad has
 * its own buttons there, so the board only names who it waits on, once, as Pick for does.
 */
export function OutcomeVote({ choice }: { choice: LastChoiceScene }) {
  const voted = choice.voters.filter((voter) => voter.voted);
  const waiting = choice.voters.filter((voter) => !voter.voted);
  const ticking = voted.length > 0;
  const variant = ticking ? "ticks" : choice.round === 2 ? "tie" : "ask";
  const alone = choice.voteFor.filter((offer) => offer.shownTo.length === 0);
  const solo = choice.voters.length === 1;
  const here = solo ? alone : [];
  // With a vote already in, the "Waiting on" line above names them.
  const named = solo || ticking ? [] : alone;
  const options = (
    <ul className="bt-list" data-vote-options="">
      {choice.options.map((option) => (
        <li key={option.id} className="bt-row" data-vote-option={option.id}>
          <InfoIcon />
          <div className="bt-row__main">
            <div className="bt-row__title">{option.label}</div>
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <DialogFrame
      {...screenMark(OUTCOME_VOTE_SCREEN, variant, { round: choice.round })}
      className="bt-ink-in bt-last-choice"
      data-last-choice={variant}
      data-vote-round={choice.round}
      role="status"
    >
      <FightTowerMark />
      {/* @bt-visual-ignore: the tie line follows the round, which is in meta */}
      {choice.round === 2 ? (
        <p className="bt-last-choice__line" data-dialog-line="" data-vote-tie="">
          {VOTE_COPY.tie}
        </p>
      ) : null}
      {/* @bt-visual-ignore: the ticks or the ask is the variant stamped above */}
      {ticking ? (
        <>
          <p className="bt-last-choice__line" data-dialog-line="" data-vote-waiting="">
            {[
              VOTE_COPY.waitingOn(waiting.map((voter) => voter.name).join(", ")),
              ...voted.map((voter) => VOTE_COPY.hasVoted(voter.name)),
            ].join(" ")}
          </p>
          <ul className="bt-list">
            {choice.voters.map((voter) => (
              <li
                key={voter.heroId}
                className={voter.voted ? "bt-row bt-row--selected" : "bt-row"}
                data-voter={voter.heroId}
                data-voted={voter.voted ? "true" : "false"}
              >
                {voter.voted ? <CheckIcon /> : <HeroIcon />}
                <div className="bt-row__main">
                  <div className="bt-row__title">{voter.name}</div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : choice.round === 1 ? (
        <>
          <div data-vote-line="">
            <p className="bt-last-choice__line" data-dialog-line="">
              {VOTE_COPY.line[0]}
            </p>{" "}
            <p className="bt-last-choice__line" data-dialog-line="">
              {VOTE_COPY.line[1]}
            </p>
          </div>
          <p className="bt-last-choice__line" data-dialog-line="" data-vote-together="">
            {VOTE_COPY.together}
          </p>
          {options}
        </>
      ) : null}
      {/* @bt-visual-ignore: a quiet table's one line; the card's variant does not change */}
      {named.length > 0 ? (
        <p className="bt-last-choice__line" data-dialog-line="" data-vote-waiting="">
          {VOTE_COPY.waitingOn(named.map((offer) => offer.name).join(", "))}
        </p>
      ) : null}
      {here.map((offer) => (
        <div key={offer.heroId} data-vote-for={offer.heroId}>
          <p className="bt-last-choice__line">{VOTE_COPY.voteFor(offer.name)}</p>
          {options}
        </div>
      ))}
    </DialogFrame>
  );
}
