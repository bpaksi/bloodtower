import { describe, expect, it } from "vitest";
import { configureChapters } from "../chapter/chapters.ts";
import { questPlay } from "../quest/fixtures.ts";
import { type BeatSnapshot, beatsBetween, snapshotBeats } from "./beats.ts";
import { placementCandidates, placeQuests } from "./placement.ts";
import { PROVING_GROUNDS_BOARD } from "./playContent.ts";
import type { ShellState } from "./state.ts";

/*
 * The Engine Beat Registry (#954): typed beats from a step's before and after, with the runtime
 * context the pack's bindings are scoped by. No asset id is named here and there is no `venue`.
 */

const shell = { eventSeq: 7 } as unknown as ShellState;

const snapshotOf = (
  play: BeatSnapshot["play"],
  over: Partial<Omit<BeatSnapshot, "play">> = {},
): BeatSnapshot => ({
  play,
  day: 2,
  groups: {},
  chapter: null,
  entered: [],
  chaptersWon: 0,
  seals: [],
  battle: null,
  battles: { won: 0, retreated: 0, fallen: 0 },
  tomb: null,
  tower: null,
  turn: false,
  ending: false,
  choice: false,
  ...over,
});

const setUp = () => {
  const { play, groupId } = questPlay(["hero-a", "hero-b"]);
  return { play, groupId };
};

describe("beats from a step (#954)", () => {
  it("a North village: space.arrive then building.enter, each with the board's context", () => {
    const { play, groupId } = setUp();
    const before = snapshotOf(play, {
      groups: { [groupId]: { spaceId: "N-greenbridge", inside: false } },
    });
    const arrived = snapshotOf(play, {
      groups: { [groupId]: { spaceId: "N-egans-end", inside: false } },
    });
    const arrive = beatsBetween(shell, before, arrived);
    expect(arrive.map((beat) => beat.beat)).toEqual(["space.arrive"]);
    expect(arrive[0]?.context).toEqual({
      space: "N-egans-end",
      kingdom: "N",
      terrain: "grasslands",
      building_type: "village",
      first_visit: true,
    });
    expect(arrive[0]).toMatchObject({ kind: "beat", v: 1, seq: 7, index: 0 });
    expect(arrive[0]?.context).not.toHaveProperty("venue");

    const inside = snapshotOf(play, {
      groups: { [groupId]: { spaceId: "N-egans-end", inside: true } },
    });
    const enter = beatsBetween(shell, arrived, inside);
    expect(enter.map((beat) => beat.beat)).toEqual(["building.enter"]);
    expect(enter[0]?.context).toMatchObject({
      building_type: "village",
      kingdom: "N",
      first_visit: true,
    });

    // Out and back in: a leave, and the second visit is not a first one.
    const out = beatsBetween(shell, inside, arrived);
    expect(out.map((beat) => beat.beat)).toEqual(["building.leave"]);
    const again = beatsBetween(shell, arrived, inside);
    expect(again[0]?.context.first_visit).toBe(false);
  });

  it("first_visit is kept on the play state, so it holds across steps", () => {
    const { play, groupId } = setUp();
    const at = (spaceId: string) =>
      snapshotOf(play, { groups: { [groupId]: { spaceId, inside: false } } });
    expect(beatsBetween(shell, at("N-fivepint"), at("N-dayside"))[0]?.context.first_visit).toBe(
      true,
    );
    beatsBetween(shell, at("N-dayside"), at("N-fivepint"));
    expect(beatsBetween(shell, at("N-fivepint"), at("N-dayside"))[0]?.context.first_visit).toBe(
      false,
    );
    expect(play.visited).toContain("space:N-dayside");
  });

  it("a named character boss: reveal on its first battle, a phase change, then the defeat", () => {
    const { play, groupId } = setUp();
    const battle = (phase: number) => ({
      serial: "b-1",
      boss: "warden",
      phase,
      quest: "lost-cairn",
      questType: null,
      spaceId: "N-lodestone-mountains",
    });
    const idle = snapshotOf(play, {
      groups: { [groupId]: { spaceId: "N-lodestone-mountains", inside: false } },
    });
    const started = { ...idle, battle: battle(1) };
    const start = beatsBetween(shell, idle, started);
    expect(start.map((beat) => beat.beat)).toEqual(["boss.reveal", "battle.start"]);
    expect(start[0]?.context).toMatchObject({
      boss: "warden",
      quest: "lost-cairn",
      kingdom: "N",
      terrain: "mountains",
      phase: "1",
      first_visit: true,
    });

    const phased = { ...started, battle: battle(2) };
    const phase = beatsBetween(shell, started, phased);
    expect(phase.map((beat) => beat.beat)).toEqual(["boss.phase_change"]);
    expect(phase[0]?.context).toMatchObject({ boss: "warden", phase: "2" });

    const won = { ...idle, battles: { won: 1, retreated: 0, fallen: 0 } };
    const end = beatsBetween(shell, phased, won);
    expect(end.map((beat) => beat.beat)).toEqual(["battle.victory", "boss.defeat"]);

    // A second fight with the same boss is no first reveal.
    const rematch = { ...idle, battle: { ...battle(1), serial: "b-2" } };
    expect(beatsBetween(shell, won, rematch)[0]?.context.first_visit).toBe(false);
  });

  it("a fall or a retreat is battle.defeat", () => {
    const { play } = setUp();
    const fighting = snapshotOf(play, {
      battle: {
        serial: "b-1",
        boss: null,
        phase: 1,
        quest: null,
        questType: null,
        spaceId: null,
      },
    });
    const fell = snapshotOf(play, { battles: { won: 0, retreated: 0, fallen: 1 } });
    expect(beatsBetween(shell, fighting, fell).map((beat) => beat.beat)).toEqual(["battle.defeat"]);
  });

  it("a day, a chapter, a seal and the finale each have their beat", () => {
    const { play } = setUp();
    const before = snapshotOf(play, { entered: [1] });
    const after = snapshotOf(play, {
      day: 3,
      entered: [1, 2],
      chaptersWon: 1,
      seals: ["seal-a"],
      tower: { level: "basement", view: "door", roomKey: "0-0" },
      choice: true,
      ending: true,
    });
    expect(beatsBetween(shell, before, after).map((beat) => beat.beat)).toEqual([
      "chapter.end",
      "chapter.start",
      "day.dawn",
      "finale.approach",
      "tower.door",
      "seal.break",
      "finale.choice",
      "finale.ending",
    ]);
  });

  it("Tomb crawl: listens distinguish quiet, trap, and danger; traps, threshold, signet, and exit emit beats", () => {
    const { play } = setUp();
    const tombBase = {
      questId: "barrow",
      at: "0",
      step: "room" as const,
      trap: null,
      stance: null,
      heard: null,
      hint: null,
    };
    const enterSnap = snapshotOf(play, { tomb: tombBase });
    const entered = beatsBetween(shell, snapshotOf(play), enterSnap);
    expect(entered.map((beat) => beat.beat)).toEqual(["dungeon.enter"]);
    expect(entered[0]?.context).toMatchObject({
      quest: "barrow",
      quest_type: "tomb",
      first_visit: true,
    });

    // Listen cues: quiet, trap, and danger emit distinct beat IDs.
    const quietSnap = snapshotOf(play, {
      tomb: { ...tombBase, heard: 1, hint: "nothing" },
    });
    expect(beatsBetween(shell, enterSnap, quietSnap).map((beat) => beat.beat)).toEqual([
      "dungeon.listen.quiet",
    ]);

    const trapListenSnap = snapshotOf(play, {
      tomb: { ...tombBase, heard: 2, hint: "trap" },
    });
    expect(beatsBetween(shell, quietSnap, trapListenSnap).map((beat) => beat.beat)).toEqual([
      "dungeon.listen.trap",
    ]);

    const dangerListenSnap = snapshotOf(play, {
      tomb: { ...tombBase, heard: 3, hint: "battle" },
    });
    expect(beatsBetween(shell, trapListenSnap, dangerListenSnap).map((beat) => beat.beat)).toEqual([
      "dungeon.listen.danger",
    ]);

    // Stepping into a trap room emits dungeon.trap with kind and stance (no spurious corridor beat).
    const trapRoomSnap = snapshotOf(play, {
      tomb: {
        ...tombBase,
        at: "1",
        step: "trap",
        trap: "pit",
        stance: "on-guard",
      },
    });
    const trapBeats = beatsBetween(shell, dangerListenSnap, trapRoomSnap);
    expect(trapBeats.map((beat) => beat.beat)).toEqual(["dungeon.trap"]);
    expect(trapBeats[0]?.context).toMatchObject({
      quest: "barrow",
      quest_type: "tomb",
      phase: "pit",
      mood: "on-guard",
    });

    // Moving to an ordinary room emits dungeon.corridor.
    const roomTwoSnap = snapshotOf(play, {
      tomb: { ...tombBase, at: "2", step: "room" },
    });
    expect(beatsBetween(shell, trapRoomSnap, roomTwoSnap).map((beat) => beat.beat)).toEqual([
      "dungeon.corridor",
    ]);

    // Through the trap, or back from the guardian, in the same room: its doors show again (#1409).
    const throughSnap = snapshotOf(play, { tomb: { ...tombBase, at: "1", step: "room" } });
    expect(beatsBetween(shell, trapRoomSnap, throughSnap).map((beat) => beat.beat)).toEqual([
      "dungeon.corridor",
    ]);
    expect(beatsBetween(shell, throughSnap, throughSnap)).toEqual([]);

    // Threshold before the guardian, then signet after victory, then exit.
    const thresholdSnap = snapshotOf(play, {
      tomb: { ...tombBase, at: "2", step: "threshold" },
    });
    const thresholdBeats = beatsBetween(shell, roomTwoSnap, thresholdSnap);
    expect(thresholdBeats.map((beat) => beat.beat)).toEqual(["dungeon.threshold"]);
    expect(thresholdBeats[0]?.context).toMatchObject({ quest: "barrow", first_visit: true });

    const battleSnap = snapshotOf(play, {
      tomb: { ...tombBase, at: "3", step: "battle" },
    });
    const signetSnap = snapshotOf(play, {
      tomb: { ...tombBase, at: "3", step: "signet" },
    });
    expect(beatsBetween(shell, battleSnap, signetSnap).map((beat) => beat.beat)).toEqual([
      "dungeon.signet",
    ]);

    const exitSnap = snapshotOf(play, {
      tomb: { ...tombBase, at: "exit", step: "room" },
    });
    const exitBeats = beatsBetween(shell, signetSnap, exitSnap);
    expect(exitBeats.map((beat) => beat.beat)).toEqual(["dungeon.exit"]);
    expect(exitBeats[0]?.context).toMatchObject({ quest: "barrow", first_visit: true });
  });

  it("Tower assault: names the room after finale.approach on every entry and emits level-scoped transitions", () => {
    const { play } = setUp();
    const idle = snapshotOf(play);
    const basementDoor = snapshotOf(play, {
      tower: { level: "basement", view: "door", roomKey: "0-0" },
    });
    // Which of the two has the stage is the host's to say (server/core/stageRoom.test.ts).
    const entered = beatsBetween(shell, idle, basementDoor);
    expect(entered.map((beat) => beat.beat)).toEqual(["finale.approach", "tower.door"]);
    expect(entered.at(-1)?.context).toMatchObject({ phase: "basement", first_visit: true });

    // Re-entering directly onto pending stairs or the opened Warden room follows with that beat.
    const resumeStairs = beatsBetween(
      shell,
      idle,
      snapshotOf(play, { tower: { level: "basement", view: "stairs", roomKey: "0-2" } }),
    );
    expect(resumeStairs.map((beat) => beat.beat)).toEqual(["finale.approach", "tower.stairs"]);
    expect(resumeStairs.at(-1)?.context).toMatchObject({ phase: "basement" });

    const resumeWarden = beatsBetween(
      shell,
      idle,
      snapshotOf(play, { tower: { level: "tower", view: "warden", roomKey: "2-2" } }),
    );
    expect(resumeWarden.map((beat) => beat.beat)).toEqual([
      "finale.approach",
      "tower.warden.arrive",
    ]);
    expect(resumeWarden.at(-1)?.context).toMatchObject({
      boss: "warden",
      phase: "tower",
      first_visit: true,
    });

    const basementTrap = snapshotOf(play, {
      tower: { level: "basement", view: "trap", roomKey: "0-0" },
    });
    const trapBeats = beatsBetween(shell, basementDoor, basementTrap);
    expect(trapBeats.map((beat) => beat.beat)).toEqual(["tower.trap"]);
    expect(trapBeats[0]?.context).toMatchObject({ phase: "basement" });

    const basementShrine = snapshotOf(play, {
      tower: { level: "basement", view: "shrine", roomKey: "0-1" },
    });
    const shrineBeats = beatsBetween(shell, basementTrap, basementShrine);
    expect(shrineBeats.map((beat) => beat.beat)).toEqual(["tower.shrine"]);
    expect(shrineBeats[0]?.context).toMatchObject({ phase: "basement", first_visit: true });

    const basementStairs = snapshotOf(play, {
      tower: { level: "basement", view: "stairs", roomKey: "0-2" },
    });
    const stairsBeats = beatsBetween(shell, basementShrine, basementStairs);
    expect(stairsBeats.map((beat) => beat.beat)).toEqual(["tower.stairs"]);
    expect(stairsBeats[0]?.context).toMatchObject({ phase: "basement" });

    const mainDoor = snapshotOf(play, {
      tower: { level: "main", view: "door", roomKey: "1-0" },
    });
    const mainBeats = beatsBetween(shell, basementStairs, mainDoor);
    expect(mainBeats.map((beat) => beat.beat)).toEqual(["tower.door"]);
    expect(mainBeats[0]?.context).toMatchObject({ phase: "main", first_visit: true });

    // A second door on main is no longer first_visit for that level.
    const mainDoor2 = snapshotOf(play, {
      tower: { level: "main", view: "door", roomKey: "1-1" },
    });
    const main2Beats = beatsBetween(shell, mainDoor, mainDoor2);
    expect(main2Beats.map((beat) => beat.beat)).toEqual(["tower.door"]);
    expect(main2Beats[0]?.context).toMatchObject({ phase: "main", first_visit: false });

    // Summit Warden arrival (second time after resume above -> first_visit is false).
    const wardenArrive = snapshotOf(play, {
      tower: { level: "tower", view: "warden", roomKey: "2-2" },
    });
    const wardenBeats = beatsBetween(shell, mainDoor2, wardenArrive);
    expect(wardenBeats.map((beat) => beat.beat)).toEqual(["tower.warden.arrive"]);
    expect(wardenBeats[0]?.context).toMatchObject({
      boss: "warden",
      phase: "tower",
      first_visit: false,
    });
  });

  it("snapshotBeats reads Tomb trap/stance and all Tower views (door, trap, shrine, stairs, warden, battle, last-choice) and throws if Tower record is missing", () => {
    const { play, groupId } = setUp();
    const stateWith = (stack: { loopId: string; local: unknown }[]) =>
      ({
        play,
        eventSeq: 9,
        loops: { stack },
      }) as unknown as ShellState;

    // Missing Tower record throws loudly rather than inventing a fallback level.
    expect(() =>
      snapshotBeats(
        stateWith([{ loopId: "tower", local: { groupId, step: { kind: "room" }, serial: 0 } }]),
      ),
    ).toThrow(/has no Tower/);

    const chapters = configureChapters(play, {
      chapters: [{ id: "ch-1", index: 1, kingdoms: ["N"], quests: [] }],
      seals: [],
      sealBreakMin: 1,
      foeLevel: { chapter1: 1, perChapter: 1 },
    });
    chapters.tower = {
      levels: [
        ["trap", "shrine", "stair_guard"],
        ["guard", "shrine", "stair_guard"],
        ["guard", "trap", "warden"],
      ],
      guardLevel: 2,
      found: ["0-0", "0-1"],
      cleared: ["0-0", "0-1"],
      rested: [],
      standing: {},
      battles: 0,
      climbPending: false,
    };

    const tombSnap = snapshotBeats(
      stateWith([
        {
          loopId: "tomb",
          local: {
            groupId,
            questId: "barrow",
            at: 1,
            step: {
              kind: "trap",
              trap: "falling-rocks",
              stance: "bold",
              applied: null,
              wait: null,
              waitDone: false,
            },
            heard: { direction: "ahead", hint: "trap", serial: 4 },
          },
        },
      ]),
    );
    expect(tombSnap?.tomb).toEqual({
      questId: "barrow",
      at: "1",
      step: "trap",
      trap: "falling-rocks",
      stance: "bold",
      heard: 4,
      hint: "trap",
    });

    const shrineSnap = snapshotBeats(
      stateWith([{ loopId: "tower", local: { groupId, step: { kind: "room" }, serial: 1 } }]),
    );
    expect(shrineSnap?.tower).toEqual({ level: "basement", view: "shrine", roomKey: "0-1" });

    const trapSnap = snapshotBeats(
      stateWith([
        {
          loopId: "tower",
          local: {
            groupId,
            step: { kind: "room" },
            serial: 2,
            sprung: { room: "0-0", lost: {} },
          },
        },
      ]),
    );
    expect(trapSnap?.tower).toEqual({ level: "basement", view: "trap", roomKey: "0-0" });

    // Stairs: basement stair guard cleared, climbPending true -> basement stairs (0-2).
    chapters.tower = {
      ...chapters.tower,
      found: ["0-0", "0-1", "0-2"],
      cleared: ["0-0", "0-1", "0-2"],
      rested: ["0-1"],
      climbPending: true,
    };
    const stairsSnap = snapshotBeats(
      stateWith([{ loopId: "tower", local: { groupId, step: { kind: "room" }, serial: 3 } }]),
    );
    expect(stairsSnap?.tower).toEqual({ level: "basement", view: "stairs", roomKey: "0-2" });

    // Door on main once climbed.
    chapters.tower = { ...chapters.tower, climbPending: false };
    const mainDoorSnap = snapshotBeats(
      stateWith([{ loopId: "tower", local: { groupId, step: { kind: "room" }, serial: 4 } }]),
    );
    expect(mainDoorSnap?.tower).toEqual({ level: "main", view: "door", roomKey: "1-0" });

    // Battle state in Tower.
    const battleSnap = snapshotBeats(
      stateWith([
        {
          loopId: "tower",
          local: { groupId, step: { kind: "battle", started: true }, serial: 5 },
        },
      ]),
    );
    expect(battleSnap?.tower).toEqual({ level: "main", view: "battle", roomKey: "1-0" });

    // Opened Warden room at the summit (2-2).
    chapters.tower = {
      ...chapters.tower,
      found: ["0-0", "0-1", "0-2", "1-0", "1-1", "1-2", "2-0", "2-1", "2-2"],
      cleared: ["0-0", "0-1", "0-2", "1-0", "1-1", "1-2", "2-0", "2-1"],
      rested: ["0-1", "1-1"],
      climbPending: false,
    };
    const wardenSnap = snapshotBeats(
      stateWith([{ loopId: "tower", local: { groupId, step: { kind: "room" }, serial: 6 } }]),
    );
    expect(wardenSnap?.tower).toEqual({ level: "tower", view: "warden", roomKey: "2-2" });

    // Last choice returns null so no spurious Tower view beat fires.
    const lastChoiceSnap = snapshotBeats(
      stateWith([
        {
          loopId: "tower",
          local: { groupId, step: { kind: "last-choice", vote: {} }, serial: 7 },
        },
      ]),
    );
    expect(lastChoiceSnap?.tower).toBeNull();
  });

  it("a new game's first step is its chapter.start; a Continue replays nothing", () => {
    const { play, groupId } = setUp();
    const fresh = snapshotOf(play, {
      day: 1,
      entered: [1],
      groups: { [groupId]: { spaceId: "N-egans-end", inside: false } },
    });
    expect(beatsBetween(shell, null, fresh).map((beat) => beat.beat)).toEqual(["chapter.start"]);
    const continued = snapshotOf(play, { day: 4, entered: [1] });
    expect(beatsBetween(shell, null, continued)).toEqual([]);
    // A step that swapped the play object (Continue rebuilt it) is not a beat either.
    const other = setUp().play;
    expect(beatsBetween(shell, snapshotOf(other), snapshotOf(play, { day: 5 }))).toEqual([]);
  });
});

describe("random quest placement (#954, ADR 0005)", () => {
  const cave = { quest: "lost-cairn", kingdom: "N" as const, terrain: "mountains" };

  it("draws a North mountain space, the same one for the same seed", () => {
    const first = placeQuests(PROVING_GROUNDS_BOARD, [cave], "seed-1");
    const space = first.placed["lost-cairn"];
    expect(placementCandidates(PROVING_GROUNDS_BOARD, cave)).toContain(space);
    expect(space?.startsWith("N-")).toBe(true);
    expect(PROVING_GROUNDS_BOARD.spaceById.get(space as string)?.terrain).toBe("mountains");
    expect(placeQuests(PROVING_GROUNDS_BOARD, [cave], "seed-1")).toEqual(first);
  });

  it("spreads over the candidates across seeds", () => {
    const spaces = new Set(
      Array.from(
        { length: 40 },
        (_, index) =>
          placeQuests(PROVING_GROUNDS_BOARD, [cave], `seed-${index}`).placed[cave.quest],
      ),
    );
    expect(spaces.size).toBeGreaterThan(1);
  });

  it("depends only on the seed and the quest: adding a quest does not move another", () => {
    const alone = placeQuests(PROVING_GROUNDS_BOARD, [cave], "seed-x").placed["lost-cairn"];
    const withOther = placeQuests(
      PROVING_GROUNDS_BOARD,
      [{ quest: "west-camp", kingdom: "W" }, cave],
      "seed-x",
    ).placed["lost-cairn"];
    expect(withOther).toBe(alone);
  });

  it("never takes a used space, and names a placement with nowhere to go", () => {
    const candidates = placementCandidates(PROVING_GROUNDS_BOARD, cave);
    const taken = new Set(candidates.slice(1));
    const forced = placeQuests(PROVING_GROUNDS_BOARD, [cave], "seed-y", taken);
    expect(forced.placed["lost-cairn"]).toBe(candidates[0]);
    const none = placeQuests(PROVING_GROUNDS_BOARD, [cave], "seed-y", new Set(candidates));
    expect(none).toEqual({ placed: {}, unplaced: ["lost-cairn"] });
  });
});
