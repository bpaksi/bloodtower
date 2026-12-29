import { describe, expect, it } from "vitest";
import { type ChapterPlan, tryChapters } from "../../engine/loops/chapter/chapters.ts";
import { type ShellStory, TEST_STORY } from "../../engine/loops/session/pack.ts";
import type { StoryPlayData } from "../../engine/loops/session/storyPlay.ts";
import {
  COLD_OPEN_MOMENTS,
  type ColdOpenWords,
  NO_OPENING_WAIT_ID,
  OPENING_MOMENTS,
  OPENING_SKIP_ACTION,
  OPENING_SKIP_PROMPT,
  openingWaitId,
} from "../../protocols/opening.ts";
import type { EventStore } from "../events/store.ts";
import type { CoreSession } from "./session.ts";
import {
  boardOf,
  dayPhaseOf,
  enter,
  goOn,
  movesOf,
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

/** A story with chapters starts its chapter card on the step that ends the opening. */
const CHAPTERS: ChapterPlan = {
  sealBreakMin: 2,
  foeLevel: { chapter1: 1, perChapter: 1 },
  seals: [{ id: "seal-a", name: "Seal A", glyph: "glyph-a", boon: "boon-a" }],
  chapters: [{ id: "ch-1", index: 1, kingdoms: ["N"], quests: [] }],
};

const storyWith = (
  opening: StoryPlayData["opening"],
  chapters: ChapterPlan | null = null,
): ShellStory => ({
  ...TEST_STORY,
  play: {
    quests: { chapters: [], scenes: [] },
    chapters,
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

/** Ends every wait the host is timing (the chapter card, the day's moves) and says which. */
const endWaits = async (host: Table, session: CoreSession) => {
  const ended: string[] = [];
  for (let guard = 0; guard < 8; guard += 1) {
    const [timer] = host.timers;
    if (!timer) return ended;
    ended.push(timer.waitId);
    await endOpening(host, session, timer.waitId);
  }
  throw new Error(`The waits never ran out: ${ended.join(", ")}.`);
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

  it.each([
    ["no chapters", null],
    ["chapters", CHAPTERS],
  ])("a story with no opening and %s quits and continues on day 1", async (_name, chapters) => {
    const stories = [storyWith("none", chapters)];
    const host = table();
    const first = await host.boot(stories);
    const seat = await sit(first);
    await enter(seat, false);
    await toOpening(first, seat);
    expect(first.state().openingIndex).toBe(OPENING_MOMENTS.length);
    await endWaits(host, first);
    expect(playOf(first.state()).dayNumber).toBe(1);
    await quit(seat);

    const second = await host.boot(stories);
    await goOn(second);
    expect(second.state().openingIndex).toBe(OPENING_MOMENTS.length);
    expect(playOf(second.state()).dayNumber).toBe(1);
  });

  it.each([
    [0, "its wait", "chapters", CHAPTERS],
    [1, "its wait", "chapters", CHAPTERS],
    [3, "its wait", "chapters", CHAPTERS],
    [1, "Skip", "chapters", CHAPTERS],
    [1, "its wait", "no chapters", null],
  ] as const)(
    "a save at moment %i of a stair now gone, ended by %s, with %s, stays past it (#1479)",
    async (moment, by, _name, chapters) => {
      const host = table();
      const old = await host.boot([storyWith(undefined, chapters)]);
      const seat = await sit(old);
      await enter(seat, false);
      await toOpening(old, seat);
      for (const id of OPENING_MOMENTS.slice(0, moment)) {
        await endOpening(host, old, openingWaitId(id));
      }
      expect(old.state().openingIndex).toBe(moment);
      await quit(seat);
      forgetKeptOpening(host.store);

      const stories = [storyWith(WORDS, chapters)];
      const first = await host.boot(stories);
      const firstSeat = await goOn(first);
      if (by === "Skip") await firstSeat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
      else await endOpening(host, first, NO_OPENING_WAIT_ID);
      expect(first.state().openingIndex).toBe(OPENING_MOMENTS.length);
      // The chapter card and the day's roll pass, so the table waits for its first walk.
      await endWaits(host, first);
      expect(playOf(first.state()).dayNumber).toBe(1);
      const before = { phase: dayPhaseOf(first), moves: movesOf(first) };
      await quit(firstSeat);

      const second = await host.boot(stories);
      const seen: PieceChecks = {};
      await goOn(second, seen);
      expect(second.state().openingIndex).toBe(OPENING_MOMENTS.length);
      expect([...host.timers].map((row) => row.waitId)).not.toContain(NO_OPENING_WAIT_ID);
      expect(Object.keys(seen)).not.toEqual([]);
      expect({ phase: dayPhaseOf(second), moves: movesOf(second) }).toEqual(before);
      expect(Boolean(tryChapters(playOf(second.state())))).toBe(chapters !== null);
    },
  );

  // Skip can beat the 1 ms wait that ends a dropped stair, and that press finds the Tower not ready.
  it.each(["go-on-without", "quit-story"])(
    "a Skip that pauses for the Tower still saves past the dropped stair: %s (#1479)",
    async (leave) => {
      const prompt = leave === "quit-story" ? "quit" : "go-without";
      let calibrated = true;
      const host = table({}, (tower) => ({
        ...tower,
        snapshot: () => {
          const now = tower.snapshot();
          return calibrated ? now : { ...now, calibrated: { state: "known", calibrated: false } };
        },
      }));
      const old = await host.boot([storyWith(undefined, CHAPTERS)]);
      const seat = await sit(old);
      await enter(seat, true);
      await toOpening(old, seat);
      await quit(seat);
      forgetKeptOpening(host.store);

      const stories = [storyWith(WORDS, CHAPTERS)];
      const first = await host.boot(stories);
      const firstSeat = await goOn(first, {}, true);
      calibrated = false;
      first.syncTowerSnapshot();
      await first.whenIdle();
      await firstSeat.act(OPENING_SKIP_PROMPT, OPENING_SKIP_ACTION);
      expect(first.state().pause?.cause).toBe("tower-lost");
      // The pausing step writes its own save: none is left over for a later press to write.
      const gameId = host.store.getAutosave()?.gameId ?? "";
      const atPause = host.store.lastCheckpoint(gameId);
      expect(atPause?.day).toBe(1);
      expect(JSON.parse(atPause?.stateJson ?? "{}")).toMatchObject({
        openingIndex: OPENING_MOMENTS.length,
      });
      await firstSeat.act(`pause-${first.state().pauseSerial}-${prompt}`, leave);
      // A press with a wrong id is ignored, and the pause stays up.
      expect(first.state().screen).toBe(leave === "quit-story" ? "session" : "play");
      await endWaits(host, first);
      if (leave === "go-on-without") await quit(firstSeat);

      calibrated = true;
      const second = await host.boot(stories);
      await goOn(second, {}, leave === "quit-story");
      expect(second.state().openingIndex).toBe(OPENING_MOMENTS.length);
      expect([...host.timers].map((row) => row.waitId)).not.toContain(NO_OPENING_WAIT_ID);
      expect(second.state().pause).toBeNull();
    },
  );
});
