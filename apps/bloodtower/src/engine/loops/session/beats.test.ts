import { describe, expect, it } from "vitest";
import { questPlay } from "../quest/fixtures.ts";
import { type BeatSnapshot, beatsBetween } from "./beats.ts";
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
  tower: false,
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
    const battle = (phases: number) => ({
      serial: "b-1",
      boss: "warden",
      phases,
      quest: "lost-cairn",
      questType: null,
      spaceId: "N-lodestone-mountains",
    });
    const idle = snapshotOf(play, {
      groups: { [groupId]: { spaceId: "N-lodestone-mountains", inside: false } },
    });
    const started = { ...idle, battle: battle(0) };
    const start = beatsBetween(shell, idle, started);
    expect(start.map((beat) => beat.beat)).toEqual(["boss.reveal", "battle.start"]);
    expect(start[0]?.context).toMatchObject({
      boss: "warden",
      quest: "lost-cairn",
      kingdom: "N",
      terrain: "mountains",
      first_visit: true,
    });

    const phased = { ...started, battle: battle(1) };
    const phase = beatsBetween(shell, started, phased);
    expect(phase.map((beat) => beat.beat)).toEqual(["boss.phase_change"]);
    expect(phase[0]?.context).toMatchObject({ boss: "warden", phase: "2" });

    const won = { ...idle, battles: { won: 1, retreated: 0, fallen: 0 } };
    const end = beatsBetween(shell, phased, won);
    expect(end.map((beat) => beat.beat)).toEqual(["battle.victory", "boss.defeat"]);

    // A second fight with the same boss is no first reveal.
    const rematch = { ...idle, battle: { ...battle(0), serial: "b-2" } };
    expect(beatsBetween(shell, won, rematch)[0]?.context.first_visit).toBe(false);
  });

  it("a fall or a retreat is battle.defeat", () => {
    const { play } = setUp();
    const fighting = snapshotOf(play, {
      battle: {
        serial: "b-1",
        boss: null,
        phases: 0,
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
      tower: true,
      choice: true,
      ending: true,
    });
    expect(beatsBetween(shell, before, after).map((beat) => beat.beat)).toEqual([
      "chapter.end",
      "chapter.start",
      "day.dawn",
      "finale.approach",
      "seal.break",
      "finale.choice",
      "finale.ending",
    ]);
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
