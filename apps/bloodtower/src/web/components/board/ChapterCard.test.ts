import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type ChapterBeat, ChapterCard } from "./ChapterCard.tsx";

const beat: ChapterBeat = {
  stage: "card",
  chapter: 1,
  chapterId: "ch-one",
  label: "Chapter 1",
  name: "The Roads",
  goal: "Hear the herald.",
  stamp: null,
  close: null,
  note: null,
  cue: null,
  tick: "Moves on by itself.",
  holdMs: 4000,
  lineId: null,
  seal: null,
  table: null,
};

const render = (value: ChapterBeat) =>
  renderToStaticMarkup(createElement(ChapterCard, { beat: value }));

describe("ChapterCard stand-in painting (#650 item 5)", () => {
  it("shows the pack cover, painting.cover, not the retired cover.png", () => {
    const html = render(beat);
    expect(html).toContain("data-painting");
    expect(html).toContain("/packs/test/assets/painting.cover.webp");
    expect(html).not.toContain("cover.png");
  });

  it("has no painting on the close Scroll", () => {
    expect(
      render({ ...beat, stage: "close", stamp: "Won", close: "The roads are open." }),
    ).not.toContain("data-painting");
  });
});
