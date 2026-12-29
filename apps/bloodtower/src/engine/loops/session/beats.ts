import type { BeatContext } from "@dark-tower/pack-core";
import type { TrapKind, TrapStance } from "../../rules/trap/index.ts";
import type { BattleLocal } from "../battle/play.ts";
import type { BoardSpace } from "../chapter/board.ts";
import { tryChapters } from "../chapter/chapters.ts";
import type { PlayState } from "../chapter/playState.ts";
import type { FortressLocal } from "../fortress/loop.ts";
import { fortressConfigOf, keepOf } from "../fortress/record.ts";
import type { GameLocal } from "../game/loop.ts";
import { ensureQuests } from "../quest/store.ts";
import type { TombHint } from "../tomb/layout.ts";
import type { TombLocal } from "../tomb/loop.ts";
import { TOWER_LEVELS, type TowerLevel } from "../tower/deal.ts";
import type { TowerLocal } from "../tower/loop.ts";
import { nextRoom, roomsOf, towerRecordOf } from "../tower/record.ts";
import type { ShellEffect } from "./effects.ts";
import type { ShellState } from "./state.ts";

/*
 * The Engine Beat Registry events (#954). The loops that play the game do not know about beats, so
 * the session compares the play state before and after each step, as it does for key moments, and
 * emits one `beat` effect per moment: a party lands on a space, walks into a building, a day
 * dawns, a dungeon opens, a battle starts and ends, a boss shows, changes phase or falls, a
 * chapter opens or closes, a seal breaks, the finale. Each beat carries the runtime context the
 * pack's bindings are scoped by (space, building type, kingdom, terrain from the board, quest and
 * quest type, boss, phase, chapter, first visit). No asset id is named here: the host resolves the
 * beat against the story's bindings (story first, then base). There is no `venue`.
 *
 * `first_visit` is kept in the play state (`play.visited`), so it survives a checkpoint and a
 * Continue, and a story beat bound with `first_visit: true` plays once, then falls back to base.
 */

export type BeatEffect = Extract<ShellEffect, { kind: "beat" }>;

type GroupSnap = { spaceId: string; inside: boolean };
type BattleSnap = {
  serial: string;
  boss: string | null;
  /** The adversary's phase as the TV shows it now, 1 or more. */
  phase: number;
  quest: string | null;
  questType: string | null;
  spaceId: string | null;
};
type TombSnap = {
  questId: string;
  at: string;
  step: TombLocal["step"]["kind"];
  trap: TrapKind | null;
  stance: TrapStance | null;
  heard: number | null;
  hint: TombHint | null;
};

export type TowerSnapView = "door" | "shrine" | "stairs" | "trap" | "battle" | "warden";

export type TowerSnap = {
  level: TowerLevel;
  view: TowerSnapView;
  roomKey: string;
};

export type BeatSnapshot = {
  /** The play object this was read from: a diff across two plays (Continue) is not a beat. */
  play: PlayState;
  day: number;
  groups: Record<string, GroupSnap>;
  chapter: number | null;
  entered: number[];
  chaptersWon: number;
  seals: string[];
  battle: BattleSnap | null;
  battles: { won: number; retreated: number; fallen: number };
  tomb: TombSnap | null;
  tower: TowerSnap | null;
  /** A group's turn is open. */
  turn: boolean;
  /** The finale's ending is showing (the game's outcome scene). */
  ending: boolean;
  /** The Tower's last-choice vote is open. */
  choice: boolean;
};

const frame = <T>(state: ShellState, loopId: string): T | undefined =>
  state.loops.stack.find((row) => row.loopId === loopId)?.local as T | undefined;

/** The Tower's adversary is the story's Warden character (C5/08). */
export const TOWER_BOSS = "warden";

/** Derives the Tower's active level and room view for beat emission, or null outside room play. */
const towerSnapOf = (play: PlayState, tower: TowerLocal | undefined): TowerSnap | null => {
  if (!tower || tower.step.kind === "last-choice") return null;
  const record = towerRecordOf(play);
  if (!record) throw new Error("The Tower loop runs and the game has no Tower.");
  const rooms = roomsOf(record);
  const at = (key: string | undefined) => rooms.find((row) => row.key === key);
  const next = nextRoom(record) ?? rooms.at(-1);
  if (!next) return null;
  const levelOf = (level: number): TowerLevel => {
    const name = TOWER_LEVELS[level];
    if (!name) throw new Error(`The Tower has no level ${level + 1}.`);
    return name;
  };
  if (tower.step.kind === "battle") {
    return { level: levelOf(next.level), view: "battle", roomKey: next.key };
  }
  const sprung = at(tower.sprung?.room);
  if (sprung) return { level: levelOf(sprung.level), view: "trap", roomKey: sprung.key };
  if (record.climbPending) {
    const beaten = rooms[rooms.findIndex((row) => row.key === next.key) - 1] ?? next;
    return { level: levelOf(beaten.level), view: "stairs", roomKey: beaten.key };
  }
  if (next.kind === "warden" && record.found.includes(next.key)) {
    return { level: levelOf(next.level), view: "warden", roomKey: next.key };
  }
  const latest = at(record.found.at(-1));
  if (latest?.kind === "shrine" && !record.rested.includes(latest.key)) {
    return { level: levelOf(latest.level), view: "shrine", roomKey: latest.key };
  }
  return { level: levelOf(next.level), view: "door", roomKey: next.key };
};

const outerFortressFight = (state: ShellState, play: PlayState): boolean => {
  const fortress = frame<FortressLocal>(state, "fortress");
  if (fortress?.step.kind !== "battle") return false;
  return keepOf(fortressConfigOf(play, fortress.questId)).id !== fortress.step.position;
};

/** Reads what the beats are made of, or null before play. Copies; never mutates. */
export const snapshotBeats = (state: ShellState): BeatSnapshot | null => {
  const play = state.play;
  if (!play) return null;
  const quests = ensureQuests(play);
  const chapters = tryChapters(play);
  const battle = frame<BattleLocal>(state, "battle");
  const tomb = frame<TombLocal>(state, "tomb");
  const tower = frame<TowerLocal>(state, "tower");
  const game = frame<GameLocal>(state, "game");
  const groupOf = (groupId: string) => play.groups.find((group) => group.id === groupId);
  const battleQuest =
    battle?.guardianOf ?? (battle ? questAt(play, groupOf(battle.groupId)?.spaceId) : null);
  // A Fortress's boss is its commander: an outer position's battle sends no boss beat (MEC-029).
  const outer = outerFortressFight(state, play);
  const bosses = play.bosses ?? {};
  return {
    play,
    day: play.dayNumber,
    groups: Object.fromEntries(
      play.groups.map((group) => [
        group.id,
        { spaceId: group.spaceId, inside: group.insideBuilding },
      ]),
    ),
    chapter: chapters ? chapters.current : null,
    entered: [...(chapters?.entered ?? [])],
    chaptersWon: (chapters?.nodes ?? []).filter((node) => node === "won").length,
    seals: [...(chapters?.brokenSeals ?? [])],
    battle: battle
      ? {
          serial: `${battle.groupId}:${battle.foeName}:${battle.foeStart}`,
          boss:
            battle.battle.foe.boss !== undefined
              ? TOWER_BOSS
              : !outer && battleQuest && Object.hasOwn(bosses, battleQuest)
                ? (bosses[battleQuest] ?? null)
                : null,
          // The phase on screen, as `bossViewOf` shows it: a result beat keeps the phase it was made in.
          phase: battle.beats[0]?.phase ?? (battle.battle.phases ?? 0) + 1,
          quest: battleQuest,
          questType: battleQuest ? questTypeOf(play, battleQuest) : null,
          spaceId: groupOf(battle.groupId)?.spaceId ?? null,
        }
      : null,
    battles: {
      won: quests.battles?.won ?? 0,
      retreated: quests.battles?.retreated ?? 0,
      fallen: quests.battles?.fallen ?? 0,
    },
    tomb: tomb
      ? {
          questId: tomb.questId,
          at: String(tomb.at),
          step: tomb.step.kind,
          trap: tomb.step.kind === "trap" ? tomb.step.trap : null,
          stance: tomb.step.kind === "trap" ? tomb.step.stance : null,
          heard: tomb.heard?.serial ?? null,
          hint: tomb.heard?.hint ?? null,
        }
      : null,
    tower: towerSnapOf(play, tower),
    turn: state.loops.stack.some((row) => row.loopId === "group-turn"),
    ending: Boolean(game?.phase === "outcome" && game.outcome && game.end?.reason !== undefined),
    choice: state.loops.stack.some((row) => row.loopId === "tower-end"),
  };
};

/** The quest whose marker stands on a space this chapter, or null. */
const questAt = (play: PlayState, spaceId: string | undefined): string | null => {
  if (!spaceId) return null;
  const quests = ensureQuests(play);
  return Object.hasOwn(quests.bySpace, spaceId) ? (quests.bySpace[spaceId] ?? null) : null;
};

const questTypeOf = (play: PlayState, questId: string): string | null => {
  const quests = ensureQuests(play);
  return quests.dungeonDefs?.find((def) => def.id === questId)?.type ?? null;
};

const chapterId = (play: PlayState, index: number | null): string | undefined => {
  if (index === null) return undefined;
  return tryChapters(play)?.plan.chapters.find((chapter) => chapter.index === index)?.id;
};

/** Space context from the board: its id, kingdom, terrain and building type. */
const placeContext = (space: BoardSpace | undefined): BeatContext => {
  if (!space) return {};
  return {
    space: space.id,
    kingdom: space.kingdom,
    terrain: space.terrain,
    ...(space.building ? { building_type: space.building } : {}),
  };
};

/** Marks a place visited; true when it had not been. */
const visit = (play: PlayState, key: string): boolean => {
  const visited = play.visited ?? [];
  if (visited.includes(key)) return false;
  play.visited = [...visited, key];
  return true;
};

const flagsOf = (play: PlayState): string[] => [...ensureQuests(play).flags];

/**
 * The beats one step made, in the order they happened within it. Nothing when either side has no
 * play, or the step swapped the play object (a Continue rebuilt it). Marks first visits on the
 * play state, so it is called once per step, after the step.
 */
export const beatsBetween = (
  state: ShellState,
  before: BeatSnapshot | null,
  after: BeatSnapshot | null,
): BeatEffect[] => {
  if (!after) return [];
  // A new game's first step creates the play with chapter 1 already entered: that is its
  // chapter.start. A Continue also creates a play, but mid-game (a day on, a visit made), and
  // replays no beat.
  const fresh =
    !before && after.day <= 1 && after.chaptersWon === 0 && (after.play.visited ?? []).length === 0;
  if (fresh) {
    before = {
      ...after,
      entered: [],
      groups: {},
      battle: null,
      tomb: null,
      tower: null,
      seals: [],
    };
  }
  if (!before || before.play !== after.play) return [];
  const play = after.play;
  const board = play.content.board;
  const out: BeatEffect[] = [];
  const chapter = chapterId(play, after.chapter);
  const flags = flagsOf(play);
  const push = (beat: string, context: BeatContext) => {
    const full: BeatContext = {
      ...context,
      ...(chapter && context.chapter === undefined ? { chapter } : {}),
      ...(flags.length > 0 ? { flags } : {}),
    };
    out.push({
      kind: "beat",
      v: 1,
      seq: state.eventSeq,
      index: out.length,
      beat,
      context: full,
    });
  };
  const spaceCtx = (spaceId: string | null | undefined) =>
    placeContext(spaceId ? board.spaceById.get(spaceId) : undefined);

  // Chapters close before the next opens.
  if (after.chaptersWon > before.chaptersWon) {
    push("chapter.end", {
      ...(chapterId(play, before.chapter) ? { chapter: chapterId(play, before.chapter) } : {}),
    });
  }
  for (const index of after.entered.filter((entry) => !before.entered.includes(entry))) {
    const id = chapterId(play, index);
    push("chapter.start", id ? { chapter: id } : {});
  }
  if (after.day > before.day && before.day > 0) push("day.dawn", {});

  // Heroes who start together arrive as day 1's first turn opens: nobody walked there (DEC-972).
  const { start } = play.content;
  if (after.turn && !before.turn && after.day === 1 && start.mode === "all-same") {
    if (visit(play, `space:${start.space}`)) {
      push("space.arrive", { ...spaceCtx(start.space), first_visit: true, game_start: true });
    }
  }

  for (const [groupId, now] of Object.entries(after.groups)) {
    const was = Object.hasOwn(before.groups, groupId) ? before.groups[groupId] : undefined;
    if (!was) continue;
    if (was.inside && (!now.inside || now.spaceId !== was.spaceId)) {
      push("building.leave", spaceCtx(was.spaceId));
    }
    if (now.spaceId !== was.spaceId) {
      const first = visit(play, `space:${now.spaceId}`);
      push("space.arrive", { ...spaceCtx(now.spaceId), first_visit: first });
    }
    if (now.inside && (!was.inside || now.spaceId !== was.spaceId)) {
      const first = visit(play, `building:${now.spaceId}`);
      push("building.enter", { ...spaceCtx(now.spaceId), first_visit: first });
    }
  }

  const tombCtxOf = (questId: string): BeatContext => {
    const spaceId = Object.entries(ensureQuests(play).bySpace).find(
      ([, quest]) => quest === questId,
    )?.[0];
    return {
      ...spaceCtx(spaceId),
      quest: questId,
      quest_type: "tomb",
    };
  };

  if (after.tomb && (!before.tomb || before.tomb.questId !== after.tomb.questId)) {
    const first = visit(play, `dungeon:${after.tomb.questId}`);
    push("dungeon.enter", {
      ...tombCtxOf(after.tomb.questId),
      first_visit: first,
    });
  } else if (after.tomb && before.tomb) {
    const tombCtx = tombCtxOf(after.tomb.questId);
    const moved = after.tomb.at !== before.tomb.at;
    const stepChanged = after.tomb.step !== before.tomb.step;
    if (moved) {
      if (after.tomb.at === "exit") {
        const first = visit(play, `dungeon-exit:${after.tomb.questId}`);
        push("dungeon.exit", { ...tombCtx, first_visit: first });
      } else if (after.tomb.step !== "trap") {
        push("dungeon.corridor", tombCtx);
      }
    }
    if (stepChanged || (moved && after.tomb.step === "trap")) {
      if (after.tomb.step === "threshold") {
        const first = visit(play, `dungeon-threshold:${after.tomb.questId}`);
        push("dungeon.threshold", { ...tombCtx, first_visit: first });
      } else if (after.tomb.step === "trap") {
        push("dungeon.trap", {
          ...tombCtx,
          ...(after.tomb.trap ? { phase: after.tomb.trap } : {}),
          ...(after.tomb.stance ? { mood: after.tomb.stance } : {}),
        });
      } else if (after.tomb.step === "signet") {
        const first = visit(play, `dungeon-signet:${after.tomb.questId}`);
        push("dungeon.signet", { ...tombCtx, first_visit: first });
      } else if (
        !moved &&
        after.tomb.step === "room" &&
        (before.tomb.step === "trap" || before.tomb.step === "threshold")
      ) {
        // They stand in the same room again: its doors show, and not the trap they came through.
        push("dungeon.corridor", tombCtx);
      }
    }
    if (after.tomb.heard !== null && after.tomb.heard !== before.tomb.heard) {
      const listenBeat =
        after.tomb.hint === "nothing"
          ? "dungeon.listen.quiet"
          : after.tomb.hint === "trap"
            ? "dungeon.listen.trap"
            : "dungeon.listen.danger";
      push(listenBeat, tombCtx);
    }
  }

  const pushTowerView = (snap: TowerSnap) => {
    switch (snap.view) {
      case "door": {
        const first = visit(play, `tower-level:${snap.level}`);
        push("tower.door", { phase: snap.level, first_visit: first });
        break;
      }
      case "trap":
        push("tower.trap", { phase: snap.level });
        break;
      case "shrine": {
        const first = visit(play, `tower-shrine:${snap.roomKey}`);
        push("tower.shrine", { phase: snap.level, first_visit: first });
        break;
      }
      case "stairs":
        push("tower.stairs", { phase: snap.level });
        break;
      case "warden": {
        const first = visit(play, "tower-warden:arrive");
        push("tower.warden.arrive", { boss: TOWER_BOSS, phase: snap.level, first_visit: first });
        break;
      }
      case "battle":
        break;
    }
  };

  if (after.tower && !before.tower) {
    push("finale.approach", {});
    // The level's own beat names the room. Which of the two plays is the host's to say
    // (`stageKeeps`, server/core/stageRoom.ts).
    pushTowerView(after.tower);
  } else if (
    after.tower &&
    before.tower &&
    (after.tower.view !== before.tower.view ||
      after.tower.roomKey !== before.tower.roomKey ||
      after.tower.level !== before.tower.level)
  ) {
    pushTowerView(after.tower);
  }

  const battleCtx = (battle: BattleSnap): BeatContext => ({
    ...spaceCtx(battle.spaceId),
    ...(battle.quest ? { quest: battle.quest } : {}),
    ...(battle.questType ? { quest_type: battle.questType } : {}),
    ...(battle.boss ? { boss: battle.boss } : {}),
  });
  if (after.battle && (!before.battle || before.battle.serial !== after.battle.serial)) {
    if (after.battle.boss) {
      const first = visit(play, `boss:${after.battle.boss}`);
      push("boss.reveal", {
        ...battleCtx(after.battle),
        phase: String(after.battle.phase),
        first_visit: first,
      });
    }
    push("battle.start", battleCtx(after.battle));
  } else if (after.battle && before.battle && after.battle.boss) {
    if (after.battle.phase > before.battle.phase) {
      push("boss.phase_change", {
        boss: after.battle.boss,
        phase: String(after.battle.phase),
      });
    }
  }
  const ended = before.battle;
  if (ended) {
    if (after.battles.won > before.battles.won) {
      push("battle.victory", battleCtx(ended));
      if (ended.boss) push("boss.defeat", battleCtx(ended));
    } else if (
      after.battles.fallen > before.battles.fallen ||
      after.battles.retreated > before.battles.retreated
    ) {
      push("battle.defeat", battleCtx(ended));
    }
  }

  for (const _seal of after.seals.slice(before.seals.length)) push("seal.break", {});
  if (after.choice && !before.choice) push("finale.choice", {});
  if (after.ending && !before.ending) push("finale.ending", {});
  return out;
};
