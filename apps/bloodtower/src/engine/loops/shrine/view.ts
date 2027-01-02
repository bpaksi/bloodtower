import type { ShrineScene } from "../../../protocols/v2/views.ts";
import type { PlayState } from "../chapter/playState.ts";
import { dungeonPrompt, heroesOf, holdsAdvantage, readPrompt } from "../quest/dungeonKit.ts";
import { playItemName } from "../quest/store.ts";
import {
  altarBlock,
  altarState,
  SHRINE_LOOP_ID,
  type ShrineLocal,
  shrinePressesOf,
} from "./loop.ts";
import { type Altar, shrineConfigOf, shrineRecordOf } from "./record.ts";

/* The Shrine as the board and the iPads see it (MEC-031), read from the loop frame and record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

const asksOf = (play: PlayState, { offering }: Altar): string => {
  switch (offering.kind) {
    case "gold":
      return `${offering.amount} gold`;
    case "hp":
      return `${offering.amount} hit points from each hero`;
    case "corruption":
      return "One corruption";
    case "item":
      return `Give up: ${playItemName(play, offering.item)}`;
    default:
      return "A binding oath";
  }
};

const givesOf = (play: PlayState, { blessing }: Altar): string => {
  switch (blessing.kind) {
    case "gold":
      return `${blessing.amount} gold`;
    case "heal-full":
      return "Every hero healed to full";
    default:
      return playItemName(play, blessing.item);
  }
};

export const shrineSceneOf = (
  play: PlayState,
  stack: Stack,
  nameOf: NameOf,
): ShrineScene | null => {
  const frame = stack.find((row) => row.loopId === SHRINE_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as ShrineLocal;
  const record = shrineRecordOf(play, local.questId);
  if (!record) throw new Error(`The shrine loop runs and ${local.questId} has no shrine.`);
  const config = shrineConfigOf(play, local.questId);
  const heroIds = heroesOf(play, local.groupId);
  const offered = new Set(
    shrinePressesOf(play, local, record, heroIds).map((row) =>
      dungeonPrompt(SHRINE_LOOP_ID, local.groupId, local.serial, row.verb, row.arg),
    ),
  );
  const press = (verb: string, arg?: string): string | null => {
    const id = dungeonPrompt(SHRINE_LOOP_ID, local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const { step } = local;
  const sees = holdsAdvantage(play, heroIds);
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    view: step.kind === "beat" ? "flame" : step.kind,
    lit: record.lit.length,
    flames: config.flames,
    altars: config.altars.map((altar, at) => {
      const state = altarState(record, altar.id);
      return {
        id: altar.id,
        name: altar.name,
        state,
        asks: asksOf(play, altar),
        gives: givesOf(play, altar),
        blocked: state === "unlit" ? altarBlock(play, heroIds, altar) : null,
        hidden: sees && state === "unlit" ? (altar.hidden ?? null) : null,
        promptId: press("altar", String(at)),
      };
    }),
    altarId: "altarId" in step ? step.altarId : null,
    offer: press("offer"),
    back: press("back"),
    leave: press("leave"),
    picks:
      step.kind === "corrupt" || step.kind === "holder" || step.kind === "pick"
        ? heroIds.flatMap((heroId) => {
            const promptId = press(step.kind, heroId);
            return promptId ? [{ heroId, name: nameOf(heroId), promptId }] : [];
          })
        : [],
    item: step.kind === "pick" ? playItemName(play, step.item) : null,
    wait:
      step.kind === "beat" && !step.waitDone
        ? { holdMs: step.wait.maxMs, lineId: step.wait.lineId }
        : null,
  };
};

/** The words on a shrine press, for the shared action list. */
export const shrineLabel = (promptId: string, nameOf: NameOf): string => {
  const { verb, arg } = readPrompt(promptId);
  switch (verb) {
    case "offer":
      return "Offer";
    case "back":
      return "Back";
    case "leave":
      return "Leave";
    case "corrupt":
    case "holder":
    case "pick":
      return arg ? nameOf(arg) : "Choose";
    case "altar":
      return "Choose this altar";
    default:
      return "Choose";
  }
};
