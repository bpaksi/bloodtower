"use client";

import type { BoardView } from "bloodtower-protocols";
import { PACK_COVER_FILE, packStillImageUrl } from "../../lib/packAsset";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { DialogFrame } from "./DialogFrame";
import { SetTheTableBoard } from "./SetTheTable";

export type ChapterBeat = NonNullable<NonNullable<BoardView["table"]>["chapterBeat"]>;

/** Visual testing (#867): the card's looks. The Reveal stage is SealBreak's. */
export const CHAPTER_CARD_VISUAL_STATES = ["card", "stamp", "close", "table"] as const;
export type ChapterCardVariant = (typeof CHAPTER_CARD_VISUAL_STATES)[number];
export const CHAPTER_CARD_SCREEN = defineScreen({
  screen: "c3.15-chapter-card",
  role: "storyboard",
  variants: CHAPTER_CARD_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/ChapterCard.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C3/15-chapter-card/mockup.html",
});

/** The look a beat draws here. A seal beat is drawn by SealBreak; given one, the card shows. */
export const chapterCardVariant = (stage: ChapterBeat["stage"]): ChapterCardVariant =>
  stage === "reveal" || stage === "seal" ? "card" : stage;

/**
 * UI-020 on the Story board (C3/15): the chapter card at the chapter's start (painting, name,
 * goal), the same card stamped won at its end, and the close Scroll after the stamp (UI-044).
 * No button: the host ends each beat when its narration or cue ends, or after `holdMs` (EV-11).
 * Display only. Styles are local to this file.
 */
export function ChapterCard({ beat }: { beat: ChapterBeat }) {
  if (beat.stage === "close") {
    return (
      <DialogFrame
        {...screenMark(CHAPTER_CARD_SCREEN, "close", { chapter: beat.chapter })}
        size="compact"
        className="bt-ink-in"
        data-chapter-beat="close"
        data-chapter={beat.chapter}
        data-scroll=""
        data-hold-ms={beat.holdMs}
        role="status"
        style={{ textAlign: "center" }}
      >
        <p className="bt-label" data-chapter-stamp="" data-dialog-line="">
          {beat.label}
          {/* @bt-visual-ignore: the chapter name is optional copy in the stamp line */}
          {beat.name ? `: ${beat.name}` : ""} · {beat.stamp}
        </p>
        {/* @bt-visual-ignore: the close line is optional copy on the one close look */}
        {beat.close ? (
          <p data-chapter-close="" data-dialog-line="" style={{ fontSize: "1.6em" }}>
            {beat.close}
          </p>
        ) : null}
        {/* @bt-visual-ignore: the seal note is optional copy on the one close look */}
        {beat.note ? (
          <p data-chapter-note="" data-dialog-line="" style={{ fontSize: "1.3em" }}>
            {beat.note}
          </p>
        ) : null}
      </DialogFrame>
    );
  }
  return (
    <DialogFrame
      {...screenMark(CHAPTER_CARD_SCREEN, chapterCardVariant(beat.stage), {
        chapter: beat.chapter,
        chapterId: beat.chapterId,
      })}
      className="bt-ink-in"
      data-chapter-beat={beat.stage}
      data-chapter={beat.chapter}
      data-chapter-id={beat.chapterId}
      data-cue={beat.cue ?? undefined}
      data-hold-ms={beat.holdMs}
      role="status"
      // Set the table's card is the mockup's narrower one, its chapter and name on one line (C4/13).
      style={{ textAlign: "center", ...(beat.table ? { width: "55%" } : {}) }}
    >
      {/* @bt-visual-ignore: the one-line heading is the "table" variant */}
      {beat.table && beat.name ? (
        <h1 className="bt-chapter-line" data-dialog-line="">
          <span data-chapter-label="">{beat.label}</span>:{" "}
          <span data-chapter-name="">{beat.name}</span>
        </h1>
      ) : null}
      <div style={{ position: "relative" }}>
        {/* biome-ignore lint/performance/noImgElement: pack stills are static files on the session host */}
        <img
          data-painting=""
          data-dialog-art=""
          src={packStillImageUrl(PACK_COVER_FILE)}
          alt=""
          style={{
            width: "100%",
            aspectRatio: "16 / 9",
            objectFit: "cover",
            display: "block",
            // Set the table's rows share the card, so its painting gives them room under the band.
            ...(beat.table ? { maxHeight: "25vh" } : {}),
          }}
        />
        {/* @bt-visual-ignore: the stamp rides the "stamp" variant; a card with no stamp is "card" */}
        {beat.stamp ? (
          <span
            data-chapter-stamp=""
            style={{
              position: "absolute",
              right: "6%",
              top: "8%",
              transform: "rotate(-8deg)",
              border: "4px solid #8a1e14",
              color: "#8a1e14",
              background: "rgba(233, 217, 180, 0.85)",
              padding: "0.1em 0.5em",
              fontSize: "2em",
              fontWeight: 700,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            {beat.stamp}
          </span>
        ) : null}
      </div>
      {/* @bt-visual-ignore: the label and name move into the one-line heading on the "table" look */}
      {beat.table && beat.name ? null : (
        <p className="bt-label" data-chapter-label="" data-dialog-line="">
          {beat.label}
        </p>
      )}
      {/* @bt-visual-ignore: the chapter name and goal are optional copy on each look */}
      {beat.name && !beat.table ? (
        <h1
          data-chapter-name=""
          data-dialog-line=""
          style={{ margin: "0.2em 0", fontSize: "2.4em" }}
        >
          {beat.name}
        </h1>
      ) : null}
      {/* @bt-visual-ignore: the chapter name and goal are optional copy on each look */}
      {beat.goal ? (
        <p data-chapter-goal="" data-dialog-line="" style={{ fontSize: "1.3em" }}>
          {beat.goal}
        </p>
      ) : null}
      {/* @bt-visual-ignore: the rows are the "table" variant */}
      {beat.table ? <SetTheTableBoard table={beat.table} /> : null}
    </DialogFrame>
  );
}
