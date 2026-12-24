import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { checkClosedRefs } from "./refs.ts";

/** The setup and start checks that need the whole pack (#1166, #1168). */
const issues = (pack: object): string[] => {
  const found: string[] = [];
  const ctx = {
    addIssue: (issue: { path?: (string | number)[]; message?: string }) =>
      found.push(`${issue.path?.join(".")}: ${issue.message}`),
  } as unknown as z.RefinementCtx;
  checkClosedRefs({ assets: {}, characters: {}, quests: {}, ...pack }, ctx);
  return found;
};
const board = { spaces: { "N-egans-end": {} } };
const setup = (space: string, in_play: number) => ({
  markers: { placed: [{ space }] },
  skulls: { in_play },
});

describe("checkClosedRefs on a story's start and setup", () => {
  it("accepts spaces on the Board and a skull count equal to the tuning supply", () => {
    expect(
      issues({
        board,
        start: { space: "N-egans-end", assignments: [] },
        setup: setup("N-egans-end", 22),
        tuning: { skulls: { supply: 22 } },
      }),
    ).toEqual([]);
    expect(issues({ board, start: { assignments: [] }, setup: [{ id: "a" }] })).toEqual([]);
  });

  it("names a start and a marker space the Board lacks, and a supply that differs", () => {
    expect(
      issues({
        board,
        start: { space: "constructor", assignments: [] },
        setup: setup("N-nowhere", 22),
        tuning: { skulls: { supply: 24 } },
      }),
    ).toEqual([
      'start.space: space "constructor" does not exist in the pack.',
      'setup.markers.placed.0.space: space "N-nowhere" does not exist in the pack.',
      "setup.skulls.in_play: P2-1: setup has 22 skulls in play and the tuning supply is 24 (DEC-1008).",
    ]);
  });
});
