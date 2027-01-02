import { AUTO_ADVANCE_MS, TOMB_DIRECTIONS, type TombScene } from "../../../protocols/v2/views.ts";
import { trapLoss } from "../../rules/trap/index.ts";
import type { PlayState } from "../chapter/playState.ts";
import { heroSheet, peekClock } from "../day/clock.ts";
import type { Cell, Door } from "./layout.ts";
import {
  doorsAt,
  heroesOf,
  listenKeepsBold,
  TOMB_LOOP_ID,
  type TombLocal,
  type TombStep,
  tombOffersOf,
  tombPrompt,
} from "./loop.ts";
import { type TombRecord, tombConfigOf, tombRecordOf } from "./record.ts";
import { skullRewardOf } from "./skull.ts";

/* The Tomb as the board and the iPads see it (C4/12), read from its loop frame and its record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

const side = (from: Cell, to: Cell) => {
  if (to.x > from.x) return "east" as const;
  if (to.x < from.x) return "west" as const;
  return to.y > from.y ? ("south" as const) : ("north" as const);
};

const viewKind = (local: TombLocal): TombScene["view"] => {
  const { step } = local;
  if (step.kind !== "room") return step.kind;
  return local.at === "exit" ? "exit" : "corridors";
};

const mapRooms = (record: TombRecord, at: Door): TombScene["rooms"] =>
  record.found.map((id, index) => {
    const room = record.layout.rooms[id];
    if (!room) throw new Error(`The tomb has no room ${id}.`);
    return {
      number: index + 1,
      x: room.x,
      y: room.y,
      current: at === id,
      doors: Object.values(room.doors).map((door) => {
        const next = door === "exit" ? record.layout.exit : record.layout.rooms[door];
        if (!next) throw new Error(`Room ${id} opens on no room ${String(door)}.`);
        return side(room, next);
      }),
    };
  });

const trapOf = (
  play: PlayState,
  step: Extract<TombStep, { kind: "trap" }>,
  heroIds: readonly string[],
  promptFor: (heroId: string) => string,
  nameOf: NameOf,
): NonNullable<TombScene["trap"]> => ({
  kind: step.trap,
  stance: step.stance,
  loss: step.applied?.loss ?? trapLoss(step.trap, step.stance),
  heroes: heroIds.map((heroId) => {
    const clock = peekClock(play);
    const hp = clock ? heroSheet(clock, heroId).hp : undefined;
    return { heroId, name: nameOf(heroId), hp: hp ? { hp: hp.hp, max: hp.max } : null };
  }),
  victims: step.applied
    ? []
    : heroIds.map((heroId) => ({ heroId, name: nameOf(heroId), promptId: promptFor(heroId) })),
  wait:
    step.wait && !step.waitDone
      ? { holdMs: step.wait.maxMs ?? AUTO_ADVANCE_MS, lineId: step.wait.lineId }
      : null,
});

const skullOf = (
  play: PlayState,
  local: TombLocal,
  aside: number,
): NonNullable<TombScene["skull"]> => {
  const spaceId = skullRewardOf(play, local.questId);
  const space = spaceId ? play.content.board.spaceById.get(spaceId) : undefined;
  if (!space) throw new Error(`The Tomb ${local.questId} asks about a skull on no building.`);
  return {
    building: space.name,
    aside,
    yes: tombPrompt(local.groupId, local.serial, "skull", "yes"),
    no: tombPrompt(local.groupId, local.serial, "skull", "no"),
  };
};

export const tombSceneOf = (play: PlayState, stack: Stack, nameOf: NameOf): TombScene | null => {
  const frame = stack.find((row) => row.loopId === TOMB_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as TombLocal;
  const record = tombRecordOf(play, local.questId);
  if (!record) throw new Error(`The Tomb loop runs and ${local.questId} has no tomb.`);
  const heroIds = heroesOf(play, local.groupId);
  const keepsBold = listenKeepsBold(play, heroIds);
  const offered = new Set(
    tombOffersOf(local, record, heroIds, keepsBold).map((row) => row.promptId),
  );
  const skin = tombConfigOf(play, local.questId)?.skin;
  const press = (verb: Parameters<typeof tombPrompt>[2], arg?: string): string | null => {
    const id = tombPrompt(local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const doors = doorsAt(record, local.at);
  const { step } = local;
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    ...(skin ? { skin: { ...skin } } : {}),
    ...(keepsBold ? { boldKept: true as const } : {}),
    view: viewKind(local),
    roomsFound: record.found.length,
    // DEC-1048: what this empty room tells, while the party stands in it and chooses.
    discovery:
      step.kind === "room" && local.at !== "exit"
        ? (record.discoveries?.[String(local.at)]?.caption ?? null)
        : null,
    // DEC-487: what the present heroes bring against the Undead.
    advantage: heroIds.reduce((sum, id) => {
      const clock = peekClock(play);
      const advantages = clock ? (heroSheet(clock, id).advantages ?? []) : [];
      return sum + advantages.reduce((all, a) => all + a.value, 0);
    }, 0),
    rooms: mapRooms(record, local.at),
    exit: { x: record.layout.exit.x, y: record.layout.exit.y, current: local.at === "exit" },
    corridors: TOMB_DIRECTIONS.map((direction) => {
      const door = doors[direction];
      const open =
        door !== undefined &&
        (step.kind === "room" || (step.kind === "threshold" && step.direction === direction));
      const listened = door !== undefined && local.listened.includes(door);
      const clue = local.clues?.[direction];
      return {
        direction,
        open,
        listened,
        // Listening again is free (DEC-587); only Bold is struck out.
        listen: press("listen", direction),
        heard: clue ? (`snd.listen-${clue}` as const) : null,
        bold: press("bold", direction),
        guard: press("guard", direction),
      };
    }),
    leave: press("leave"),
    heard: local.heard
      ? {
          direction: local.heard.direction,
          sound: `snd.listen-${local.heard.hint}`,
          serial: local.heard.serial,
        }
      : null,
    trap:
      step.kind === "trap"
        ? trapOf(play, step, heroIds, (id) => press("victim", id) ?? "", nameOf)
        : null,
    signet:
      step.kind === "signet"
        ? {
            item: step.item,
            picks: heroIds.map((heroId) => ({
              heroId,
              name: nameOf(heroId),
              promptId: tombPrompt(local.groupId, local.serial, "signet", heroId),
            })),
          }
        : null,
    ...(step.kind === "skull" ? { skull: skullOf(play, local, step.aside) } : {}),
  };
};

/** The words on a Tomb press (Copy table, C4/12). */
export const tombLabel = (promptId: string, nameOf: NameOf): string => {
  const [, , , verb, arg] = promptId.split("--");
  switch (verb) {
    case "listen":
      return "Listen";
    case "bold":
      return "Bold";
    case "guard":
      return "On guard";
    case "back":
      return "Back to the last fork";
    case "leave":
      return "Leave";
    case "skull":
      return arg === "yes" ? "Yes" : "No";
    default:
      return arg ? nameOf(arg) : "Choose";
  }
};
