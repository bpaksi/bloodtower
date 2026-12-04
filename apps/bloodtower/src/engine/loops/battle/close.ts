import {
  type FoeStep,
  type GoldMap,
  type RewardCard,
  rewardCardFor,
  splitGain,
  splitLoss,
  stepFoe,
} from "../../rules/battle/reward.ts";
import type { BattleState, LogEntry, ResultKind } from "./loop.ts";

/*
 * MEC-038 .17 to .26 as plain data (C4 / 03-retreat-fall-reward): what a closed battle gives, takes
 * and moves. The loop has already run the last attack, the falls and the step-up roll; this reads its
 * result once and says what the game must write. It writes nothing itself, so the caller applies it
 * once (DEC-119, DEC-120) and a Continue never applies it again.
 */

/** Where the battle is: in a group's turn, at the day's close, or in a Tomb or Tower room. */
export type CloseWhen = "group-turn" | "day-close" | "tomb" | "tower";

/**
 * Where a battle was entered, kept with it so its close reads the real turn (#675). A battle from
 * the event after a group's turn has none: its moves are spent and the game keeps no space the
 * group came from, so its retreat is the free kind (DEC-670).
 */
export type BattleContext = Pick<CloseContext, "when" | "movesLeft" | "cameFrom">;

export const DAY_CLOSE_CONTEXT: BattleContext = {
  when: "day-close",
  movesLeft: 0,
  cameFrom: null,
};

export type CloseContext = {
  when: CloseWhen;
  /** The group's moves left in its turn (MEC-035). */
  movesLeft: number;
  /** The space the battle is on. */
  spaceId: string;
  /** The space the group came from into it; null when the game does not know one. */
  cameFrom: string | null;
  /** The battle is at a building: a retreat stays there (DEC-313). */
  atBuilding: boolean;
  /** The present heroes, in seat order (DEC-646's ties). */
  heroes: string[];
  /** Their gold before the close. A hero missing from it holds 0. */
  gold: GoldMap;
  /** TEST ONLY: a win draws this card instead of its level's (none in 1.0, DEC-120). */
  testCard?: RewardCard | null;
};

/** A retreat that costs a move: in a group's turn (DEC-313), and in the Tower (DEC-687). */
const costsMove = (when: CloseWhen): boolean => when === "group-turn" || when === "tower";

/**
 * DEC-313, DEC-670, DEC-497, DEC-687: Retreat needs a move left in a group's turn and in the Tower.
 * At the day's close and in a Tomb it is always offered (and costs no move).
 */
export const retreatOffered = (ctx: Pick<CloseContext, "when" | "movesLeft">): boolean =>
  !costsMove(ctx.when) || ctx.movesLeft > 0;

export type BattleClose = {
  kind: ResultKind;
  /** The present heroes' gold after the close. */
  gold: GoldMap;
  /** Reward gold given (DEC-547). */
  gained: number;
  /** The fall's loss as set (2 × the foe's level), and the part the heroes could pay (DEC-177). */
  owed: number;
  lost: number;
  /** The reward card drawn, or null (a level-3 win is gold only, DEC-120). */
  card: RewardCard | null;
  /** The heroes who fell in the battle, seat order; each is back at 1 HP with a corruption (DEC-119). */
  fallen: string[];
  /** The retreat's last attack (DEC-313), or null. */
  lastHit: { heroId: string; amount: number } | null;
  movesLeft: number;
  /** The space the group is on after the close. */
  spaceId: string;
  /** A foe left standing (retreat or fall), with its step-up (DEC-555) and its count (DEC-314). */
  foe: (FoeStep & { id: string; wounds: number }) | null;
  /** A standing foe outside a Tomb or Tower stays on the board; a room holds its own (DEC-497). */
  boardFoe: boolean;
  /** A Tomb room: only a win clears it, and its living foe keeps its count (F1, DEC-651). */
  room: { cleared: boolean; count: number } | null;
  /** What the close did, in order, for the state log. */
  log: LogEntry[];
};

export const closeBattle = (state: BattleState, ctx: CloseContext): BattleClose => {
  const result = state.result;
  if (!result || state.node !== "closed") throw new Error("The battle is not over yet.");
  const log: LogEntry[] = [];
  const kind = result.kind;
  let gold: GoldMap = { ...ctx.gold };
  let gained = 0;
  let lost = 0;
  let card: RewardCard | null = null;
  if (kind === "won" && result.reward) {
    gained = result.reward.gold;
    gold = splitGain(gold, ctx.heroes, gained);
    card = ctx.testCard ?? rewardCardFor(result.reward.cardLevel);
    log.push({ kind: "battle.reward", data: { gold: gained, card: card?.id ?? null } });
  }
  const owed = kind === "fallen" ? result.goldLoss : 0;
  if (kind === "fallen") {
    const split = splitLoss(gold, ctx.heroes, owed);
    gold = split.gold;
    lost = split.paid;
    log.push({ kind: "battle.fall-penalty", data: { owed, paid: split.paid, short: split.short } });
  }
  const last = state.log.find((row) => row.kind === "battle.last-attack");
  const lastHit = last
    ? { heroId: String(last.data.heroId), amount: Number(last.data.amount) }
    : null;
  // DEC-313, DEC-687: a retreat in a group's turn or the Tower spends a move; others are free.
  const retreated = state.choice === "retreat" && (kind === "retreated" || kind === "fallen");
  const spends = retreated && costsMove(ctx.when) && ctx.movesLeft > 0;
  const movesLeft = spends ? ctx.movesLeft - 1 : ctx.movesLeft;
  if (spends) log.push({ kind: "move.spent", data: { movesLeft } });
  // DEC-313: back to the space it came from; a building, a Tomb or the Tower keeps the group put
  // (it never left the space it entered from, DEC-687).
  const inRoom = ctx.when === "tomb" || ctx.when === "tower";
  const fallsBack = kind === "retreated" && !inRoom && !ctx.atBuilding && ctx.cameFrom !== null;
  const spaceId = fallsBack ? (ctx.cameFrom as string) : ctx.spaceId;
  const standing = kind === "retreated" || kind === "fallen";
  const foe = standing
    ? {
        id: state.foe.id,
        wounds: state.foe.wounds,
        ...stepFoe(result.foeLevel, result.stepUp),
      }
    : null;
  if (foe?.stepped) log.push({ kind: "foe.step-up", data: { from: foe.from, to: foe.to } });
  const room = ctx.when === "tomb" ? { cleared: kind === "won", count: state.foe.wounds } : null;
  log.push({ kind: "battle.end", data: { kind } });
  return {
    kind,
    gold,
    gained,
    owed,
    lost,
    card,
    fallen: state.heroes.filter((h) => h.out).map((h) => h.id),
    lastHit,
    movesLeft,
    spaceId,
    foe,
    boardFoe: foe !== null && !inRoom,
    room,
    log,
  };
};
