import type { BoardView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DayPanel, ThreatBar } from "./DayPanels.tsx";

type Table = NonNullable<BoardView["table"]>;

const baseTable = {
  chapter: "Chapter 2",
  day: 3,
  threat: 1,
} as Table;

describe("DayPanels Warden words and strike Portrait (UI-053, UI-054, #1164, #1165)", () => {
  it("renders Warden strike Reveal with his existing Portrait asset (por.warden), even without storyId (Continue)", () => {
    const table: Table = {
      ...baseTable,
      wardenStrike: {
        packId: "ruined-keep",
        spaceName: "Muted Forest",
        title: "The Warden strikes",
        line: "The Warden strikes at Muted Forest. Take a corruption, or lose 5 hit points.",
        hpLoss: 5,
        heroes: [
          {
            heroId: "hero-a",
            heroName: "Hero A",
            canCorrupt: true,
            picked: null,
            corruptPromptId: "warden-strike--3--hero-a--corruption",
            hpPromptId: "warden-strike--3--hero-a--hp",
            held: true,
          },
        ],
      },
    };
    const html = renderToStaticMarkup(createElement(DayPanel, { table }));
    expect(html).toContain('data-day-panel="warden-strike"');
    expect(html).toContain('data-warden-portrait=""');
    expect(html).toContain("/packs/ruined-keep/asset/por.warden");
    expect(html).toContain("The Warden strikes");
  });

  it("renders Warden threat bar words with printed space names only", () => {
    const html = renderToStaticMarkup(
      createElement(ThreatBar, {
        table: {
          ...baseTable,
          wardenThreat: "The Warden: Muted Forest (1 day to Egan's End)",
        },
      }),
    );
    expect(html).toContain('data-warden-threat=""');
    expect(html).toContain("The Warden: Muted Forest (1 day to Egan&#x27;s End)");
  });
});
