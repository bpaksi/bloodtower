"use client";

import type { BoardView } from "bloodtower-protocols";
import { useEffect, useRef } from "react";
import { playCoinCue } from "../../lib/audio/coinCue.ts";
import { joinWarning } from "../../lib/boardView";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { setupProgress } from "../../lib/startupBoard";
import { BoardBackdrop } from "./BoardBackdrop.tsx";
import { DialogFrame } from "./DialogFrame";
import { GearBoardPanel } from "./GearBoardPanel.tsx";

type Chance = NonNullable<BoardView["chance"]>;

/** Visual testing (#867): before the spin, and its result. */
export const CHANCE_VISUAL_STATES = ["waiting", "result"] as const;
export const CHANCE_SCREEN = defineScreen({
  screen: "cu.15-purse-spin",
  role: "storyboard",
  variants: CHANCE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/ChanceSpin.tsx",
});

/** What the board shows for the amount: the number, or "unavailable". Never a zero for a missing value (EV-13). */
export const chanceAmountText = (amount: Chance["amount"]): string | null =>
  amount === null ? null : amount === "unavailable" ? "unavailable" : String(amount);

/**
 * Plays the coin cue when the spin count goes up, never for the count the board arrives with: a
 * board that reloads or reconnects after the spin stays silent (EV-15, nothing plays unasked).
 */
export function useCoinCueOnSpin(cue: number): void {
  const seen = useRef(cue);
  useEffect(() => {
    if (cue > seen.current) playCoinCue();
    seen.current = cue;
  }, [cue]);
}

/**
 * UI-045: the starting-purse step on the Story board. Display only; the iPad presses Spin. Before
 * the spin the board names the step. After it, the result line (copy `chance.result` with the
 * tower, `chance.notower` without). No tower words and no chase drawn here: the tower's lights are
 * the chase, and with no tower the result shows at once.
 */
export function ChanceSpin({ view, chance }: { view: BoardView; chance: Chance }) {
  useCoinCueOnSpin(chance.cue);
  const warning = joinWarning(view);
  const progress = setupProgress(view);
  const amount = chanceAmountText(chance.amount);
  return (
    <main
      {...screenMark(CHANCE_SCREEN, amount === null ? "waiting" : "result", {
        screen: view.screen,
        amount,
      })}
      className="bt-board"
      data-board-mode="startup"
      data-board-layer="startup"
      data-screen={view.screen}
      data-setup-step="starting-purse"
      data-paused={view.gear?.paused ? "true" : "false"}
      data-gear-opens={view.gear?.opens ?? 0}
      data-volume={view.gear?.volume ?? undefined}
    >
      <BoardBackdrop towerConnected={Boolean(view.gear?.towerConnected)} />
      {/* @bt-visual-ignore: the join warning is an overlay on any look; it is in its own text */}
      {warning ? (
        <p className="bt-board-warning" role="status">
          {warning}
        </p>
      ) : null}
      {/* @bt-visual-ignore: the gear panel is an overlay on any look */}
      {view.gear ? <GearBoardPanel gear={view.gear} /> : null}
      <div className="bt-startup-stage">
        <DialogFrame
          className="bt-ink-in"
          id="chance"
          data-startup-dialog=""
          data-panel="chance"
          data-chance={amount === null ? "waiting" : "result"}
        >
          <div data-startup-panel="setup">
            <p className="bt-startup-progress" data-setup-progress="">
              {progress.label}
            </p>
            <h1 className="bt-startup-title" data-chance-title="">
              {chance.title}
            </h1>
            {amount !== null ? (
              <p
                className="bt-startup-cue"
                data-chance-result={amount}
                data-chance-amount={amount}
                role="status"
              >
                {chance.line ?? amount}
              </p>
            ) : null}
          </div>
        </DialogFrame>
      </div>
    </main>
  );
}
