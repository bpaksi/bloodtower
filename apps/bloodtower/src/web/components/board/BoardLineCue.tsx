"use client";

import type { BattleScene, BoardView, LastChoiceScene } from "bloodtower-protocols";
import { useEffect, useRef, useState } from "react";
import { reportAudioStartRefused } from "../../lib/audio/audioError.ts";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { DEFAULT_PACK_ID } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { showsBossOpening } from "./BattleScene";

type Quest = NonNullable<NonNullable<NonNullable<BoardView["table"]>["building"]>["quest"]>;

/** A voiced line could not be played. Logged and toasted. */
export const BOARD_LINE_AUDIO = "board-line-audio";

/**
 * A line the board speaks over a step that waits for a press (#463): a quest's opening while its
 * choice is open, the Warden's opening with the first Fight or Retreat, and the last choice's line
 * or the tie's while the vote is open. The host waits for nothing: the step ends on its presses.
 * `key` names the step, so the line plays once for each step.
 */
export type BoardCue = { key: string; lineId: string };

/** The one press-step line on the board now, or null. Waited lines are their scene's own. */
export const boardCueOf = ({
  quest,
  battle,
  lastChoice,
}: {
  quest: Quest | null;
  battle: BattleScene | null;
  lastChoice: LastChoiceScene | null;
}): BoardCue | null => {
  if (lastChoice?.line) return { key: `last-choice-${lastChoice.round}`, lineId: lastChoice.line };
  const opening = battle?.foe.boss?.openingLine;
  if (battle && opening && showsBossOpening(battle)) {
    return { key: `boss-opening-${battle.battleId}`, lineId: opening };
  }
  if (!battle && quest?.phase === "choose" && quest.voice && !quest.voice.waits) {
    return { key: `quest-${quest.questId}-opening`, lineId: quest.voice.lineId };
  }
  return null;
};

/** The step this page last saw; `undefined` until the first view, which is never played. */
export type SeenCue = string | null | undefined;

/**
 * What a new view does to the line (the horn's rule, CUE-010). A step this page saw begin starts
 * its line; one already on the first view (a reload, a Continue) stays quiet. A held board (a
 * pause, a hint Scroll) stops the line and forgets nothing, so it does not start again after.
 * A step that ends stops its line, so two voices never speak at once.
 */
export const cueOnView = (
  seen: SeenCue,
  cue: BoardCue | null,
  hold: boolean,
): { seen: SeenCue; play: "start" | "stop" | "keep" } => {
  if (hold) return { seen, play: "stop" };
  const key = cue?.key ?? null;
  if (seen === key) return { seen, play: "keep" };
  if (seen === undefined || cue === null) return { seen: key, play: "stop" };
  return { seen: key, play: "start" };
};

/** One play of one line, from its mount; unmounting stops it. */
function CueAudio({ cue, volume }: { cue: BoardCue; volume: number }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  // Runs once per mount; another line is another mount (keyed by the step).
  // biome-ignore lint/correctness/useExhaustiveDependencies: one play per mount.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = Math.min(1, Math.max(0, volume));
    audio.play().catch((error: unknown) => {
      const name = error instanceof Error ? error.name : "";
      if (name === "NotAllowedError") {
        reportAudioStartRefused(error);
        return;
      }
      if (name === "AbortError") {
        void reportPageLog({
          level: "debug",
          code: BOARD_LINE_AUDIO,
          message: `The line ${cue.lineId} stopped before it started.`,
          source: "board",
        });
        return;
      }
      const detail = error instanceof Error ? error.message : String(error);
      void reportPageLog({
        level: "error",
        code: BOARD_LINE_AUDIO,
        message: `The line ${cue.lineId} could not start: ${detail || name || "unknown error"}. Its caption shows.`,
        source: "board",
      });
    });
    return () => audio.pause();
  }, []);
  return (
    // biome-ignore lint/a11y/useMediaCaption: the step's caption is the line's text.
    <audio
      ref={audioRef}
      data-board-line={cue.lineId}
      preload="auto"
      src={packedFileUrl(DEFAULT_PACK_ID, cue.lineId)}
      onError={(event) => {
        const code = event.currentTarget.error?.code;
        void reportPageLog({
          level: "error",
          code: BOARD_LINE_AUDIO,
          message: `The line ${cue.lineId} could not be played${code ? ` (media error ${code})` : ""}. Its caption shows.`,
          source: "board",
        });
      }}
    />
  );
}

/**
 * The board's voice for a press step (#463), played once from the board's speakers at the voice
 * level. A line that cannot play is logged and toasted; its caption is on screen either way.
 */
export function BoardLineCue({
  cue,
  hold,
  volume,
}: {
  cue: BoardCue | null;
  /** A pause or a hint Scroll holds the board: nothing plays. */
  hold: boolean;
  /** The board's voice level, 0 to 1. */
  volume: number;
}) {
  const seen = useRef<SeenCue>(undefined);
  const [playing, setPlaying] = useState<BoardCue | null>(null);
  const key = cue?.key ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the step's key names the cue.
  useEffect(() => {
    const next = cueOnView(seen.current, cue, hold);
    seen.current = next.seen;
    if (next.play === "start") setPlaying(cue);
    else if (next.play === "stop") setPlaying(null);
  }, [key, hold]);
  return playing ? <CueAudio key={playing.key} cue={playing} volume={volume} /> : null;
}
