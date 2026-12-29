import type { RuinsScene } from "../../../protocols/v2/views.ts";
import { questItemName } from "../../views/questItems.ts";
import type { PlayState } from "../chapter/playState.ts";
import { dungeonPrompt, heroesOf, readPrompt } from "../quest/dungeonKit.ts";
import { DRUM_SIDES } from "../session/pieceCheck.ts";
import { hpKnown, RUINS_LOOP_ID, type RuinsLocal, ruinsPressesOf } from "./loop.ts";
import { evidenceOf, ruinsConfigOf, ruinsRecordOf, wordsOf } from "./record.ts";

/* The Ruins as the board and the iPads see them (MEC-030), read from the loop frame and record. */

type Stack = readonly { loopId: string; local: unknown }[];
type NameOf = (heroId: string) => string;

export const ruinsSceneOf = (play: PlayState, stack: Stack, nameOf: NameOf): RuinsScene | null => {
  const frame = stack.find((row) => row.loopId === RUINS_LOOP_ID);
  if (!frame) return null;
  const local = frame.local as RuinsLocal;
  const record = ruinsRecordOf(play, local.questId);
  if (!record) throw new Error(`The ruins loop runs and ${local.questId} has no ruins.`);
  const config = ruinsConfigOf(play, local.questId);
  const { puzzle } = config;
  const heroIds = heroesOf(play, local.groupId);
  const offered = new Set(
    ruinsPressesOf(play, local, record, heroIds).map((row) =>
      dungeonPrompt(RUINS_LOOP_ID, local.groupId, local.serial, row.verb, row.arg),
    ),
  );
  const press = (verb: string, arg?: string): string | null => {
    const id = dungeonPrompt(RUINS_LOOP_ID, local.groupId, local.serial, verb, arg);
    return offered.has(id) ? id : null;
  };
  const { step } = local;
  const picking = step.kind === "victim" || step.kind === "corrupt" || step.kind === "pick";
  const chosen = step.kind === "answer" ? step : null;
  return {
    questId: local.questId,
    groupId: local.groupId,
    heroIds: [...heroIds],
    view: step.kind === "beat" ? step.beat : step.kind,
    puzzle: puzzle.kind,
    // The third wrong answer puts the tries back for the next visit; this one has none left.
    tries:
      step.kind === "corrupt" || (step.kind === "beat" && step.after.kind === "corrupt")
        ? 0
        : record.tries,
    points: config.points.map((point, at) => ({
      id: point.id,
      name: point.name,
      searched: record.searched.includes(point.id),
      promptId: press("search", String(at)),
    })),
    evidence: evidenceOf(puzzle, record),
    dials:
      puzzle.kind === "dials"
        ? puzzle.dials.map((dial, at) => {
            const set = chosen?.dials[at] ?? null;
            return {
              chosen: set ? wordsOf(set) : null,
              symbols: dial.symbols.map((symbol, index) => ({
                id: symbol,
                name: wordsOf(symbol),
                chosen: set === symbol,
                promptId: press("dial", `${at}_${index}`),
              })),
            };
          })
        : [],
    candidates:
      puzzle.kind === "deduction"
        ? puzzle.candidates.map((candidate, at) => ({
            id: candidate.id,
            name: candidate.name,
            chosen: chosen?.name === candidate.id,
            promptId: press("name", String(at)),
          }))
        : [],
    try: press("try"),
    hint: press("hint"),
    hpUnknown: !hpKnown(play, heroIds),
    submit: press("submit"),
    back: press("back"),
    leave: press("leave"),
    picks: picking
      ? heroIds.map((heroId) => ({
          heroId,
          name: nameOf(heroId),
          promptId: dungeonPrompt(RUINS_LOOP_ID, local.groupId, local.serial, step.kind, heroId),
        }))
      : [],
    item: step.kind === "pick" ? questItemName(step.item) : null,
    note: step.kind === "ruins" ? step.note : null,
    trap: step.kind === "beat" ? step.trap : step.kind === "victim" ? "pit" : null,
    fell: step.kind === "beat" ? step.fell.map(nameOf) : [],
    wake: press("wake"),
    skip: press("skip"),
    turnBack: press("turnback"),
    goOn: press("goon"),
    drums:
      step.kind === "woken"
        ? step.drums.map((drum) => ({
            level: drum.level,
            home: DRUM_SIDES[drum.home]!,
            state: drum.state,
          }))
        : [],
    wait:
      step.kind === "beat" && !step.waitDone
        ? { holdMs: step.wait.maxMs, lineId: step.wait.lineId }
        : null,
  };
};

/** The words on a ruins press, for the shared action list. */
export const ruinsLabel = (promptId: string, nameOf: NameOf): string => {
  const { verb, arg } = readPrompt(promptId);
  switch (verb) {
    case "try":
      return "Try an answer";
    case "hint":
      return "Ask for a hint";
    case "submit":
      return "Try this answer";
    case "back":
      return "Back";
    case "leave":
      return "Leave";
    case "wake":
      return "Wake the vault";
    case "skip":
      return "Skip";
    case "turnback":
      return "Turn them back";
    case "goon":
      return "Go on without turning";
    case "victim":
    case "corrupt":
    case "pick":
      return arg ? nameOf(arg) : "Choose";
    case "search":
      return "Search here";
    case "dial":
      return "Set a dial";
    case "name":
      return "Name them";
    default:
      return "Choose";
  }
};
