import { describe, expect, it } from "vitest";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import type { StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import {
  COLD_OPEN_MOMENTS,
  type ColdOpenWords,
  NO_OPENING_WAIT_ID,
  OPENING_MOMENTS,
  openingWaitId,
} from "../../protocols/opening.ts";
import type { EventStore } from "../events/store.ts";
import type { CoreSession } from "./session.ts";
import {
  boardOf,
  enter,
  goOn,
  type PieceChecks,
  playOf,
  type Seat,
  sit,
  type Table,
  table,
  toOpening,
} from "./tableKit.ts";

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

/** Ends the opening wait the host is timing, which must be `waitId`. */
const endOpening = async (host: Table, session: CoreSession, waitId: string) => {
  const timer = [...host.timers].find((row) => row.waitId === waitId);
  if (!timer) throw new Error(`The host is not timing ${waitId}.`);
  host.timers.delete(timer);
  timer.fire();
  await session.whenIdle();
};

/** Saves the last checkpoint again as a build from before #1384 wrote it: with no opening kept. */
const forgetKeptOpening = (store: EventStore) => {
  const gameId = store.getAutosave()?.gameId;
  const last = gameId ? store.lastCheckpoint(gameId) : null;
  if (!last) throw new Error("No saved game.");
  const saved = JSON.parse(last.stateJson) as { startedPlay: { opening?: unknown } };
  const { opening, ...startedPlay } = saved.startedPlay;
  expect(opening).toBe("stair");
  const { id: _id, ...checkpoint } = last;
  store.writeCheckpoint({ ...checkpoint, stateJson: JSON.stringify({ ...saved, startedPlay }) });
};

describe("the opening across a restart (#1384)", () => {
  it("Continue resumes the saved beat of the cold open, with its purse", async () => {
    const stories = [storyWith(WORDS)];
    const host = table();
    const first = await host.boot(stories);
    const seat = await sit(first);
    await enter(seat, false);
    await toOpening(first, seat);
    await endOpening(host, first, "opening-cold-open-01-vo-01");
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

  it.each([0, 1, 3])(
    "a save left at moment %i of a stair now gone stays past it on a second Continue (#1479)",
    async (moment) => {
      const host = table();
      const old = await host.boot([storyWith(undefined)]);
      const seat = await sit(old);
      await enter(seat, false);
      await toOpening(old, seat);
      for (const id of OPENING_MOMENTS.slice(0, moment)) {
        await endOpening(host, old, openingWaitId(id));
      }
      expect(old.state().openingIndex).toBe(moment);
      await quit(seat);
      forgetKeptOpening(host.store);

      const stories = [storyWith(WORDS)];
      const first = await host.boot(stories);
      const firstSeat = await goOn(first);
      await endOpening(host, first, NO_OPENING_WAIT_ID);
      expect(first.state().openingIndex).toBe(OPENING_MOMENTS.length);
      expect(playOf(first.state()).dayNumber).toBe(1);
      await quit(firstSeat);

      const second = await host.boot(stories);
      const seen: PieceChecks = {};
      await goOn(second, seen);
      expect(second.state().openingIndex).toBe(OPENING_MOMENTS.length);
      expect([...host.timers].map((row) => row.waitId)).not.toContain(NO_OPENING_WAIT_ID);
      expect(Object.keys(seen)).not.toEqual([]);
      expect(playOf(second.state()).dayNumber).toBe(1);
    },
  );
});
