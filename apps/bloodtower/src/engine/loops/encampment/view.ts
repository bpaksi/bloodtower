import { CAMP_STEPS, type CampScene, HAGGLE_FACES } from "../../../protocols/v2/views.ts";
import { itemName } from "../../rules/items/index.ts";
import type { PlayState } from "../chapter/playState.ts";
import { playItemName } from "../quest/store.ts";
import {
  blockOf,
  CAMP_LOOP_ID,
  type CampLocal,
  campOffersOf,
  campPrompt,
  heroesOf,
  openChoices,
} from "./loop.ts";
import {
  type CampChoice,
  campConfigOf,
  campDefOf,
  campRecordOf,
  choicesOf,
  TEMPER_FULL,
} from "./record.ts";

/* The camp as the board and the iPads see it (MEC-028), read from its loop frame and its record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

const moodOf = (temper: number): CampScene["mood"] => {
  if (temper >= TEMPER_FULL) return "blades";
  if (temper >= 4) return "standing";
  return temper >= 2 ? "watching" : "talking";
};

/** A goods id's name. An id the game has no name for reads "unavailable", never the raw id. */
const goodsName = (play: PlayState, id: string): string => itemName(id) ?? playItemName(play, id);

const priceOf = (play: PlayState, choice: CampChoice): CampScene["choices"][number]["price"] => {
  if (!choice.price) return { kind: "free" };
  return "gold" in choice.price
    ? { kind: "gold", gold: choice.price.gold }
    : { kind: "item", name: playItemName(play, choice.price.item) };
};

/** What lies on the blanket: each thing a choice sells, gone once a once-only choice took it. */
const goodsOf = (play: PlayState, questId: string, used: readonly string[]): CampScene["goods"] => {
  const prize = campDefOf(play, questId).item;
  const seen = new Set<string>();
  return choicesOf(campConfigOf(play, questId)).flatMap((choice) => {
    const { gives } = choice;
    if (gives.kind === "flag") return [];
    const name =
      gives.kind === "prize"
        ? prize
          ? playItemName(play, prize)
          : null
        : gives.kind === "item"
          ? playItemName(play, gives.item)
          : goodsName(play, gives.goods);
    const key = gives.kind === "prize" ? "prize" : choice.id;
    if (name === null || seen.has(key)) return [];
    seen.add(key);
    return [{ id: key, name, prize: gives.kind === "prize", gone: used.includes(choice.id) }];
  });
};

export const campSceneOf = (play: PlayState, stack: Stack, nameOf: NameOf): CampScene | null => {
  const frame = stack.find((row) => row.loopId === CAMP_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as CampLocal;
  const record = campRecordOf(play, local.questId);
  if (!record) throw new Error(`The camp loop runs and ${local.questId} has no camp.`);
  const heroIds = heroesOf(play, local.groupId);
  const offered = new Set(campOffersOf(play, local, record, heroIds).map((row) => row.promptId));
  const press = (verb: Parameters<typeof campPrompt>[2], arg?: string): string | null => {
    const id = campPrompt(local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const { step } = local;
  const view = step.kind === "beat" ? step.beat : step.kind;
  const haggled =
    step.kind === "die"
      ? choicesOf(campConfigOf(play, local.questId)).find((row) => row.id === step.choiceId)
      : undefined;
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    view,
    temper: record.temper,
    steps: CAMP_STEPS,
    mood: record.hostile ? "blades" : moodOf(record.temper),
    goods: goodsOf(play, local.questId, record.used),
    choices:
      step.kind === "camp"
        ? openChoices(play, local.questId, record).map((choice) => ({
            id: choice.id,
            label: choice.label,
            price: priceOf(play, choice),
            temper: choice.temper,
            haggle: choice.haggle === true,
            blocked: blockOf(play, local, heroIds, choice),
            promptId: press("choice", choice.id),
          }))
        : [],
    calm: press("calm"),
    leave: press("leave"),
    die: haggled
      ? {
          label: haggled.label,
          discounts: Boolean(haggled.price && "gold" in haggled.price),
          faces: HAGGLE_FACES.map((face) => ({ face, promptId: press("face", face) ?? "" })),
        }
      : null,
    pick:
      step.kind === "pick"
        ? {
            award: step.award,
            name:
              step.award === "potion" ? goodsName(play, step.item) : playItemName(play, step.item),
            picks: heroIds.map((heroId) => ({
              heroId,
              name: nameOf(heroId),
              promptId: campPrompt(local.groupId, local.serial, "pick", heroId),
            })),
          }
        : null,
    note:
      step.kind === "camp" && step.note
        ? step.note.kind === "taken"
          ? { kind: "taken", name: goodsName(play, step.note.goods) }
          : { kind: step.note.kind, name: null }
        : null,
    wait:
      step.kind === "beat" && !step.waitDone
        ? { holdMs: step.wait.maxMs, lineId: step.wait.lineId }
        : null,
  };
};

/** The words on a camp press, for the shared action list. */
export const campLabel = (promptId: string, nameOf: NameOf): string => {
  const [, , , verb, arg] = promptId.split("--");
  switch (verb) {
    case "calm":
      return "Calm them";
    case "leave":
      return "Leave";
    case "pick":
      return arg ? nameOf(arg) : "Choose";
    default:
      return arg ?? "Choose";
  }
};
