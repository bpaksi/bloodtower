"use client";

import { useEffect, useRef } from "react";
import { reportAudioStartRefused } from "../../lib/audio/audioError.ts";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { DEFAULT_PACK_ID } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";

/** The line could not be played, or its end could not be sent. Logged and toasted. */
export const OUTCOME_LINE_AUDIO = "outcome-line-audio";

/**
 * The outcome beat's packed narration clip (#684), played once from the board's speakers. The host
 * waits for its end, so `onEnd` is called when it ends and also, `holdMs` later, when it cannot
 * play: the scene never stands still. An end that could not be sent is sent again after `holdMs`.
 */
export function OutcomeVoice({
  lineId,
  holdMs,
  volume,
  onEnd,
}: {
  lineId: string;
  holdMs: number;
  /** The board's voice level, 0 to 1. */
  volume: number;
  /** Sends the line's end to the host. False means it did not go. */
  onEnd?: ((lineId: string) => boolean) | undefined;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const failed = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const send = useRef(onEnd);
  send.current = onEnd;

  const later = (run: () => void) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(run, holdMs);
  };

  const report = () => {
    // The line is over, one way or another: nothing watches it any more.
    failed.current = true;
    if (timer.current) clearTimeout(timer.current);
    if (!send.current || send.current(lineId)) return;
    void reportPageLog({
      level: "error",
      code: OUTCOME_LINE_AUDIO,
      message: `The end of the line ${lineId} could not be sent. It is sent again shortly.`,
      source: "board",
    });
    later(report);
  };

  const voiceFailed = (message: string) => {
    if (failed.current) return;
    failed.current = true;
    void reportPageLog({ level: "error", code: OUTCOME_LINE_AUDIO, message, source: "board" });
    later(report);
  };

  /**
   * A clip can stall, or be aborted, without ever ending or erring. `holdMs` with no progress ends
   * the wait: the error is logged and toasted and the line's end is sent.
   */
  const watch = () => {
    if (failed.current) return;
    later(() => {
      void reportPageLog({
        level: "error",
        code: OUTCOME_LINE_AUDIO,
        message: `The line ${lineId} made no progress for ${holdMs} ms, so the scene moves on.`,
        source: "board",
      });
      report();
    });
  };

  // Runs once per mount; another line is another mount (keyed by the line id).
  // biome-ignore lint/correctness/useExhaustiveDependencies: one play per mount.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = Math.min(1, Math.max(0, volume));
      watch();
      audio.play().catch((error: unknown) => {
        const name = error instanceof Error ? error.name : "";
        if (name === "NotAllowedError") {
          // No gesture on this page yet. Logged and toasted; the scene holds, then moves on.
          reportAudioStartRefused(error);
          failed.current = true;
          later(report);
          return;
        }
        if (name === "AbortError") {
          void reportPageLog({
            level: "debug",
            code: OUTCOME_LINE_AUDIO,
            message: `The line ${lineId} stopped before it started.`,
            source: "board",
          });
          return;
        }
        const detail = error instanceof Error ? error.message : String(error);
        voiceFailed(`The line ${lineId} could not start: ${detail || name || "unknown error"}.`);
      });
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    // biome-ignore lint/a11y/useMediaCaption: the scene's caption is the line's text.
    <audio
      ref={audioRef}
      data-outcome-audio={lineId}
      preload="auto"
      src={packedFileUrl(DEFAULT_PACK_ID, lineId)}
      onEnded={report}
      onTimeUpdate={watch}
      onError={(event) => {
        const code = event.currentTarget.error?.code;
        voiceFailed(
          `The line ${lineId} could not be played${code ? ` (media error ${code})` : ""}.`,
        );
      }}
    />
  );
}
