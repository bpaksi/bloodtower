import { AUTO_ADVANCE_MS } from "../../../protocols/v2/views.ts";
import { seatOrder } from "../../rules/purse/index.ts";
import { towerCueParams } from "../battle/play.ts";
import { groupById, type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet } from "../day/clock.ts";
import { requestTowerCommand, shellState } from "../session/shellRef.ts";
import { ensureQuests } from "./store.ts";

/*
 * What the dungeon loops of MEC-030 and MEC-031 share: who is in the visit, the Advantage check,
 * the host's waits, the refused-press words and the Tower cues.
 */

export const heroesOf = (play: PlayState, groupId: string): string[] => {
  const group = groupById(play, groupId);
  if (!group) throw new Error(`Unknown group ${groupId}.`);
  return seatOrder(play, group.heroIds);
};

/** Whether every hero's hit points are known: without that no trap or battle can be run. */
export const allHpKnown = (play: PlayState, heroIds: readonly string[]): boolean =>
  heroIds.every((id) => heroSheet(ensureClock(play), id).hp !== undefined);

/**
 * DEC-771's rule, Wild counting. The game has no per-trait Advantages yet, so a hero holds one with
 * any Advantage or a Wild story item (as at the Encampment).
 */
export const holdsAdvantage = (play: PlayState, heroIds: readonly string[]): boolean => {
  const store = ensureQuests(play);
  const clock = ensureClock(play);
  return heroIds.some(
    (id) =>
      (heroSheet(clock, id).advantages?.length ?? 0) > 0 ||
      (store.items[id] ?? []).some((item) => store.itemBonuses?.[item]?.use === "spend"),
  );
};

/** The first present hero in seat order who carries the story item, or null. */
export const carrierOf = (
  play: PlayState,
  heroIds: readonly string[],
  item: string,
): string | null => heroIds.find((id) => ensureQuests(play).items[id]?.includes(item)) ?? null;

export const setStoryFlag = (flag: string): void => {
  const store = ensureQuests(playState());
  if (!store.flags.includes(flag)) store.flags.push(flag);
  store.log.push(`flag:${flag}`);
};

export const giveItem = (heroId: string, item: string): void => {
  const store = ensureQuests(playState());
  store.items[heroId] = [...(store.items[heroId] ?? []), item];
  store.log.push(`item:${item}:${heroId}`);
};

/** A prompt id is `<loop>--<group>--<serial>--<verb>[--<arg>]`. */
export const dungeonPrompt = (
  loopId: string,
  groupId: string,
  serial: number,
  verb: string,
  arg?: string,
): string => `${loopId}--${groupId}--${serial}--${verb}${arg === undefined ? "" : `--${arg}`}`;

export const readPrompt = (promptId: string): { verb: string; arg: string | undefined } => {
  const [, , , verb = "", arg] = promptId.split("--");
  return { verb, arg };
};

export type DungeonWait = { id: string; maxMs: number; lineId: string | null };

export const dungeonWait = (loopId: string, groupId: string, serial: number): DungeonWait => ({
  id: `${loopId}-${groupId}-${serial}`,
  maxMs: AUTO_ADVANCE_MS,
  // No narration is packed for these sites: only a test seed gives a line (as for a battle).
  lineId: ensureClock(playState()).battleLine ?? null,
});

type Stack = readonly { loopId: string; local: unknown }[];
type Waiting = { step: { wait?: DungeonWait; waitDone?: boolean } };

const waitingFrame = (stack: Stack, loopIds: readonly string[]) =>
  stack.find((row) => {
    if (!loopIds.includes(row.loopId)) return false;
    const { step } = row.local as Waiting;
    return step.wait !== undefined && step.waitDone === false;
  }) as { loopId: string; local: Waiting } | undefined;

export const WAITING_DUNGEONS = ["ruins", "shrine", "cave", "fortress"] as const;

export const openDungeonWait = (stack: Stack): DungeonWait | null =>
  waitingFrame(stack, WAITING_DUNGEONS)?.local.step.wait ?? null;

/** Ends the open beat when `waitId` names it. False means nothing was open for it. */
export const endDungeonWait = (stack: Stack, waitId: string): boolean => {
  const frame = waitingFrame(stack, WAITING_DUNGEONS);
  if (frame?.local.step.wait?.id !== waitId) return false;
  frame.local = { ...frame.local, step: { ...frame.local.step, waitDone: true } };
  return true;
};

export const takeDungeonRefusal = (
  stack: { loopId: string; local: unknown }[],
  loopId: string,
): string | null => {
  const frame = stack.find((row) => row.loopId === loopId);
  const local = frame?.local as { refusal: string | null } | undefined;
  if (!frame || !local?.refusal) return null;
  frame.local = { ...local, refusal: null };
  return local.refusal;
};

/** A tower is linked and the table has not gone on without it (DEC-305). */
export const towerPlays = (): boolean => {
  const shell = shellState();
  return shell.towerLinked && !shell.towerWithout;
};

/** One `command{capabilityId, params}`, only when the Tower is in play. */
export const dungeonCue = (capabilityId: string, params: Record<string, unknown>): void => {
  if (!towerPlays()) return;
  requestTowerCommand(capabilityId, towerCueParams(capabilityId, params, shellState().keptVolume));
};
