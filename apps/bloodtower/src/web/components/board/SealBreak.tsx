"use client";

import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import type { ChapterBeat } from "./ChapterCard";
import { DialogFrame } from "./DialogFrame";
import { OutcomeVoice } from "./OutcomeVoice.tsx";

/** Visual testing (#867): the seal Reveal has one look. */
export const SEAL_BREAK_VISUAL_STATES = ["reveal"] as const;
export const SEAL_BREAK_SCREEN = defineScreen({
  screen: "c3.15-seal-break",
  role: "storyboard",
  variants: SEAL_BREAK_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/SealBreak.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C3/15-chapter-card/mockup.html",
});

/**
 * UI-044's seal Reveal on the Story board (C3/15, DEC-303): the lit seal, its glyph and the boon,
 * right after the next chapter's card, as a story beat (EV-02), with the seal's own line (Q-C4-10).
 * A game's last seal break shows the seal and its line alone (C4/08 EV-07). Tower only; C4+ in a
 * real game. No button: it ends when its line ends, or after `holdMs` with no audio (EV-11).
 * Display only.
 */
export function SealBreak({
  beat,
  volume = 1,
  onLineEnd,
}: {
  beat: ChapterBeat;
  /** The board's voice level, 0 to 1. */
  volume?: number;
  onLineEnd?: ((lineId: string) => boolean) | undefined;
}) {
  if (!beat.seal) return null;
  return (
    <DialogFrame
      {...screenMark(SEAL_BREAK_SCREEN, "reveal", { chapter: beat.chapter, seal: beat.seal.name })}
      size="compact"
      className="bt-ink-in"
      data-chapter-beat={beat.stage}
      data-chapter={beat.chapter}
      data-seal={beat.seal.name}
      data-glyph={beat.seal.glyph}
      data-hold-ms={beat.holdMs}
      role="status"
      style={{ textAlign: "center" }}
    >
      {/* @bt-visual-ignore: the voice draws nothing; it only plays the clip */}
      {beat.seal.clip && beat.lineId ? (
        <OutcomeVoice
          key={beat.lineId}
          lineId={beat.lineId}
          holdMs={beat.holdMs}
          volume={volume}
          onEnd={onLineEnd}
        />
      ) : null}
      <p className="bt-label" data-seal-name="" data-dialog-line="">
        {beat.seal.name}
      </p>
      <p
        data-glyph-mark=""
        aria-hidden="true"
        style={{ fontSize: "3em", margin: "0.1em 0", color: "#d4543a" }}
      >
        ✶
      </p>
      {/* @bt-visual-ignore: the seal line's caption is optional copy on the one look */}
      {beat.seal.line ? (
        <p data-seal-line="" data-dialog-line="">
          {beat.seal.line}
        </p>
      ) : null}
      {/* @bt-visual-ignore: the last break of a game has no boon */}
      {beat.seal.boon ? (
        <p data-seal-boon="" data-dialog-line="">
          {beat.seal.boon}
        </p>
      ) : null}
    </DialogFrame>
  );
}
