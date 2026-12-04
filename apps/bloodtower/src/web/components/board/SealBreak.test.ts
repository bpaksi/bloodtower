import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChapterBeat } from "./ChapterCard.tsx";
import { SealBreak } from "./SealBreak.tsx";

const LINE = "The last stand holds, and the third seal breaks. Only the Warden remains.";

const beat: ChapterBeat = {
  stage: "seal",
  chapter: 3,
  chapterId: "the-tower",
  label: "Chapter 3",
  name: "The Tower",
  goal: null,
  stamp: null,
  close: null,
  note: null,
  cue: null,
  tick: null,
  holdMs: 4000,
  lineId: "seal-break.03~vo-01",
  seal: {
    name: "The Warden's Seal",
    glyph: "glyph-warden",
    boon: null,
    heading: "The Warden's Seal breaks",
    line: LINE,
    clip: true,
  },
  table: null,
};

const render = (value: ChapterBeat) =>
  renderToStaticMarkup(createElement(SealBreak, { beat: value }));

describe("C4/08 EV-07 the last seal break on the board", () => {
  it("shows the painting, the seal's banner and its line, plays the clip, and has no glyph", () => {
    const html = render(beat);
    expect(html).toContain("/packs/test/assets/painting.seal-break-final.webp");
    expect(html).toContain("The Warden&#x27;s Seal");
    expect(html).toContain("The last stand holds, and the third seal breaks.");
    expect(html).toContain('data-outcome-audio="seal-break.03~vo-01"');
    expect(html).not.toContain("data-glyph-mark");
    expect(html).not.toContain("data-seal-boon");
  });

  it("keeps the glyph and no painting on a chapter's Reveal", () => {
    const html = render({
      ...beat,
      stage: "reveal",
      seal: { ...beat.seal, boon: "Its glyph lends you strength.", heading: null } as NonNullable<
        ChapterBeat["seal"]
      >,
    });
    expect(html).toContain("data-glyph-mark");
    expect(html).not.toContain("painting.seal-break-final");
  });
});
