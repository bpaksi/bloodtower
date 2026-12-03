"use client";

import type { DeviceView, TombScene } from "bloodtower-protocols";
import { TOMB_COPY } from "../board/TombBoard.tsx";

type Offered = DeviceView["actions"][number];

/** Every Tomb button rides the one action id: the prompt id says which. */
export const TOMB_ACTION_ID = "tomb";

export const isTombButton = (action: Offered): boolean => action.actionId === TOMB_ACTION_ID;

/** The Tomb on the iPad, when this iPad is playing and a group is in one. */
export const tombSceneFor = (view: DeviceView): TombScene | null =>
  view.screen === "play" ? (view.table?.tomb ?? null) : null;

const holdsOne = (view: DeviceView, tomb: TombScene): boolean =>
  view.heroes.some((hero) => tomb.heroIds.includes(hero.id));

/**
 * DEC-591 on the acting group's iPad: three corridor cards with Listen, Bold and On guard, and
 * Leave; the Pit's and the Signet's one-hero pick. A battle brings its own buttons (C4/10).
 * The buttons are the host's offered actions, so a press the host did not offer cannot be sent.
 */
export function TombPicker({
  view,
  tomb,
  live,
  onAct,
}: {
  view: DeviceView;
  tomb: TombScene;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const mine = holdsOne(view, tomb);
  const press = (promptId: string | null, label: string, kind: string, primary = false) => {
    const action = view.actions.find((row) => row.promptId === promptId);
    if (!action) return null;
    return (
      <button
        key={kind}
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        data-tomb-press={kind}
        data-prompt-id={action.promptId}
        data-action-id={action.actionId}
        data-action={action.actionId}
        disabled={!live || !action.open}
        onClick={() => onAct(action.promptId, action.actionId)}
      >
        {label}
      </button>
    );
  };
  const seeBoard = (auto: boolean) => (
    <section className="bt-tomb-picker" data-tomb-picker="board">
      <h2 data-see-board="">{TOMB_COPY.seeBoard}</h2>
      {auto ? <p data-tick-auto="">{TOMB_COPY.auto}</p> : null}
    </section>
  );

  // The battle's picker draws itself; between its states this one stays out of the way.
  if (tomb.view === "battle") return null;
  if (!mine) return seeBoard(false);

  if (tomb.view === "trap") {
    const victims = tomb.trap?.victims ?? [];
    if (victims.length === 0) return seeBoard(true);
    return (
      <section className="bt-tomb-picker" data-tomb-picker="pit">
        <h2 data-tomb-title="">{TOMB_COPY.pitTitle}</h2>
        <p data-tomb-pit-line="">{TOMB_COPY.trapLine.pit}</p>
        {victims.map((pick) => press(pick.promptId, pick.name, `victim-${pick.heroId}`))}
      </section>
    );
  }
  if (tomb.view === "signet") {
    return (
      <section className="bt-tomb-picker" data-tomb-picker="signet">
        <h2 data-tomb-title="">{TOMB_COPY.signetTitle}</h2>
        {tomb.signet?.picks.map((pick) => press(pick.promptId, pick.name, `signet-${pick.heroId}`))}
      </section>
    );
  }
  if (tomb.view === "exit") {
    return (
      <section className="bt-tomb-picker" data-tomb-picker="exit">
        <h2 data-tomb-title="">{TOMB_COPY.exitTitle}</h2>
        {press(tomb.leave, TOMB_COPY.leave, "leave", true)}
      </section>
    );
  }
  // At the guardian's door only that corridor is asked about (DEC-620).
  const threshold = tomb.view === "threshold";
  const cards = threshold ? tomb.corridors.filter((corridor) => corridor.open) : tomb.corridors;
  return (
    <section className="bt-tomb-picker" data-tomb-picker={tomb.view}>
      <h2 data-tomb-title="">{TOMB_COPY.chooseWay}</h2>
      {tomb.heard ? <p data-tomb-listen-line="">{TOMB_COPY.listenLine}</p> : null}
      {cards.map((corridor) => {
        const name = TOMB_COPY.direction[corridor.direction];
        return (
          <div
            key={corridor.direction}
            className="bt-tomb-card"
            data-corridor={corridor.direction}
            data-open={corridor.open ? "true" : "false"}
          >
            <p className="bt-label">{name}</p>
            {corridor.open ? (
              <div className="bt-tomb-card__presses">
                {press(corridor.listen, TOMB_COPY.listen, "listen")}
                {corridor.listened && !threshold ? (
                  <button type="button" className="bt-secondary" disabled data-tomb-struck="">
                    <s>{TOMB_COPY.bold}</s>
                  </button>
                ) : (
                  press(corridor.bold, TOMB_COPY.bold, "bold")
                )}
                {press(corridor.guard, TOMB_COPY.guard, "guard")}
              </div>
            ) : (
              <p data-tomb-wall="">{TOMB_COPY.wall}</p>
            )}
          </div>
        );
      })}
      {press(tomb.leave, TOMB_COPY.leave, "leave")}
    </section>
  );
}
