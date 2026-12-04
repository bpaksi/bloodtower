"use client";

import type { BoardView } from "bloodtower-protocols";
import { PACK_COVER_FILE, packStillImageUrl } from "../../lib/packAsset";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { DialogFrame } from "./DialogFrame";
import { OutcomeVoice } from "./OutcomeVoice.tsx";

export type Outcome = NonNullable<NonNullable<BoardView["table"]>["outcome"]>;

/** Visual testing (#867): the outcome scene's stages. */
export const OUTCOME_VISUAL_STATES = ["scene", "closing", "summary"] as const;
export const OUTCOME_SCREEN = defineScreen({
  screen: "c3.16-outcome",
  role: "storyboard",
  variants: OUTCOME_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/OutcomeScene.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C3/16-outcome-scene/mockup.html",
});

/**
 * SCR-018 on the Story board (C3/16): the win or loss outcome scene (ending painting + Loremaster
 * caption), the closing line on a win (chapter-1 or finale), and the one-line summary before
 * Game stats. No button: the host moves on when narration or cue ends, or after `holdMs`.
 * A packed narration clip plays here and its end is sent to the host (#684). Styles are local to
 * this file.
 */
export function OutcomeScene({
  outcome,
  volume = 1,
  onLineEnd,
}: {
  outcome: Outcome;
  /** The board's voice level, 0 to 1. */
  volume?: number;
  /** Sends a narration line's end to the host. False means it did not go. */
  onLineEnd?: ((lineId: string) => boolean) | undefined;
}) {
  if (outcome.stage === "summary") {
    return (
      <DialogFrame
        {...screenMark(OUTCOME_SCREEN, "summary", {
          outcome: outcome.outcome,
          sceneId: outcome.sceneId,
        })}
        size="compact"
        className="bt-ink-in"
        data-outcome-scene={outcome.sceneId}
        data-outcome-stage="summary"
        data-outcome={outcome.outcome}
        data-hold-ms={outcome.holdMs}
        role="status"
        style={{ textAlign: "center" }}
      >
        <p
          data-outcome-summary=""
          data-dialog-line=""
          style={{ fontSize: "1.6em", margin: "0.4em 0" }}
        >
          {outcome.summary}
        </p>
      </DialogFrame>
    );
  }

  return (
    <DialogFrame
      {...screenMark(OUTCOME_SCREEN, outcome.stage, {
        outcome: outcome.outcome,
        sceneId: outcome.sceneId,
        reason: outcome.reason,
      })}
      className="bt-ink-in"
      data-outcome-scene={outcome.sceneId}
      data-outcome-stage={outcome.stage}
      data-outcome={outcome.outcome}
      data-outcome-reason={outcome.reason ?? undefined}
      data-outcome-closing={outcome.closingId ?? undefined}
      data-cue={outcome.cue ?? undefined}
      data-outcome-line={outcome.lineId ?? undefined}
      data-hold-ms={outcome.holdMs}
      role="status"
      style={{ textAlign: "center" }}
    >
      {/* @bt-visual-ignore: the voice draws nothing; it only plays the clip */}
      {outcome.clip && outcome.lineId ? (
        <OutcomeVoice
          key={outcome.lineId}
          lineId={outcome.lineId}
          holdMs={outcome.holdMs}
          volume={volume}
          onEnd={onLineEnd}
        />
      ) : null}
      <div style={{ position: "relative" }}>
        {/* biome-ignore lint/performance/noImgElement: pack stills are static files on the session host */}
        <img
          data-painting=""
          data-dialog-art=""
          src={packStillImageUrl(PACK_COVER_FILE)}
          alt=""
          style={{ width: "100%", aspectRatio: "16 / 9", objectFit: "cover", display: "block" }}
        />
      </div>
      {/* @bt-visual-ignore: the caption is optional copy under the painting */}
      {outcome.caption ? (
        <p
          data-outcome-caption=""
          data-dialog-line=""
          style={{ fontSize: "1.5em", margin: "0.8em 0 0.2em" }}
        >
          {outcome.caption}
        </p>
      ) : null}
    </DialogFrame>
  );
}
