import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lastStandSoftening } from "../../engine/loops/battle/lastStand.ts";
import { completeQuest } from "../../engine/loops/quest/quest.ts";
import { ensureQuests } from "../../engine/loops/quest/store.ts";
import { checkTheBoard } from "../../engine/loops/session/boardCheck.ts";
import {
  compileEditedFixture,
  LADDER_WORDS,
  ladderStory,
  PENALTY_WORDS,
  routeStory,
  type SourceJson,
  timedStory,
} from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";
import * as kit from "./sideTimersKit.ts";
import { type Catalog, EGANS_END, type Setup, TOMBSTONES } from "./sideTimersKit.ts";
import { sit } from "./tableKit.ts";

/*
 * #1386 (DEC-1042): the side jobs' days, and what a missed one costs, on a live host with the timed
 * test story. Each table plays by presses and skulls, and most end with a replay of their log.
 */

type Pack = { catalog: Catalog; remove: () => void };
const packOf = async (edit: (story: SourceJson) => void): Promise<Pack> => {
  const { packsDir, remove } = await compileEditedFixture(({ test }) => edit(test));
  return { catalog: loadStoryCatalog(packsDir), remove };
};
let timed: Pack;
let ladder: Pack;
let routed: Pack;
let short: Pack;
let catalog: Catalog;
beforeAll(async () => {
  [timed, ladder, routed, short] = await Promise.all([
    packOf(timedStory),
    packOf(ladderStory),
    packOf(routeStory),
    packOf((story) => {
      timedStory(story);
      const { detours } = story.route as { detours: { days: number }[] };
      for (const detour of detours) detour.days = 1;
    }),
  ]);
  catalog = timed.catalog;
}, 60_000);
afterAll(() => {
  for (const pack of [timed, ladder, routed, short]) pack.remove();
});

const jobsTable = (installed: Catalog) => kit.jobsTable(installed, { allowTestSeed: true });
const start = (setup: Setup) => jobsTable(catalog).arrive(setup);
const CACHE = "pieces-done--grain-cache";
const SHRINE = "pieces-done--shrine";
const GUARD = "pieces-done--last-stand";
const STANDS = PENALTY_WORDS["copy.penalty.last-stand"];

describe("the days of a side job", () => {
  it("loads the pack's days and words with no issue", () => {
    expect(catalog.issues).toEqual([]);
    const story = catalog.stories.find((row) => row.card.id === "test");
    expect(story?.play?.chapters?.route?.detours).toEqual([
      {
        id: "grain-cache",
        chapter: 2,
        days: 3,
        miss: { line: PENALTY_WORDS["copy.penalty.grain-cache"], skull: EGANS_END },
      },
      {
        id: "shrine",
        chapter: 3,
        days: 3,
        miss: { line: PENALTY_WORDS["copy.penalty.shrine"], skull: TOMBSTONES },
      },
      { id: "last-stand", chapter: 3, days: 4, miss: { line: STANDS, skull: "tower" } },
    ]);
  });

  it("a cost the game cannot ask for is reported, and that job has no timer", async () => {
    const forest = "N-muted-forest";
    const bare = await packOf((story) => {
      timedStory(story);
      const { detours } = story.route as { detours: { miss: { skull: string } }[] };
      if (detours[0]) detours[0].miss.skull = forest;
    });
    const wordless = await compileEditedFixture(({ test }) => timedStory(test));
    try {
      const routeOf = ({ stories }: Catalog) =>
        stories.find((row) => row.card.id === "test")?.play?.chapters?.route?.detours;
      expect(bare.catalog.issues.map((issue) => issue.message)).toEqual([
        `P2-1: grain-cache puts its skull on "${forest}", which has no building, so it has no timer.`,
      ]);
      expect(routeOf(bare.catalog)?.map(({ days }) => days)).toEqual([undefined, 3, 4]);

      // A cost whose words the game cannot fill refuses the story, and the load names the caption.
      const file = join(wordless.packsDir, "test", "manifest.json");
      const manifest = JSON.parse(readFileSync(file, "utf8"));
      manifest.assets["copy.penalty.shrine"].text = "It is gone from {place}.";
      writeFileSync(file, JSON.stringify(manifest));
      const broken = loadStoryCatalog(wordless.packsDir);
      expect(broken.issues.map((issue) => issue.message).join()).toContain("copy.penalty.shrine");
      expect(routeOf(broken)).toBeUndefined();
    } finally {
      bare.remove();
      wordless.remove();
    }
  });

  it("shows the new count from the morning, not while that night's skulls fall", async () => {
    const c = await start({ days: { shrine: 2, "last-stand": 4 } });
    const shown = () =>
      [
        c.table()?.objectives?.side,
        ...(checkTheBoard(c.state(), (id) => id)?.objectives?.side ?? []),
      ].map((row) => row?.countdown);
    await c.press("end-turn--");
    expect(c.phase()).toBe("skull-sim");
    expect(c.store().sideJobDays).toMatchObject({ shrine: 1, "last-stand": 3 });
    expect(shown()).toEqual(["2 days left.", "2 days left.", "4 days left."]);
    expect(c.table()?.objectives?.side?.lastDay).toBe(false);
    await c.toMorning();
    const last = LADDER_WORDS["copy.timer.last-day"];
    expect(shown()).toEqual([last, last, "3 days left."]);
    expect(c.table()?.objectives?.side?.lastDay).toBe(true);
  });

  it("counts down each night, says the last day, and asks at nightfall", async () => {
    const c = await start({ days: { "grain-cache": 3 } });
    const line = () => c.table()?.objectives?.side;
    expect(line()).toMatchObject({ countdown: "3 days left.", lastDay: false });
    await c.toMorning();
    expect(line()).toMatchObject({ countdown: "2 days left.", lastDay: false });
    await c.toMorning();
    expect(line()).toMatchObject({
      countdown: LADDER_WORDS["copy.timer.last-day"],
      lastDay: true,
    });
    await c.press("end-turn--");
    expect(c.phase()).toBe("side-jobs");
    expect(c.offers().at(-1)).toBe(`${CACHE}-expired`);
    expect(line() ?? null).toBeNull();
    expect(c.store().detoursClosed).toEqual(["grain-cache"]);
    c.expectReplays();
  });
});

describe("chapters, and jobs that are done", () => {
  it("starts each count as its chapter opens, and Chapter 3 takes no days off the Cache", async () => {
    const c = await jobsTable(catalog).start();
    expect(c.store().sideJobDays).toBeUndefined();
    await c.session.applyTestSeed("~test-quests-done:herald+ambush");
    await c.toChapter(2);
    expect(c.store().sideJobDays).toEqual({ "grain-cache": 3 });
    await c.session.applyTestSeed("~test-quests-done:barrow");
    await c.toChapter(3);
    expect(c.store().sideJobDays).toEqual({ "grain-cache": 2, shrine: 3, "last-stand": 4 });
    expect(c.store().detoursClosed).toBeUndefined();
    // The TV shows the job with the fewest days, and Check the Board lists every one.
    expect(c.table()?.objectives?.side).toMatchObject({ countdown: "2 days left." });
    await c.again();
    expect(c.store().sideJobDays).toEqual({ "grain-cache": 2, shrine: 3, "last-stand": 4 });
  });

  it("keeps the old count through the chapter's last night, until the next chapter opens", async () => {
    const c = await jobsTable(catalog).start();
    await c.session.applyTestSeed("~test-quests-done:herald+ambush");
    await c.toChapter(2);
    await c.session.applyTestSeed("~test-quests-done:barrow");
    // What the TV says from nightfall on: the night, then the chapter's close.
    const shown: { loop: string | undefined; countdown: string | null }[] = [];
    for (let guard = 0; guard < 40 && c.store().current === 2; guard += 1) {
      const side = c.table()?.objectives?.side;
      if (side && c.store().sideJobDays?.["grain-cache"] === 2) {
        shown.push({ loop: c.top(), countdown: side.countdown });
      }
      if (await c.tick()) continue;
      await c.press(c.has("end-turn--") ? "end-turn--" : "skull-sim-day-");
    }
    expect(c.store().sideJobDays?.["grain-cache"]).toBe(2);
    expect(new Set(shown.map(({ loop }) => loop))).toEqual(new Set(["day", "chapter"]));
    expect(new Set(shown.map(({ countdown }) => countdown))).toEqual(new Set(["3 days left."]));
    expect(c.table()?.objectives?.side).toMatchObject({ countdown: "2 days left." });
  });

  it("a job done on its last day costs nothing at the Tower", async () => {
    const c = await start({ days: { "last-stand": 1 }, reserve: 9, atTower: true, tower: true });
    completeQuest(c.play(), c.play().groups[0]?.id ?? "", "last-stand");
    c.saveHere();
    await c.press("last-stand-done");
    await c.enterTower();
    expect(c.top()).toBe("tower");
    expect(c.store().pieceTasks ?? []).toEqual([]);
    expect(c.store().detoursClosed).toBeUndefined();
    expect(c.clock().supply).toBe(9);
    expect(c.night()).toMatchObject({ owed: 0, missed: 0 });
    c.expectReplays();
  });

  it("a job done on its last day costs nothing that night", async () => {
    const c = await start({ days: { "last-stand": 1 }, reserve: 9, quiet: true });
    completeQuest(c.play(), c.play().groups[0]?.id ?? "", "last-stand");
    c.saveHere();
    await c.press("last-stand-done");
    await c.toMorning();
    expect(c.store().pieceTasks ?? []).toEqual([]);
    expect(c.store().detoursClosed).toBeUndefined();
    expect(c.clock().supply).toBe(9);
    expect(c.night()).toMatchObject({ owed: 0, missed: 0 });
    c.expectReplays();
  });

  it("two jobs missed on one night are asked for one at a time", async () => {
    const c = await start({ days: { "grain-cache": 1, shrine: 1 }, reserve: 9, quiet: true });
    await c.endTurn();
    expect(c.has(CACHE)).toBe(true);
    expect(c.has(SHRINE)).toBe(false);
    await c.press(CACHE);
    expect(c.has(SHRINE)).toBe(true);
    await c.again();
    expect(c.has(CACHE)).toBe(false);
    await c.press(SHRINE);
    expect(c.clock().supply).toBe(7);
    await c.waits();
    expect(c.play().dayNumber).toBe(2);
    c.expectReplays();
  });

  it("Continue takes no day twice, before nightfall or after it", async () => {
    const c = await start({ days: { "grain-cache": 3, "last-stand": 1 }, quiet: true });
    await c.again();
    expect(c.store().sideJobDays).toMatchObject({ "grain-cache": 3 });
    await c.endTurn();
    expect(c.has(GUARD)).toBe(true);
    await c.again();
    expect(c.store().sideJobDays).toMatchObject({ "grain-cache": 2 });
    expect(c.night()).toMatchObject({ owed: 1, missed: 1 });
    await c.press(GUARD);
    await c.again();
    expect(c.store().sideJobDays).toMatchObject({ "grain-cache": 2 });
    c.expectReplays();
  });
});

describe("a missed Last Stand: its skull goes in with that night's (Bob, 2026-12-30)", () => {
  it("nightfall with the Tower asks for one more", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9 });
    // Tonight's own skull ends the turn. The night then waits for the prompt.
    await c.drop();
    expect(c.phase()).toBe("side-jobs");
    expect(c.task()).toEqual([
      "Take the piece off Grass Sea (West). The days ran out.".replace(
        "Grass Sea",
        c.play().content.board.spaceById.get("W-the-grass-sea")?.name ?? "",
      ),
      STANDS,
    ]);
    expect(c.offers()).toEqual([`${GUARD}-expired`]);
    await c.press(GUARD);
    expect(c.phase()).toBe("skull-prompt");
    expect(c.table()?.skull?.note).toBe("Drop one more skull into the Tower.");
    await c.drop();
    expect(c.phase()).toBe("skull-put");
    expect(c.clock().supply).toBe(7);
    expect(c.night()).toMatchObject({ owed: 0, missed: 0, taken: 2, due: 2 });
    await c.toMorning();
    expect(c.skulls()).toBe(1);
    // The job gives nothing: The Warden's opening is not softened.
    expect(ensureQuests(c.play()).done).not.toContain("last-stand");
    expect(lastStandSoftening(c.play(), true)).toBeNull();
    await c.toMorning();
    expect(c.clock().supply).toBe(6);
    c.expectReplays();
  });

  it("one that goes in while the prompt is up is one of the night's", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9 });
    await c.endTurn();
    expect(c.task()?.at(-1)).toBe(STANDS);
    await c.drop();
    expect(c.offers()).toEqual([`${GUARD}-expired`]);
    // Both are in, so the prompt asks for no third one, and still does not after a restart.
    const enough = "The night's skulls are all in the Tower. Do not drop another.";
    expect(c.task()?.at(-1)).toBe(enough);
    await c.again();
    expect(c.task()?.at(-1)).toBe(enough);
    await c.press(GUARD);
    expect(c.phase()).toBe("skull-put");
    expect(c.clock().supply).toBe(7);
    c.expectReplays();
  });

  it("without the Tower the night draws one more", async () => {
    const c = await start({ days: { "last-stand": 1 }, reserve: 9, known: {} });
    await c.endTurn();
    await c.press(GUARD);
    expect(c.phase()).toBe("skull-sim");
    expect(c.table()?.skull?.lines).toHaveLength(2);
    expect(c.clock().supply).toBe(7);
    await c.toMorning();
    expect(c.skulls()).toBe(1);
    c.expectReplays();
  });

  it("the Tower lost at the night's own step: the skull still due is drawn", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9 });
    await c.endTurn();
    await c.press(GUARD);
    await c.loseTower();
    expect(c.phase()).toBe("skull-sim");
    expect(c.clock().supply).toBe(7);
    c.expectReplays();
  });

  it("a night after a won quest leaves it for the next one", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9, questWon: true });
    await c.endTurn();
    expect(c.task()?.at(-1)).toBe("A quest was won today, so it waits for the next night.");
    await c.press(GUARD);
    await c.waits();
    expect(c.play().dayNumber).toBe(2);
    expect(c.clock().supply).toBe(9);
    expect(c.night()).toMatchObject({ owed: 1, missed: 1 });
    expect(c.table()?.threat).toBe(2);
    await c.again(true);
    await c.toMorning();
    expect(c.clock().supply).toBe(7);
    expect(c.night()).toMatchObject({ owed: 0, missed: 0 });
    await c.toMorning();
    expect(c.clock().supply).toBe(6);
    c.expectReplays();
  });

  it("with 2 left in the reserve, the night's two skulls end the game", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 2 });
    await c.endTurn();
    await c.press(GUARD);
    expect(c.clock().outcome).toBeNull();
    await c.drop();
    expect(c.clock().outcome).toEqual({ lost: true, reason: "skulls" });
    c.expectReplays();
  });
});

describe("a skull that is already in the Tower (DEC-1006)", () => {
  const FIRST = "First say where the extra skull went.";
  const COUNTS = "The skull in the Tower counts as this one, so the night does not ask again.";

  it.each([
    ["stuck", 0, 7],
    ["back", 1, 7],
    ["undo", 1, 7],
  ])("one extra from the turn, then %s", async (answer, left, reserve) => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9 });
    await c.drop(2);
    // The first ended the last turn, so the second came at nightfall's own step.
    expect(c.night()).toMatchObject({ taken: 1, extra: 1 });
    expect(c.phase()).toBe("side-jobs");
    expect(c.task()?.at(-1)).toBe(FIRST);
    expect(c.offers().map((id) => id.replace(/--\d+$/, ""))).toEqual([
      "skull-back",
      "skull-stuck",
      "skull-undo",
    ]);
    await c.press(`skull-${answer}--`);
    expect(c.offers()).toEqual([`${GUARD}-expired`]);
    expect(c.task()?.at(-1)).toBe(answer === "stuck" ? COUNTS : STANDS);
    await c.press(GUARD);
    if (left) expect(c.phase()).toBe("skull-prompt");
    if (left) await c.drop();
    expect(c.clock().supply).toBe(reserve);
    await c.toMorning();
    expect(c.clock().supply).toBe(reserve);
    expect(c.skulls()).toBe(1);
    c.expectReplays();
  });

  it("three at once, both extras stuck, cost three", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9 });
    await c.drop(3);
    await c.press("skull-stuck--");
    // The debt is paid, and one is still too many.
    expect(c.task()?.at(-1)).toBe(FIRST);
    await c.press("skull-stuck--");
    await c.press(GUARD);
    await c.toMorning();
    expect(c.clock().supply).toBe(6);
    c.expectReplays();
  });

  it("the last stuck one still ends the game", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 2 });
    await c.drop(2);
    await c.press("skull-stuck--");
    expect(c.clock().outcome).toEqual({ lost: true, reason: "skulls" });
    c.expectReplays();
  });

  it("a late Done from a second iPad does not pass the question", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9 });
    const other = await sit(c.session);
    await c.endTurn();
    await c.drop(2);
    expect(c.night()).toMatchObject({ extra: 1 });
    await other.act(`${GUARD}-expired`, "continue");
    expect(c.store().pieceTasks).toHaveLength(1);
    expect(c.offers()).toHaveLength(3);
    c.expectReplays();
  });

  it("on a won-quest night one stuck skull pays it, and the night counts as one with a drop", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9, questWon: true });
    await c.drop();
    await c.endTurn();
    expect(c.task()?.at(-1)).toBe(FIRST);
    await c.press("skull-stuck--");
    await c.press(GUARD);
    await c.waits();
    expect(c.play().dayNumber).toBe(2);
    expect(c.clock().supply).toBe(8);
    expect(c.skulls()).toBe(1);
    await c.toMorning();
    expect(c.clock().supply).toBe(7);
    c.expectReplays();
  });

  it("a quiet night paid by a stuck skull counts once, and the next quiet night does not", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 9, quiet: true });
    await c.drop();
    await c.endTurn();
    await c.press("skull-stuck--");
    await c.press(GUARD);
    await c.waits();
    expect(c.clock().supply).toBe(8);
    expect(c.skulls()).toBe(1);
    c.clock().nightsCounted = 7;
    c.saveHere();
    await c.toMorning();
    expect(c.skulls()).toBe(1);
    c.expectReplays();
  });

  it("undoing the morning after keeps a night that a stuck skull also paid", async () => {
    const c = await start({ tower: true, days: { shrine: 9 }, reserve: 3 });
    // Yesterday's: a debt a won quest put off, and a skull nobody has answered for.
    Object.assign(c.night(), { owed: 1, missed: 1, extra: 1 });
    c.saveHere();
    await c.press("skull-stuck--");
    expect(c.clock().supply).toBe(2);
    await c.toMorning();
    expect(c.clock().supply).toBe(1);
    expect(c.skulls()).toBe(1);
    await c.press("skull-undo--");
    expect(c.clock().supply).toBe(2);
    expect(c.night()).toMatchObject({ owed: 1, missed: 0 });
    expect(c.skulls()).toBe(1);
    c.expectReplays();
  });
});

describe("a missed Cache or Shrine: its skull goes on a building at Done", () => {
  const quiet = { reserve: 9, quiet: true } as const;

  it.each([
    ["grain-cache", CACHE, EGANS_END],
    ["shrine", SHRINE, TOMBSTONES],
  ] as const)("%s, with no count: Done, and the building stays unknown", async (id, prompt, at) => {
    const c = await start({ ...quiet, days: { [id]: 1 } });
    await c.endTurn();
    expect(c.task()).toEqual([
      expect.stringContaining("The days ran out."),
      PENALTY_WORDS[`copy.penalty.${id}`],
      "If that is its 4th skull, report that the building fell.",
    ]);
    expect(c.offers()).toEqual([
      `skull-fell--1--${at}`,
      `skull-fell--1--${at}--${id}-expired`,
      `${prompt}-expired`,
    ]);
    expect(c.clock().supply).toBe(9);
    await c.press(prompt);
    expect(c.clock()).toMatchObject({ supply: 8, landingsUnknown: true, nightDrops: [] });
    expect(c.clock().skulls[at]).toBeUndefined();
    expect(c.night()).toMatchObject({ taken: 0, owed: 0 });
    await c.waits();
    expect(c.play().dayNumber).toBe(2);
    expect(c.clock().supply).toBe(8);
    expect(c.skulls()).toBe(0);
    c.expectReplays();
  });

  it("the building fell: one press pays and marks it, and a late one from another iPad does nothing", async () => {
    const c = await start({ ...quiet, days: { "grain-cache": 1, shrine: 2 } });
    const other = await sit(c.session);
    await c.endTurn();
    const fell = `skull-fell--1--${EGANS_END}--grain-cache-expired`;
    // The iPad's "A building fell" sends this job's own press.
    expect(JSON.stringify(c.table()?.fallenPick)).toContain(fell);
    await c.press(fell);
    await other.act(`${CACHE}-expired`, "continue");
    await other.act(fell, "record");
    expect(c.clock().supply).toBe(8);
    expect(c.clock().skulls[EGANS_END]).toBe(4);
    expect(c.store().pieceTasks).toEqual([]);
    c.expectReplays();
  });

  it.each([
    [0, undefined, 1],
    [2, undefined, 3],
    [3, "That is its 4th skull, so it falls.", 4],
  ])("with %i there already, Done alone", async (before, line, after) => {
    const c = await start({ ...quiet, days: { "grain-cache": 1 }, known: { [EGANS_END]: before } });
    await c.endTurn();
    expect(c.task()?.[2]).toBe(line);
    expect(c.offers()).toEqual([`${CACHE}-expired`]);
    await c.press(CACHE);
    expect(c.clock().skulls[EGANS_END]).toBe(after);
    expect(c.clock().supply).toBe(8);
    c.expectReplays();
  });

  it("a fallen building takes none: the prompt only takes the piece off", async () => {
    const c = await start({ ...quiet, days: { "grain-cache": 1 }, known: { [EGANS_END]: 4 } });
    await c.endTurn();
    expect(c.task()).toHaveLength(1);
    await c.press(CACHE);
    expect(c.clock().supply).toBe(9);
    c.expectReplays();
  });

  it("the last skull of the reserve, or the 4th fallen building, ends the game at that press", async () => {
    const last = await start({ quiet: true, reserve: 1, days: { "grain-cache": 1 } });
    await last.endTurn();
    await last.press(CACHE);
    expect(last.clock().outcome).toEqual({ lost: true, reason: "skulls" });
    last.expectReplays();

    const fallen = Object.fromEntries(
      last
        .play()
        .content.board.spaces.filter((row) => row.building && row.id !== EGANS_END)
        .slice(0, 3)
        .map((row) => [row.id, 4]),
    );
    const fourth = await start({ ...quiet, days: { "grain-cache": 1 } });
    fourth.clock().skulls = { ...fallen };
    fourth.saveHere();
    await fourth.endTurn();
    await fourth.again();
    await fourth.press("-expired");
    expect(fourth.clock().outcome).toEqual({ lost: true, reason: "buildings" });
    fourth.expectReplays();
  });
});

describe("a building that fell before the job was missed", () => {
  it.each(["the report first", "the Tower first"])("%s: it takes no skull", async (order) => {
    // Last night's skull felled Egan's End, and 1 is left in the reserve this morning.
    const c = await start({ tower: true, atTower: true, days: { "grain-cache": 3 }, reserve: 2 });
    await c.toMorning();
    const other = await sit(c.session);
    const report = `skull-fell--2--${EGANS_END}`;
    expect(c.has(report)).toBe(true);
    if (order === "the report first") {
      await other.act(report, "record");
      await c.enterTower();
    } else {
      await c.enterTower();
      expect(c.task()).toContain(PENALTY_WORDS["copy.penalty.grain-cache"]);
      await other.act(report, "record");
    }
    expect(c.clock()).toMatchObject({ supply: 1, outcome: null });
    expect(c.clock().skulls[EGANS_END]).toBe(4);
    expect(c.task()).toEqual([expect.stringContaining("You entered the Tower")]);
    expect(c.offers()).toEqual([`${CACHE}-tower`]);
    await c.press(CACHE);
    expect(c.clock()).toMatchObject({ supply: 1, outcome: null });
    expect(c.top()).toBe("tower");
    c.expectReplays();
  });
});

describe("the first Tower entry (DEC-968)", () => {
  const open = { "grain-cache": 2, shrine: 3, "last-stand": 4 } as const;

  it("closes and charges for every open job once, before the Tower opens", async () => {
    const c = await start({ tower: true, atTower: true, days: open, reserve: 9 });
    await c.enterTower();
    for (const prompt of [CACHE, SHRINE, GUARD]) {
      expect(c.top()).toBe("group-turn");
      expect(c.task()?.[0]).toContain("You entered the Tower");
      await c.press(`${prompt}-tower`);
    }
    expect(c.top()).toBe("tower");
    expect(c.clock().supply).toBe(7);
    expect(c.night()).toMatchObject({ owed: 1, missed: 1 });
    await c.retreat();
    expect(c.store().pieceTasks).toEqual([]);
    await c.toMorning();
    // Two at the prompts, then the schedule's one and the Last Stand's.
    expect(c.clock().supply).toBe(5);
    c.expectReplays();
  });

  it.each([
    ["back", 1, null],
    ["stuck", 0, "skulls"],
  ])("1 left and an extra from the turn: %s", async (answer, reserve, reason) => {
    const c = await start({
      tower: true,
      atTower: true,
      days: { "last-stand": 4 },
      reserve: 1,
      quiet: true,
    });
    await c.drop();
    await c.enterTower();
    expect(c.offers()).toHaveLength(3);
    await c.press(`skull-${answer}--`);
    expect(c.clock().supply).toBe(reserve);
    expect(c.clock().outcome?.lost === true ? c.clock().outcome : null).toEqual(
      reason ? { lost: true, reason } : null,
    );
    if (!reason) {
      await c.press(GUARD);
      expect(c.top()).toBe("tower");
    }
    c.expectReplays();
  });

  it("an extra after Done on a won-quest day is asked about at nightfall, with no prompt", async () => {
    const c = await start({
      tower: true,
      atTower: true,
      days: { "last-stand": 4 },
      reserve: 9,
      questWon: true,
    });
    await c.enterTower();
    await c.press(GUARD);
    await c.drop();
    await c.retreat();
    expect(c.night()).toMatchObject({ extra: 1, missed: 1 });
    await c.press("end-turn--");
    expect(c.phase()).toBe("side-jobs");
    expect(c.cue()).toBe("extra");
    expect(c.offers()).toHaveLength(3);
    await c.press("skull-stuck--");
    await c.waits();
    expect(c.play().dayNumber).toBe(2);
    expect(c.clock().supply).toBe(8);
    expect(c.night()).toMatchObject({ owed: 0, missed: 0, extra: 0 });
    await c.toMorning();
    expect(c.clock().supply).toBe(7);
    c.expectReplays();
  });
});

describe("Stop and Continue in the middle of it", () => {
  const AGAIN =
    "If that skull is already on Egan’s End, do not add another. If it was the 4th there, report that the building fell. If not, press Done.";
  const ANSWER = "First go back to the game and answer for the lost job’s skull.";
  const EXTRA = "First go back to the game and say where the extra skull went.";

  it("with no counts: refused with counts, asked again without them", async () => {
    const c = await start({ days: { "grain-cache": 1 }, reserve: 9, quiet: true });
    await c.endTurn();
    expect(await c.stop({ [EGANS_END]: 1 })).toBe(ANSWER);
    await c.quit();
    await c.again();
    expect(c.task()?.at(-1)).toBe(AGAIN);
    expect(c.clock().supply).toBe(9);
    await c.press(CACHE);
    expect(c.clock().supply).toBe(8);
    // Answered, the table may count.
    c.expectReplays();
  });

  it("with known counts it says how many stand there in all", async () => {
    const c = await start({
      days: { "grain-cache": 1 },
      reserve: 9,
      quiet: true,
      known: { [EGANS_END]: 1 },
    });
    await c.endTurn();
    await c.again();
    expect(c.task()?.at(-1)).toBe("Egan’s End then has 2 skulls in all.");
    await c.press(CACHE);
    expect(c.clock().skulls[EGANS_END]).toBe(2);
    c.expectReplays();
  });

  it("an extra at a building's prompt: both refusals, one after the other", async () => {
    const c = await start({ tower: true, days: { "grain-cache": 1 }, reserve: 9, quiet: true });
    await c.drop();
    await c.endTurn();
    expect(c.offers()).toHaveLength(3);
    expect(await c.stop({})).toBe(EXTRA);
    await c.press("skull-back--");
    expect(await c.stop({})).toBe(ANSWER);
    await c.press(CACHE);
    expect(c.clock().supply).toBe(8);
    c.expectReplays();
  });

  it.each([
    ["a crash", true, "stuck", 8],
    ["a crash", true, "back", 9],
    ["the Tower set aside", false, "stuck", 8],
    ["the Tower set aside", false, "back", 9],
  ])("known counts, none inside, %s (Tower: %s): then %s", async (_, tower, answer, reserve) => {
    const c = await start({
      tower: true,
      days: { "last-stand": 1 },
      reserve: 9,
      questWon: true,
      known: {},
    });
    await c.drop();
    await c.endTurn();
    await c.again(tower);
    expect(c.night()).toMatchObject({ extra: 1, missed: 1 });
    expect(c.offers()).toHaveLength(3);
    await c.press(`skull-${answer}--`);
    await c.press(GUARD);
    await c.waits();
    expect(c.play().dayNumber).toBe(2);
    expect(c.clock().supply).toBe(reserve);
    expect(c.night()).toMatchObject({ owed: answer === "stuck" ? 0 : 1 });
    c.expectReplays();
  });

  it("an extra with no missed job is settled by Continue, as before", async () => {
    const c = await start({ tower: true, days: { shrine: 3 }, reserve: 9, quiet: true });
    await c.drop();
    expect(c.night().extra).toBe(1);
    await c.again(true);
    expect(c.night().extra).toBe(0);
  });
});

describe("the TV's forecast with a skull owed (DEC-947)", () => {
  it("counts it once, with the next counted night's drop", async () => {
    const c = await start({ tower: true, days: { "last-stand": 1 }, reserve: 3, questWon: true });
    // Tonight asks for none: then three nights of 1.
    expect(c.table()?.daysLeft).toBe(4);
    await c.endTurn();
    expect(c.table()?.daysLeft).toBe(3);
    await c.press(GUARD);
    await c.waits();
    expect(c.table()?.daysLeft).toBe(2);
    await c.toMorning();
    expect(c.table()?.daysLeft).toBe(1);
  });

  it("1 owed and 1 left on a night the schedule skips is one night", async () => {
    const c = await start({
      tower: true,
      atTower: true,
      days: { "last-stand": 4 },
      reserve: 1,
      quiet: true,
    });
    expect(c.table()?.daysLeft).toBe(2);
    await c.enterTower();
    expect(c.table()).toMatchObject({ daysLeft: 1, threat: 1 });
  });
});

describe("an extra skull inside the Tower on a won-quest day", () => {
  it("lives through a crash and a refused Stop until nightfall asks", async () => {
    const c = await start({
      tower: true,
      atTower: true,
      days: { "last-stand": 4 },
      reserve: 9,
      questWon: true,
    });
    const other = await sit(c.session);
    await c.enterTower();
    await c.press(GUARD);
    await c.drop();
    expect(await c.stop({})).toBe("First go back to the game and say where the extra skull went.");
    await other.act(`${GUARD}-tower`, "continue");
    await c.again(true);
    expect(c.night()).toMatchObject({ extra: 1, owed: 1, missed: 1 });
    await c.retreat();
    await c.press("end-turn--");
    await c.press("skull-back--");
    await c.waits();
    expect(c.clock().supply).toBe(9);
    await c.toMorning();
    expect(c.clock().supply).toBe(7);
    c.expectReplays();
  });

  it("a late fall press while an extra is open does not pay or mark the building", async () => {
    const c = await start({ tower: true, days: { "grain-cache": 1 }, reserve: 9, quiet: true });
    const other = await sit(c.session);
    await c.endTurn();
    const fell = `skull-fell--1--${EGANS_END}--grain-cache-expired`;
    expect(c.has(fell)).toBe(true);
    await c.drop();
    await other.act(fell, "record");
    expect(c.clock()).toMatchObject({ supply: 9 });
    expect(c.clock().skulls[EGANS_END]).toBeUndefined();
    await c.press("skull-stuck--");
    // With nothing owed to the Tower, a stuck one is a skull too many, as ever.
    expect(c.clock().supply).toBe(8);
    await c.press(fell);
    expect(c.clock().supply).toBe(7);
    c.expectReplays();
  });
});

describe("a story without timers, and a log from before them", () => {
  it("closes at the Tower with the same prompts and no cost", async () => {
    const c = await jobsTable(ladder.catalog).arrive({
      tower: true,
      atTower: true,
      days: { "grain-cache": 0, "last-stand": 0 },
      reserve: 9,
    });
    delete c.store().sideJobDays;
    c.saveHere();
    await c.enterTower();
    expect(c.store().pieceTasks).toEqual([
      { id: "grain-cache-tower", lines: [expect.stringContaining("You entered the Tower")] },
      { id: "last-stand-tower", lines: [expect.stringContaining("You entered the Tower")] },
    ]);
    await c.press(`${CACHE}-tower`);
    await c.press(`${GUARD}-tower`);
    await c.retreat();
    await c.toMorning();
    expect(c.clock().supply).toBe(8);
    c.expectReplays();
    c.expectReplays("0.0.0-objectives");
  });
});

describe("a pack that changes while the opening plays", () => {
  const detours = (c: ReturnType<typeof jobsTable>) => c.store().plan.route?.detours;
  const swapped = async (from: Pack, to: Pack, old = false) => {
    const c = await jobsTable(from.catalog).toOpening();
    if (old) {
      c.rewriteSave((state) => {
        delete (state.startedPlay as { story?: unknown }).story;
      });
    } else expect(JSON.stringify(c.savedState())).toContain('"story":{');
    c.install(to.catalog);
    await c.again();
    await c.skipOpening();
    return c;
  };
  const planOf = (pack: Pack) =>
    pack.catalog.stories.find((row) => row.card.id === "test")?.play?.chapters;
  const all = () => [ladder, routed, short];

  it.each([
    ["the timers gone", 0],
    ["the objectives and pieces gone", 1],
    ["1 day in place of 3", 2],
  ])(
    "%s: the game keeps the story it started with, to the job's last day",
    async (_, to) => {
      const c = await swapped(timed, all()[to] as Pack);
      expect(c.store().plan).toEqual(planOf(timed));
      await c.session.applyTestSeed("~test-quests-done:herald+ambush");
      await c.toChapter(2);
      const day = c.play().dayNumber;
      while (!c.has(CACHE)) {
        const { side } = c.table()?.objectives ?? {};
        if (c.phase() === "groups" && c.play().dayNumber === day + 2) {
          expect(side).toMatchObject({ countdown: LADDER_WORDS["copy.timer.last-day"] });
        }
        const next = ["skull-sim-day-", "end-turn--"].find((id) => c.has(id));
        if (next) await c.press(next);
        else if (!(await c.tick())) throw new Error(`Stuck: ${c.offers()}`);
      }
      expect(c.play().dayNumber).toBe(day + 2);
      expect(c.task()?.[1]).toBe(PENALTY_WORDS["copy.penalty.grain-cache"]);
      // The whole story is in the save only while the opening plays.
      expect(c.state().startedPlay).not.toHaveProperty("story");
    },
    20_000,
  );

  it("the timers arrive: this game has none, and the next new game has them", async () => {
    const c = await swapped(ladder, timed);
    expect(c.store().plan).toEqual(planOf(ladder));
    const fresh = await jobsTable(timed.catalog).start();
    expect(detours(fresh)?.[0]).toMatchObject({ days: 3 });
  });

  it("a save from before the story was kept takes the pack as it is now, without timers", async () => {
    const c = await swapped(ladder, timed, true);
    expect(c.store().plan.pieces).toEqual(planOf(timed)?.pieces);
    expect(detours(c)).toEqual([
      { id: "grain-cache", chapter: 2 },
      { id: "shrine", chapter: 3 },
      { id: "last-stand", chapter: 3 },
    ]);
  });
});
