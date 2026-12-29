import { FORTRESS_GATE } from "@dark-tower/pack-core";
import type { FortressScene } from "../../../protocols/v2/views.ts";
import { questItemName } from "../../views/questItems.ts";
import type { PlayState } from "../chapter/playState.ts";
import { allHpKnown, dungeonPrompt, heroesOf, readPrompt } from "../quest/dungeonKit.ts";
import { fortressLayout, fortressPaths } from "./graph.ts";
import { FORTRESS_LOOP_ID, type FortressLocal, fallenOf, fortressPressesOf } from "./loop.ts";
import {
  type FortressConfig,
  type FortressPosition,
  fortressConfigOf,
  fortressRecordOf,
  positionName,
} from "./record.ts";

/* The Fortress as the board and the iPads see it (MEC-029), read from the loop frame and record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

/** What a standing position gives the rest (MEC-029's table). */
const benefitOf = (config: FortressConfig, position: FortressPosition): string | null => {
  const placeName = (id: string): string =>
    id === FORTRESS_GATE ? "the Gate" : positionName(config, id).replace(/^The /, "the ");
  switch (position.role) {
    case "watchtower":
      return "Every other foe here strikes first.";
    case "barracks":
      return "Every other foe here has 1 more head or wound.";
    case "armory":
      return "Every spell cuts 1 less here.";
    case "infirmary":
      return "The commander heals between visits.";
    case "gatehouse":
      return `Holds the path from ${placeName(position.shuts!.from)} to ${placeName(position.shuts!.to)} shut.`;
    default:
      return null;
  }
};

export const fortressSceneOf = (
  play: PlayState,
  stack: Stack,
  nameOf: NameOf,
): FortressScene | null => {
  const frame = stack.find((row) => row.loopId === FORTRESS_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as FortressLocal;
  const record = fortressRecordOf(play, local.questId);
  if (!record) throw new Error(`The fortress loop runs and ${local.questId} has no fortress.`);
  const config = fortressConfigOf(play, local.questId);
  const heroIds = heroesOf(play, local.groupId);
  const offered = new Set(
    fortressPressesOf(play, local, record, heroIds).map((row) =>
      dungeonPrompt(FORTRESS_LOOP_ID, local.groupId, local.serial, row.verb, row.arg),
    ),
  );
  const press = (verb: string, arg?: string): string | null => {
    const id = dungeonPrompt(FORTRESS_LOOP_ID, local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const { step } = local;
  const layout = fortressLayout(config);
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    view: step.kind,
    columns: layout.columns,
    rows: layout.rows,
    gate: layout.spots[FORTRESS_GATE]!,
    positions: config.positions.map((position, at) => {
      const fell = record.fallen[position.id];
      return {
        id: position.id,
        name: positionName(config, position.id),
        ...layout.spots[position.id]!,
        keep: position.role === "keep",
        state: fell ?? "standing",
        benefit: fell ? null : benefitOf(config, position),
        assault: press("assault", String(at)),
        key: press("key", String(at)),
        breach: press("breach", String(at)),
      };
    }),
    paths: fortressPaths(config, fallenOf(record)),
    fallen: step.kind === "banner" ? step.position : null,
    rush: press("rush"),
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
      step.kind === "banner" && !step.waitDone
        ? { holdMs: step.wait.maxMs, lineId: step.wait.lineId }
        : null,
  };
};

/** The words on a fortress press, for the shared action list. */
export const fortressLabel = (promptId: string, nameOf: NameOf): string => {
  const { verb, arg } = readPrompt(promptId);
  switch (verb) {
    case "assault":
      return "Assault";
    case "rush":
      return "Rush the Keep";
    case "key":
      return "Use a key";
    case "breach":
      return "Breach";
    case "leave":
      return "Leave";
    case "pick":
      return arg ? nameOf(arg) : "Choose";
    default:
      return "Choose";
  }
};
