import type { LoopDefinition } from "../../loop/types.ts";
import { flooredTrapHp, springTrap, type TrapKind } from "../../rules/trap/index.ts";
import { playPorts } from "../battle/ports.ts";
import { type PlayState, playState } from "../chapter/playState.ts";
import { ensureClock, heroSheet, isGameLost, setHeroSheet } from "../day/clock.ts";
import {
  type DungeonWait,
  dungeonCue,
  dungeonPrompt,
  dungeonWait,
  giveItem,
  heroesOf,
  holdsAdvantage,
  readPrompt,
  towerPlays,
} from "../quest/dungeonKit.ts";
import { ensureQuests } from "../quest/store.ts";
import {
  DRUM_ORDER,
  DRUM_SIDES,
  type DrumLevel,
  type DrumSideIndex,
  normalizeDrumPositions,
} from "../session/pieceCheck.ts";
import { recordOffer, requestTowerCommand, shellState } from "../session/shellRef.ts";
import {
  factFromClue,
  nextFact,
  openRuins,
  RUINS_COST_HP,
  RUINS_TRIES,
  type RuinsRecord,
  ruinsConfigOf,
  ruinsDefOf,
  ruinsRecordOf,
} from "./record.ts";

/*
 * The Ruins (MEC-030): a group's visit to a ruin. It searches points of interest for clues and
 * hazards, buys hints, and tries an answer with three tries. A right answer is done, and then, if
 * the story names drum positions, the group may wake the vault: the Tower turns on their press and
 * turns back on their next one, so no glyph boon moves (DEC-598). Nothing turns by itself.
 */

export const RUINS_LOOP_ID = "ruins";
export const RUINS_ACTION = "ruins";
/** SND-062 Dungeon Ruins, on entry. */
export const RUINS_SOUND_INDEX = 62;

export type RuinsDrum = {
  level: DrumLevel;
  drumIndex: 0 | 1 | 2;
  target: DrumSideIndex;
  home: DrumSideIndex;
  state: "pending" | "turned" | "home" | "failed";
};

export type RuinsNote = "clue" | "hint" | "extra";

/** Where a beat goes when the host's wait ends. */
export type RuinsAfter =
  | { kind: "ruins" }
  | { kind: "failed" }
  | { kind: "corrupt"; allFell: boolean }
  | { kind: "solved" };

export type RuinsStep =
  | { kind: "ruins"; note: RuinsNote | null }
  /** A Pit: the group picks who it takes. The point counts as searched once the loss is paid. */
  | { kind: "victim"; pointId: string }
  | { kind: "answer"; dials: (string | null)[]; name: string | null }
  /** The third wrong answer's corruption. `allFell` is kept so a Continue ends the same way. */
  | { kind: "corrupt"; allFell: boolean }
  | { kind: "pick"; item: string }
  | { kind: "wake" }
  | { kind: "woken"; phase: "out" | "back"; drums: RuinsDrum[] }
  | {
      kind: "beat";
      beat: "trap" | "wrong" | "open";
      trap: TrapKind | null;
      /** Who fell to it, for the TV. */
      fell: string[];
      after: RuinsAfter;
      wait: DungeonWait;
      waitDone: boolean;
    };

export type RuinsOutcome = "done" | "left" | "failed";

export type RuinsLocal = {
  groupId: string;
  questId: string;
  movesLeft: number;
  step: RuinsStep;
  serial: number;
  awaitingPress: boolean;
  /** Whether the Tower was in play when the offers were made: a change offers again. */
  towered: boolean;
  outcome: RuinsOutcome | null;
  holder: string | null;
  refusal: string | null;
};

export type RuinsDone = {
  groupId: string;
  questId: string;
  outcome: RuinsOutcome;
  holder: string | null;
};

const REFUSED = "That press does not fit what the ruins are asking.";

const recordOf = (local: RuinsLocal): RuinsRecord => {
  const record = ruinsRecordOf(playState(), local.questId);
  if (!record) throw new Error(`The ruins loop runs and ${local.questId} has no ruins.`);
  return record;
};

export const hpKnown = (play: PlayState, heroIds: readonly string[]): boolean =>
  heroIds.every((id) => heroSheet(ensureClock(play), id).hp !== undefined);

const dialsComplete = (
  step: Extract<RuinsStep, { kind: "answer" }>,
  kind: "dials" | "deduction",
) => (kind === "dials" ? step.dials.every((symbol) => symbol !== null) : step.name !== null);

/** Every press the step takes, as verb and argument. */
export const ruinsPressesOf = (
  play: PlayState,
  local: RuinsLocal,
  record: RuinsRecord,
  heroIds: readonly string[],
): { verb: string; arg?: string }[] => {
  const { step } = local;
  const config = ruinsConfigOf(play, local.questId);
  const puzzle = config.puzzle;
  const heroPresses = (verb: string) => heroIds.map((arg) => ({ verb, arg }));
  switch (step.kind) {
    case "ruins": {
      const known = hpKnown(play, heroIds);
      return [
        // A point may hide a trap, which needs every hero's hit points: none is searched without.
        ...config.points.flatMap((point, at) =>
          known && !record.searched.includes(point.id) ? [{ verb: "search", arg: String(at) }] : [],
        ),
        ...(known ? [{ verb: "try" }] : []),
        ...(known && nextFact(puzzle, record, "hint") ? [{ verb: "hint" }] : []),
        { verb: "leave" },
      ];
    }
    case "victim":
      return heroPresses("victim");
    case "answer":
      return [
        ...(puzzle.kind === "dials"
          ? puzzle.dials.flatMap((dial, at) =>
              dial.symbols.map((_, symbol) => ({ verb: "dial", arg: `${at}_${symbol}` })),
            )
          : puzzle.candidates.map((_, at) => ({ verb: "name", arg: String(at) }))),
        ...(dialsComplete(step, puzzle.kind) ? [{ verb: "submit" }] : []),
        { verb: "back" },
      ];
    case "corrupt":
      return heroPresses("corrupt");
    case "pick":
      return heroPresses("pick");
    case "wake":
      return [{ verb: "wake" }, { verb: "skip" }];
    case "woken": {
      if (step.drums.some((drum) => drum.state === "pending")) {
        return local.towered ? [] : [{ verb: "goon" }];
      }
      const stuck = step.phase === "back" && step.drums.some((drum) => drum.state === "failed");
      return [
        ...(local.towered ? [{ verb: "turnback" }] : []),
        ...(stuck || !local.towered ? [{ verb: "goon" }] : []),
      ];
    }
    default:
      return [];
  }
};

export const ruinsOffers = (local: RuinsLocal): { promptId: string }[] => {
  const play = playState();
  return ruinsPressesOf(play, local, recordOf(local), heroesOf(play, local.groupId)).map(
    ({ verb, arg }) => ({
      promptId: dungeonPrompt(RUINS_LOOP_ID, local.groupId, local.serial, verb, arg),
    }),
  );
};

const toStep = (local: RuinsLocal, step: RuinsStep): RuinsLocal => ({
  ...local,
  step,
  serial: local.serial + 1,
  awaitingPress: false,
  refusal: null,
});

const toRuins = (local: RuinsLocal, note: RuinsNote | null = null): RuinsLocal =>
  toStep(local, { kind: "ruins", note });

const finish = (local: RuinsLocal, outcome: RuinsOutcome): RuinsLocal => ({
  ...local,
  outcome,
  awaitingPress: false,
  refusal: null,
});

const refused = (local: RuinsLocal): RuinsLocal => ({
  ...local,
  awaitingPress: false,
  refusal: REFUSED,
});

const beat = (
  local: RuinsLocal,
  kind: "trap" | "wrong" | "open",
  after: RuinsAfter,
  trap: TrapKind | null = null,
  fell: string[] = [],
): RuinsLocal => {
  const serial = local.serial + 1;
  return toStep(local, {
    kind: "beat",
    beat: kind,
    trap,
    fell,
    after,
    wait: dungeonWait(RUINS_LOOP_ID, local.groupId, serial),
    waitDone: false,
  });
};

/** After the right answer and its item: the vault may be woken, else the visit is done. */
const wakeOrDone = (local: RuinsLocal): RuinsLocal =>
  ruinsConfigOf(playState(), local.questId).drum && towerPlays()
    ? toStep(local, { kind: "wake" })
    : finish(local, "done");

const solved = (local: RuinsLocal): RuinsLocal => {
  const item = ruinsDefOf(playState(), local.questId).item;
  return item ? toStep(local, { kind: "pick", item }) : wakeOrDone(local);
};

const spring = (local: RuinsLocal, pointId: string, victimId: string | null): RuinsLocal => {
  const play = playState();
  const record = recordOf(local);
  const held = record.contents[pointId];
  if (held?.kind !== "hazard") throw new Error(`The point ${pointId} holds no hazard.`);
  const result = springTrap(
    held.trap,
    "bold",
    heroesOf(play, local.groupId).map((id) => {
      const sheet = heroSheet(ensureClock(play), id);
      if (!sheet.hp) throw new Error(`The trap needs ${id}'s hit points, which are unknown.`);
      return { id, hp: sheet.hp.hp, corruptions: sheet.corruptions };
    }),
    victimId,
    playPorts(play, `${shellState().seed}:ruins:${local.questId}:${pointId}`),
  );
  for (const hero of result.heroes) {
    const sheet = heroSheet(ensureClock(play), hero.id);
    if (sheet.hp) setHeroSheet(play, hero.id, { ...sheet, hp: { hp: hero.hp, max: sheet.hp.max } });
  }
  record.searched.push(pointId);
  return beat(
    local,
    "trap",
    { kind: result.allFell ? "failed" : "ruins" },
    held.trap,
    result.heroes.filter((hero) => hero.fell).map((hero) => hero.id),
  );
};

/** Present heroes pay for a wrong answer; one at or below the cost falls (DEC-906). */
const wrongAnswer = (local: RuinsLocal): RuinsLocal => {
  const play = playState();
  const record = recordOf(local);
  const heroIds = heroesOf(play, local.groupId);
  // Every hero is checked before the first write.
  if (!hpKnown(play, heroIds)) throw new Error("A wrong answer needs every hero's hit points.");
  const tries = record.tries - 1;
  const ports = playPorts(
    play,
    `${shellState().seed}:ruins:${local.questId}:wrong:${record.visits}:${tries}`,
  );
  const fell: string[] = [];
  for (const id of heroIds) {
    const sheet = heroSheet(ensureClock(play), id);
    const hp = sheet.hp!;
    const falls = hp.hp <= RUINS_COST_HP;
    if (falls) {
      fell.push(id);
      ports.corrupt?.(id);
    }
    // Read again: a corruption wrote the sheet.
    const after = heroSheet(ensureClock(play), id);
    setHeroSheet(play, id, {
      ...after,
      hp: { hp: falls ? 1 : hp.hp - RUINS_COST_HP, max: hp.max },
    });
  }
  const allFell = fell.length === heroIds.length;
  // The third wrong answer: the tries are back next visit, and one hero takes a corruption.
  record.tries = tries > 0 ? tries : RUINS_TRIES;
  const after: RuinsAfter =
    tries <= 0 ? { kind: "corrupt", allFell } : allFell ? { kind: "failed" } : { kind: "ruins" };
  return beat(local, "wrong", after, null, fell);
};

const submit = (local: RuinsLocal, step: Extract<RuinsStep, { kind: "answer" }>): RuinsLocal => {
  const { puzzle } = ruinsConfigOf(playState(), local.questId);
  const right =
    puzzle.kind === "dials"
      ? puzzle.dials.every((dial, at) => step.dials[at] === dial.answer)
      : step.name === puzzle.answer;
  return right ? beat(local, "open", { kind: "solved" }) : wrongAnswer(local);
};

/** Turns the drums toward `side` of each: one command a drum, on this press only. */
const turn = (local: RuinsLocal, phase: "out" | "back", drums: RuinsDrum[]): RuinsLocal => {
  const moving = drums.map((drum): RuinsDrum => {
    if (phase === "back" && drum.state === "home") return drum;
    requestTowerCommand("mechanics.rotate-drum", {
      drumIndex: drum.drumIndex,
      position: phase === "out" ? drum.target : drum.home,
    });
    return { ...drum, state: "pending" };
  });
  return toStep(local, { kind: "woken", phase, drums: moving });
};

const drumsOf = (local: RuinsLocal): RuinsDrum[] => {
  const wanted = ruinsConfigOf(playState(), local.questId).drum ?? {};
  // DEC-598: the saved positions are where each drum goes back to; the payoff never changes them.
  const home = normalizeDrumPositions(shellState().drums);
  return DRUM_ORDER.flatMap(({ level, index }) => {
    const side = wanted[level];
    return side
      ? [
          {
            level,
            drumIndex: index,
            target: DRUM_SIDES.indexOf(side) as DrumSideIndex,
            home: home[level],
            state: "home" as const,
          },
        ]
      : [];
  });
};

export const ruinsLoop: LoopDefinition<RuinsLocal, RuinsDone> = {
  id: RUINS_LOOP_ID,
  enter: () => {
    const play = playState();
    const input = play.childInput;
    if (input?.kind !== "ruins") throw new Error("The Ruins need childInput from the encounter.");
    play.childInput = null;
    const record = openRuins(play, shellState().seed, input.questId);
    record.visits += 1;
    dungeonCue("sound.play-stateful", { soundIndex: RUINS_SOUND_INDEX });
    return {
      groupId: input.groupId,
      questId: input.questId,
      movesLeft: input.movesLeft,
      step: { kind: "ruins", note: null },
      serial: 0,
      awaitingPress: false,
      towered: towerPlays(),
      outcome: null,
      holder: null,
      refusal: null,
    };
  },
  body: (local, ctx) => {
    // DEC-676: a third corruption stops the visit at once.
    if (isGameLost(playState()) || local.outcome) return { local, passComplete: true };
    let current = local;
    if (current.step.kind === "beat") {
      if (!current.step.waitDone) return { local: current, passComplete: false };
      const { after } = current.step;
      if (after.kind === "failed") current = finish(current, "failed");
      else if (after.kind === "corrupt") current = toStep(current, after);
      else if (after.kind === "solved") current = solved(current);
      else current = toRuins(current);
    }
    // MEC-030 .3: Stealth pins one extra clue, once per ruins.
    const record = recordOf(current);
    const heroIds = heroesOf(playState(), current.groupId);
    if (current.step.kind === "ruins" && !record.extraGiven && !current.outcome) {
      if (holdsAdvantage(playState(), heroIds)) {
        const { puzzle } = ruinsConfigOf(playState(), current.questId);
        const fact = factFromClue(puzzle, "extra", "extra") ?? nextFact(puzzle, record, "extra");
        record.extraGiven = true;
        if (fact) {
          record.facts.push(fact);
          current = toRuins(current, "extra");
        }
      }
    }
    // DEC-305: without a Tower the vault opens on the TV alone.
    if (current.step.kind === "wake" && !towerPlays()) current = finish(current, "done");
    if (current.outcome) return { local: current, passComplete: true };
    if (current.awaitingPress && current.towered === towerPlays()) {
      return { local: current, passComplete: false };
    }
    if (current.awaitingPress) current = { ...current, serial: current.serial + 1 };
    current = { ...current, towered: towerPlays() };
    for (const { promptId } of ruinsOffers(current)) {
      ctx.offerPrompt(promptId, RUINS_ACTION);
      recordOffer(promptId, RUINS_ACTION);
    }
    return { local: { ...current, awaitingPress: true }, passComplete: false };
  },
  exit: (local) => local.outcome !== null || isGameLost(playState()),
  resultUp: (local) => ({
    groupId: local.groupId,
    questId: local.questId,
    outcome: local.outcome ?? "left",
    holder: local.holder,
  }),
};

/** One press. One that does not fit the step it names is refused, never ignored. */
export const handleRuinsPress = (local: RuinsLocal, promptId: string): RuinsLocal => {
  if (!ruinsOffers(local).some((row) => row.promptId === promptId)) return refused(local);
  const { verb, arg } = readPrompt(promptId);
  const play = playState();
  const record = recordOf(local);
  const { step } = local;
  const { puzzle, points } = ruinsConfigOf(play, local.questId);
  if (verb === "leave") return finish(local, "left");
  if (verb === "search" && arg) {
    const pointId = points[Number(arg)]!.id;
    const held = record.contents[pointId];
    if (!held) return refused(local);
    if (held.kind === "clue") {
      record.searched.push(pointId);
      return toRuins(local, "clue");
    }
    return held.trap === "pit"
      ? toStep(local, { kind: "victim", pointId })
      : spring(local, pointId, null);
  }
  if (verb === "victim" && step.kind === "victim" && arg) return spring(local, step.pointId, arg);
  if (verb === "hint") {
    const heroIds = heroesOf(play, local.groupId);
    const fact = nextFact(puzzle, record, "hint");
    if (!fact || !hpKnown(play, heroIds)) return refused(local);
    for (const id of heroIds) {
      const sheet = heroSheet(ensureClock(play), id);
      const hp = sheet.hp!;
      // DEC-714: a hint never fells.
      setHeroSheet(play, id, {
        ...sheet,
        hp: { hp: flooredTrapHp(hp.hp, RUINS_COST_HP), max: hp.max },
      });
    }
    record.facts.push(fact);
    return toRuins(local, "hint");
  }
  if (verb === "try") {
    return toStep(local, { kind: "answer", dials: [null, null, null], name: null });
  }
  if (step.kind === "answer") {
    if (verb === "back") return toRuins(local);
    if (verb === "submit") return submit(local, step);
    if (verb === "name" && arg && puzzle.kind === "deduction") {
      return toStep(local, { ...step, name: puzzle.candidates[Number(arg)]!.id });
    }
    if (verb === "dial" && arg && puzzle.kind === "dials") {
      const [at, symbol] = arg.split("_").map(Number) as [number, number];
      const dials = [...step.dials];
      dials[at] = puzzle.dials[at]!.symbols[symbol]!;
      return toStep(local, { ...step, dials });
    }
  }
  if (verb === "corrupt" && step.kind === "corrupt" && arg) {
    playPorts(play, `${shellState().seed}:ruins:${local.questId}:third:${record.visits}`).corrupt?.(
      arg,
    );
    return finish(local, step.allFell ? "failed" : "left");
  }
  if (verb === "pick" && step.kind === "pick" && arg) {
    giveItem(arg, step.item);
    return wakeOrDone({ ...local, holder: arg });
  }
  if (step.kind === "wake") {
    if (verb === "skip") return finish(local, "done");
    if (verb === "wake") return turn(local, "out", drumsOf(local));
  }
  if (step.kind === "woken") {
    if (verb === "turnback") return turn(local, "back", step.drums);
    if (verb === "goon") {
      // Nothing is sent. The piece check restores the saved positions at the next Continue.
      for (const drum of step.drums.filter((row) => row.state !== "home")) {
        ensureQuests(play).log.push(`drum-left:${drum.level}`);
      }
      return finish(local, "done");
    }
  }
  return refused(local);
};

type Stack = readonly { loopId: string; local: unknown }[];

/**
 * The host's answer for one drum turn of the vault (`piece-check-drum-result`). False when the
 * ruins were not waiting for it. A failed turn is never sent again without a press.
 */
export const noteRuinsDrum = (
  stack: Stack,
  drumIndex: number,
  position: number,
  ok: boolean,
): boolean => {
  const frame = stack.find((row) => row.loopId === RUINS_LOOP_ID) as
    | { loopId: string; local: RuinsLocal }
    | undefined;
  const step = frame?.local.step;
  if (!frame || step?.kind !== "woken") return false;
  const at = step.drums.findIndex(
    (drum) =>
      drum.drumIndex === drumIndex &&
      drum.state === "pending" &&
      position === (step.phase === "out" ? drum.target : drum.home),
  );
  if (at < 0) return false;
  const drums = step.drums.map((drum, i): RuinsDrum => {
    if (i !== at) return drum;
    return { ...drum, state: !ok ? "failed" : step.phase === "out" ? "turned" : "home" };
  });
  const next = toStep(frame.local, { ...step, drums });
  // Every drum back where the game keeps it: the visit is over.
  frame.local =
    step.phase === "back" && drums.every((drum) => drum.state === "home")
      ? finish(next, "done")
      : next;
  return true;
};

export const restoreRuinsFrame = (local: RuinsLocal): RuinsLocal => {
  const { step } = local;
  return {
    ...local,
    awaitingPress: false,
    refusal: null,
    // A turn whose answer never came is not known to have happened.
    step:
      step.kind === "woken"
        ? {
            ...step,
            drums: step.drums.map((drum) =>
              drum.state === "pending" ? { ...drum, state: "failed" as const } : drum,
            ),
          }
        : step,
  };
};
