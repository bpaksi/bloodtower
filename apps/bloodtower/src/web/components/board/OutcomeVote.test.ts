import type { LastChoiceScene } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OutcomeVote } from "./OutcomeVote.tsx";

const NAMES: Record<string, string> = { a: "Ayla", b: "Bram", c: "Cade", d: "Dara" };

/** A silent step: every hero still to vote has an offer, shown to the heroes in `shownTo`. */
const choice = (heroes: string[], voted: string[] = [], shownTo: string[] = []): LastChoiceScene =>
  ({
    round: 1,
    options: [
      { id: "shatter", label: "Shatter the shard" },
      { id: "swear", label: "Swear the oath" },
    ],
    voters: heroes.map((heroId) => ({
      heroId,
      name: NAMES[heroId],
      voted: voted.includes(heroId),
      prompts: [],
    })),
    voteFor: heroes
      .filter((heroId) => !voted.includes(heroId))
      .map((heroId) => ({ heroId, name: NAMES[heroId], shownTo, prompts: [] })),
  }) as unknown as LastChoiceScene;

const html = (value: LastChoiceScene) =>
  renderToStaticMarkup(createElement(OutcomeVote, { choice: value }));

const count = (markup: string, part: string) => markup.split(part).length - 1;

const dialogLines = (markup: string): string[] =>
  Array.from(markup.matchAll(/<p[^>]*data-dialog-line=""[^>]*>([^<]*)<\/p>/g), (m) => m[1] ?? "");

const voteLineText = (markup: string): string => {
  const match = markup.match(/<div data-vote-line="">([\s\S]*?)<\/div>/);
  return (match?.[1] ?? "").replace(/<[^>]+>/g, "");
};

describe("the last choice on the Story board (C5/09, DEC-954)", () => {
  it("splits last-choice.line into two <= 120-character caption rows preserving the approved wording", () => {
    const markup = html(choice(["a", "b"], [], ["a"]));
    const rows = dialogLines(markup);
    expect(rows).toEqual([
      "The Warden falls. Beneath the keep lies the shard he swore to guard.",
      "Shatter it for good, or swear his oath and guard it in his place.",
      "Choose together.",
    ]);
    expect(count(markup, 'data-vote-line=""')).toBe(1);
    expect(voteLineText(markup)).toBe(
      "The Warden falls. Beneath the keep lies the shard he swore to guard. Shatter it for good, or swear his oath and guard it in his place.",
    );
    for (const row of rows) {
      expect(row.length).toBeLessThanOrEqual(120);
    }
  });

  it("keeps every rendered caption row <= 120 characters across ask, ticks, and tie states", () => {
    const tie = { ...choice(["a", "b", "c", "d"]), round: 2 } as unknown as LastChoiceScene;
    const states = [
      choice(["a"]),
      choice(["a", "b", "c", "d"]),
      choice(["a", "b", "c", "d"], ["a", "b", "c"]),
      tie,
    ];
    for (const state of states) {
      const rows = dialogLines(html(state));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.length).toBeLessThanOrEqual(120);
      }
    }
  });

  it("puts a one-hero party's offer on the board with both choices", () => {
    const markup = html(choice(["a"]));
    expect(markup).toContain('data-vote-for="a"');
    expect(markup).toContain("Vote for Ayla");
  });

  it("names a party held on one iPad in one line, with no offer per hero", () => {
    const markup = html(choice(["a", "b", "c", "d"]));
    expect(markup).toContain("Waiting on: Ayla, Bram, Cade, Dara.");
    expect(markup).not.toContain("data-vote-for");
    expect(count(markup, "Shatter the shard</div>")).toBe(1);
    expect(markup).toContain("Choose together.");
  });

  it("names them once when some have voted", () => {
    const markup = html(choice(["a", "b", "c", "d"], ["a"]));
    expect(count(markup, "Waiting on:")).toBe(1);
    expect(markup).not.toContain("data-vote-for");
  });

  it("says nothing extra when another iPad holds the offer", () => {
    const markup = html(choice(["a", "b"], [], ["a"]));
    expect(markup).not.toContain("Waiting on:");
    expect(markup).not.toContain("data-vote-for");
  });
});
