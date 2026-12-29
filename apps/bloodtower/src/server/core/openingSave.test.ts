import { describe, expect, it } from "vitest";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import type { StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import { COLD_OPEN_MOMENTS, type ColdOpenWords, OPENING_MOMENTS } from "../../protocols/opening.ts";
import { boardOf, enter, goOn, playOf, type Seat, sit, table, toOpening } from "./tableKit.ts";

// Continue around the cold open (#1384): the saved beat comes back after a host restart, and a
// story with no opening is saved as day 1.

const storyWith = (opening: StoryPlayData["opening"]): ShellStory => ({
  ...TEST_STORY,
  play: {
    quests: { chapters: [], scenes: [] },
    chapters: null,
    ...(opening ? { opening } : {}),
  },
});

const WORDS = Object.fromEntries(
  COLD_OPEN_MOMENTS.map((id, index) => [id, `Beat ${index}.`]),
) as ColdOpenWords;

const quit = (seat: Seat) => seat.act("menu-quit", "quit-story");

describe("the opening across a restart (#1384)", () => {
  it("Continue resumes the saved beat of the cold open, with its purse", async () => {
    const stories = [storyWith(WORDS)];
    const host = table();
    const first = await host.boot(stories);
    const seat = await sit(first);
    await enter(seat, false);
    await toOpening(first, seat);
    const timer = [...host.timers].find((row) => row.waitId === "opening-cold-open-01-vo-01");
    if (!timer) throw new Error("The host is not timing the first beat.");
    host.timers.delete(timer);
    timer.fire();
    await first.whenIdle();
    const before = boardOf(first);
    expect(before.narration?.lineId).toBe("cold-open.02~vo-01");

    const second = await host.boot(stories);
    await goOn(second);
    expect(boardOf(second).narration).toEqual(before.narration);
    expect(boardOf(second).openingLedger).toEqual(before.openingLedger);
    expect(before.openingLedger?.purse).toBeGreaterThan(0);
  });

  it("a story with no opening quits and continues on day 1", async () => {
    const stories = [storyWith("none")];
    const host = table();
    const first = await host.boot(stories);
    const seat = await sit(first);
    await enter(seat, false);
    await toOpening(first, seat);
    expect(first.state().openingIndex).toBe(OPENING_MOMENTS.length);
    await quit(seat);

    const second = await host.boot(stories);
    await goOn(second);
    expect(playOf(second.state()).dayNumber).toBe(1);
  });
});
