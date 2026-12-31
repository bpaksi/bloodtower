"use client";

import type { BoardView } from "bloodtower-protocols";
import { useState } from "react";

type Band = NonNullable<NonNullable<BoardView["table"]>["objectives"]>;

/**
 * DEC-1039: what the party does next, under the caption band on every play scene. A story with no
 * objectives has no band. The Ultimate Goal glows once when it changes, and a side job once as its
 * last day begins (DEC-1042); each then keeps its new look.
 */
export function ObjectiveBand({ objectives }: { objectives: Band }) {
  const { current, side, goal, goalChanged } = objectives;
  // A board opened after the change shows the new goal without the glow: it is not news then.
  const [changedAtMount] = useState(goalChanged);
  const [lastDayAtMount] = useState(side?.lastDay ? side.line : null);
  return (
    <section className="bt-v4-objectives" data-objectives="" aria-label="Objectives">
      <div className="bt-v4-objective" data-objective="current">
        <b>Current objective</b>
        <p data-objective-line="">{current}</p>
      </div>
      {side ? (
        // One job can follow another here, each on its own last day, so each has its own glow.
        <div
          key={side.line}
          className={
            side.lastDay && side.line !== lastDayAtMount
              ? "bt-v4-objective is-turning"
              : "bt-v4-objective"
          }
          data-objective="side"
          data-last-day={side.lastDay}
        >
          <b>Side objective</b>
          <p data-objective-line="">
            {side.line}
            {side.countdown ? <span data-countdown=""> {side.countdown}</span> : null}
          </p>
        </div>
      ) : null}
      <div
        className={
          goalChanged && !changedAtMount ? "bt-v4-objective is-turning" : "bt-v4-objective"
        }
        data-objective="goal"
        data-goal-changed={goalChanged}
        aria-live="polite"
      >
        <b>Ultimate goal</b>
        <p data-objective-line="">{goal}</p>
      </div>
    </section>
  );
}
