"use client";

import { type CSSProperties, useState } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import type { ChapterBeat } from "./ChapterCard";
import { DialogFrame } from "./DialogFrame";
import { OutcomeVoice } from "./OutcomeVoice.tsx";

/** Visual testing (#867): the glyph's Reveal, and a game's last seal break. */
export const SEAL_BREAK_VISUAL_STATES = ["reveal", "final"] as const;
export const SEAL_BREAK_SCREEN = defineScreen({
  screen: "c3.15-seal-break",
  role: "storyboard",
  variants: SEAL_BREAK_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/SealBreak.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C3/15-chapter-card/mockup.html",
});

/** The painting behind a game's last seal break (C4/08 EV-07). */
const FINAL_PAINTING = "painting.seal-break-final.webp";
/** The last break's painting could not be loaded. The banner and line stand; logged and toasted. */
export const SEAL_PICTURE = "seal-picture";

const PAINTING_WELL: CSSProperties = {
  margin: 0,
  width: "min(100%, 100vh)",
  aspectRatio: "16 / 9",
  overflow: "hidden",
};

const PAINTING_IMAGE: CSSProperties = { width: "100%", height: "100%", objectFit: "cover" };

function FinalPainting() {
  const [failed, setFailed] = useState(false);
  const src = packStillImageUrl(FINAL_PAINTING);
  return (
    <figure data-seal-painting="" style={PAINTING_WELL}>
      {failed ? (
        <figcaption data-seal-placeholder="">
          PLACEHOLDER: the last seal's painting (did not load)
        </figcaption>
      ) : (
        // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
        <img
          src={src}
          alt=""
          style={PAINTING_IMAGE}
          onError={() => {
            setFailed(true);
            void reportPageLog({
              level: "error",
              code: SEAL_PICTURE,
              message: `The last seal's painting could not be loaded from ${src}. The placeholder shows.`,
              source: "board",
            });
          }}
        />
      )}
    </figure>
  );
}

/** The last break's line ends nothing: the beat waits for the iPad's Continue. */
const endsNothing = () => true;

/**
 * UI-044's seal break on the Story board. A chapter's Reveal (C3/15, DEC-303): the lit seal, its
 * glyph and the boon, right after the next chapter's card, ending with its line (Q-C4-10) or after
 * `holdMs` with no audio (EV-11). A game's last break (C4/08 EV-07): the seal's banner and line over
 * its painting, with no glyph, until the iPad's Continue. Tower only; C4+ in a real game. Display
 * only.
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
  const final = beat.stage === "seal";
  const mark = screenMark(SEAL_BREAK_SCREEN, final ? "final" : "reveal", {
    chapter: beat.chapter,
    seal: beat.seal.name,
  });
  const voice =
    beat.seal.clip && beat.lineId ? (
      <OutcomeVoice
        key={beat.lineId}
        lineId={beat.lineId}
        holdMs={beat.holdMs}
        volume={volume}
        onEnd={final ? endsNothing : onLineEnd}
      />
    ) : null;
  const name = (
    <p className="bt-label" data-seal-name="" data-dialog-line="">
      {beat.seal.name}
    </p>
  );
  const line = beat.seal.line ? (
    <p data-seal-line="" data-dialog-line="">
      {beat.seal.line}
    </p>
  ) : null;
  return (
    <DialogFrame
      {...mark}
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
      {voice}
      {name}
      {final ? (
        <>
          {line}
          <FinalPainting />
        </>
      ) : (
        <>
          <p
            data-glyph-mark=""
            aria-hidden="true"
            style={{ fontSize: "3em", margin: "0.1em 0", color: "#d4543a" }}
          >
            ✶
          </p>
          {/* @bt-visual-ignore: the seal line's caption is optional copy on the one look */}
          {line}
          {/* @bt-visual-ignore: the boon's line is part of the Reveal */}
          {beat.seal.boon ? (
            <p data-seal-boon="" data-dialog-line="">
              {beat.seal.boon}
            </p>
          ) : null}
        </>
      )}
    </DialogFrame>
  );
}
