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

describe("checkClosedRefs on a Tomb's skin (DEC-1043)", () => {
  const assets = {
    "keep.title.caption": { type: "atomic", kind: "caption", text: "The Keep Below" },
    "keep.picture": { type: "atomic", kind: "image", file: "assets/keep.webp" },
  };
  const tomb = (title: string) => ({ type: "tomb", skin: { title } });
  const chapters = (title: string) => [
    { id: "one", quests: [{ id: "keep", dungeon: tomb(title) }] },
  ];

  it("accepts a caption of the pack", () => {
    expect(issues({ assets, chapters: chapters("keep.title.caption") })).toEqual([]);
  });

  it("names a missing asset and one that is no caption, in a chapter and on the quest itself", () => {
    expect(issues({ assets, chapters: chapters("keep.gone") })).toEqual([
      'chapters.0.quests.0.dungeon.skin.title: asset "keep.gone" does not exist in the pack.',
    ]);
    expect(issues({ assets, chapters: chapters("keep.picture") })).toEqual([
      expect.stringContaining('names "keep.picture", which is not a caption with words.'),
    ]);
    expect(issues({ assets, quests: { keep: { dungeon: tomb("keep.gone") } } })).toEqual([
      'quests.keep.dungeon.skin.title: asset "keep.gone" does not exist in the pack.',
    ]);
  });
});

describe("checkClosedRefs on the words of objectives and pieces (DEC-1039)", () => {
  const caption = (text: string) => ({ type: "atomic", kind: "caption", text });
  const assets = {
    now: caption("Hear Tomas."),
    days: caption("{days} days left."),
    off: caption("Take the piece off {place}."),
    long: caption(`${"a".repeat(100)} {place}`),
    picture: { type: "atomic", kind: "image", file: "assets/keep.webp" },
  };
  const row = (line: string) => [{ quest: "herald", line }];
  const ladder = (over: { current?: string; days?: string; done?: string }) => ({
    assets,
    board: { spaces: { "N-greater-tombstones": { name: "Greater Tombstones" } } },
    objectives: {
      current: row(over.current ?? "now"),
      tower: "now",
      side: [],
      goal: { before: "now", after: "now", changes_after: "herald" },
      clues: [],
      timer: { days_left: over.days ?? "days", last_day: "now" },
    },
    pieces: {
      quests: [],
      place: [{ chapter: 2, lines: ["now"] }],
      remove: { done: over.done ?? "off", expired: "off", tower: "off" },
    },
  });

  it("accepts captions of the pack with their blanks", () => {
    expect(issues(ladder({}))).toEqual([]);
  });

  it("names a missing caption, a picture, a missing blank and a line too long once filled", () => {
    expect(issues(ladder({ current: "gone" }))).toEqual([
      'objectives.current.0.line: asset "gone" does not exist in the pack.',
    ]);
    expect(issues(ladder({ current: "picture" }))).toEqual([
      'objectives.current.0.line: P2-2: "picture" is not a caption with words.',
    ]);
    expect(issues(ladder({ days: "now" }))).toEqual([
      'objectives.timer.days_left: P2-2: "now" has no {days}.',
    ]);
    expect(issues(ladder({ done: "long" }))).toEqual([
      'pieces.remove.done: P2-2: "long" is 127 characters once {place} is filled in; at most 120.',
    ]);
  });
});
