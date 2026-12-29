import type { CaveScene } from "../../../protocols/v2/views.ts";
import { questItemName } from "../../views/questItems.ts";
import type { PlayState } from "../chapter/playState.ts";
import {
  allHpKnown,
  dungeonPrompt,
  heroesOf,
  holdsAdvantage,
  readPrompt,
} from "../quest/dungeonKit.ts";
import {
  CAVE_LOOP_ID,
  CAVE_SCENT_FULL,
  type CaveLocal,
  cavePressesOf,
  nextCreatureStep,
} from "./loop.ts";
import { distancesFrom, stepToward } from "./map.ts";
import { caveRecordOf } from "./record.ts";

/* The Cave as the board and the iPads see it (MEC-027), read from the loop frame and record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

export const caveSceneOf = (play: PlayState, stack: Stack, nameOf: NameOf): CaveScene | null => {
  const frame = stack.find((row) => row.loopId === CAVE_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as CaveLocal;
  const record = caveRecordOf(play, local.questId);
  if (!record) throw new Error(`The cave loop runs and ${local.questId} has no cave.`);
  const { map } = record;
  const heroIds = heroesOf(play, local.groupId);
  const offered = new Set(
    cavePressesOf(play, local, record, heroIds).map((row) =>
      dungeonPrompt(CAVE_LOOP_ID, local.groupId, local.serial, row.verb, row.arg),
    ),
  );
  const press = (verb: string, arg?: string): string | null => {
    const id = dungeonPrompt(CAVE_LOOP_ID, local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const { step } = local;
  const tracked = local.tracked && step.kind === "cave";
  const beast = tracked && holdsAdvantage(play, heroIds);
  // One Scent short of full, waiting brings it to the party whatever its habit.
  const next = !beast
    ? null
    : local.scent >= CAVE_SCENT_FULL - 1
      ? local.at
      : nextCreatureStep(play, local, record);
  const tracks = new Set(record.trail.filter((at) => at !== record.creature));
  const marked = new Set([...tracks, ...(beast ? [record.creature, next!] : [])]);
  const seen = new Set(record.seen);
  const linksOf = (rooms: Iterable<number>): number[] =>
    [...rooms].flatMap((at) => map.chambers[at]!.links);
  const openings = new Set(linksOf(seen));
  const drawn = [...new Set([...seen, ...openings, ...marked, ...linksOf(marked)])].sort(
    (a, b) => a - b,
  );
  const solid = new Set([...seen, ...marked]);
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    view: step.kind,
    scent: local.scent,
    scentFull: CAVE_SCENT_FULL,
    chambers: drawn.map((at) => ({
      number: at + 1,
      x: map.chambers[at]!.x,
      y: (map.chambers[at]!.y / 64) * 100,
      known: seen.has(at) ? "seen" : openings.has(at) ? "opening" : "marked",
      party: at === local.at,
      tracks: tracks.has(at),
      creature: beast && at === record.creature,
      next: at === next,
    })),
    passages: drawn.flatMap((a) =>
      map.chambers[a]!.links.flatMap((b): [number, number][] =>
        b > a && drawn.includes(b) && (solid.has(a) || solid.has(b)) ? [[a + 1, b + 1]] : [],
      ),
    ),
    near: step.kind === "cave" && distancesFrom(map, local.at)[record.creature]! <= 1,
    sign: tracked
      ? {
          toward: stepToward(map, local.at, record.creature) + 1,
          creature: beast ? record.creature + 1 : null,
          next: next === null ? null : next + 1,
        }
      : null,
    strike: step.kind === "found" || step.kind === "battle" ? step.strike : null,
    track: press("track"),
    advance: map.chambers[local.at]!.links.flatMap((at) => {
      const promptId = press("advance", String(at));
      return promptId ? [{ number: at + 1, promptId }] : [];
    }),
    lure: press("lure"),
    leave: press("leave"),
    picks:
      step.kind === "pick"
        ? heroIds.flatMap((heroId) => {
            const promptId = press("pick", heroId);
            return promptId ? [{ heroId, name: nameOf(heroId), promptId }] : [];
          })
        : [],
    item: step.kind === "pick" ? questItemName(step.item) : null,
    hpUnknown: !allHpKnown(play, heroIds),
    wait:
      step.kind === "found" && !step.waitDone
        ? { holdMs: step.wait.maxMs, lineId: step.wait.lineId }
        : null,
  };
};

/** The words on a cave press, for the shared action list. */
export const caveLabel = (promptId: string, nameOf: NameOf): string => {
  const { verb, arg } = readPrompt(promptId);
  switch (verb) {
    case "track":
      return "Track";
    case "advance":
      return `Advance to chamber ${Number(arg) + 1}`;
    case "lure":
      return "Lure";
    case "leave":
      return "Leave";
    case "pick":
      return arg ? nameOf(arg) : "Choose";
    default:
      return "Choose";
  }
};
