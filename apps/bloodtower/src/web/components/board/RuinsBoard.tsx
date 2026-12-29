"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";

export type RuinsScene = NonNullable<NonNullable<DeviceView["table"]>["ruins"]>;

const DRUM_STATE = {
  pending: "turning",
  turned: "turned",
  home: "back",
  failed: "did not turn",
} as const;

/** Draft words (MEC-030), for Bob to approve. */
export const RUINS_COPY = {
  title: "The ruins.",
  label: "The Ruins",
  tries: (tries: number) => `${tries} ${tries === 1 ? "try" : "tries"} left.`,
  vault: "Sealed vault",
  board: "Evidence",
  empty: "Nothing yet.",
  source: { clue: "Found", hint: "Hint", extra: "Stealth" },
  note: {
    clue: "A clue goes up on the board.",
    hint: "The hint costs blood, and goes up on the board.",
    extra: "Moving unseen, they find one clue more.",
  },
  searched: "searched",
  wait: "The vault waits.",
  victim: "The floor gives way. Who does it take?",
  answer: "Name it, or set the dials.",
  corrupt: "The third wrong answer leaves a mark. Who carries it?",
  pick: (name: string) => `Who takes the ${name.replace(/^The /, "")}?`,
  trap: { pit: "A pit opens.", "falling-rocks": "Rocks fall." },
  wrong: "Wrong. The vault bites back.",
  open: "The vault opens.",
  fell: (names: string) => `Down: ${names}.`,
  wake: "The vault is open. It can still be woken.",
  woken: "The vault is awake.",
  drum: (level: string, home: string, state: keyof typeof DRUM_STATE) =>
    `The ${level} drum ${DRUM_STATE[state]}. Its place is ${home}.`,
  seeBoard: "See the Story board.",
  auto: "Moves on by itself.",
  choose: "Search the ruins",
  tryAnswer: "Try an answer",
  hint: "Ask for a hint",
  hintNote: "Each hero loses 2 hit points, never below 1.",
  hpUnknown: "Hit points unavailable.",
  submit: "Try this answer",
  submitNote: "A wrong answer costs each hero 2 hit points.",
  back: "Back",
  leave: "Leave",
  leaveNote: "Back to the road. The evidence stays.",
  dial: ["First dial", "Second dial", "Third dial"],
  wakePress: "Wake the vault",
  wakeNote: "The Tower turns. It turns back on your next press.",
  skip: "Skip",
  turnBack: "Turn them back",
  goOn: "Go on without turning",
  goOnNote: "Turn the drum back by hand to the place the Story board shows.",
} as const;

/** Visual testing (#867): the ruins' states. */
export const RUINS_VISUAL_STATES = [
  "ruins",
  "victim",
  "answer",
  "corrupt",
  "pick",
  "wake",
  "woken",
  "trap",
  "wrong",
  "open",
] as const;
export const RUINS_SCREEN = defineScreen({
  screen: "mec030-ruins",
  role: "storyboard",
  variants: RUINS_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/RuinsBoard.tsx",
});

const line = (ruins: RuinsScene): string => {
  switch (ruins.view) {
    case "victim":
      return RUINS_COPY.victim;
    case "answer":
      return RUINS_COPY.answer;
    case "corrupt":
      return RUINS_COPY.corrupt;
    case "pick":
      return RUINS_COPY.pick(ruins.item ?? "unavailable");
    case "trap":
      return ruins.trap ? RUINS_COPY.trap[ruins.trap] : RUINS_COPY.wait;
    case "wrong":
      return RUINS_COPY.wrong;
    case "open":
      return RUINS_COPY.open;
    case "wake":
      return RUINS_COPY.wake;
    case "woken":
      return RUINS_COPY.woken;
    default:
      return ruins.note ? RUINS_COPY.note[ruins.note] : RUINS_COPY.wait;
  }
};

/** Hints are short and can be many, so they share one entry and the board holds them all. */
const oneHintEntry = (evidence: RuinsScene["evidence"]): RuinsScene["evidence"] => {
  const hints = evidence.filter((fact) => fact.source === "hint");
  return [
    ...evidence.filter((fact) => fact.source !== "hint"),
    ...(hints.length > 0
      ? [{ source: "hint" as const, text: hints.map((fact) => fact.text).join(" ") }]
      : []),
  ];
};

const OPEN_VIEWS: readonly RuinsScene["view"][] = ["open", "pick", "wake", "woken"];

/**
 * The Ruins on the TV (MEC-030): a broken hall with a sealed vault door, the points of interest
 * around it, the tries as three marks above the door and the evidence board beside them.
 * PLACEHOLDER shapes stand in for the paintings. Display only: every choice is on the iPads.
 */
export function RuinsBoard({ ruins }: { ruins: RuinsScene }) {
  const opened = OPEN_VIEWS.includes(ruins.view);
  return (
    <section
      {...screenMark(RUINS_SCREEN, ruins.view, { questId: ruins.questId, tries: ruins.tries })}
      className="bt-ruins"
      data-ruins={ruins.questId}
      data-ruins-state={ruins.view}
      data-ruins-placeholder=""
      data-ruins-line-id={ruins.wait?.lineId ?? undefined}
    >
      <div className="bt-ruins-hall">
        <p className="bt-ruins-marks" data-ruins-tries={ruins.tries}>
          {[1, 2, 3].map((mark) => (
            <span key={mark} data-lit={mark <= ruins.tries} aria-hidden="true" />
          ))}
          <span className="bt-visually-hidden">{RUINS_COPY.tries(ruins.tries)}</span>
        </p>
        <div className="bt-ruins-door" data-open={opened ? "" : undefined}>
          {RUINS_COPY.vault}
          {/* @bt-visual-ignore: dials or names is the puzzle template; both show under every look */}
          {ruins.dials.length > 0 ? (
            <ul className="bt-ruins-dials">
              {ruins.dials.map((dial, at) => (
                <li key={RUINS_COPY.dial[at]} data-ruins-dial={at}>
                  {dial.chosen ?? "?"}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="bt-ruins-names">
              {ruins.candidates.map((candidate) => (
                <li
                  key={candidate.id}
                  data-ruins-name={candidate.id}
                  data-chosen={candidate.chosen ? "" : undefined}
                >
                  {candidate.name}
                </li>
              ))}
            </ul>
          )}
        </div>
        {/* @bt-visual-ignore: the points leave the "wake" and "woken" looks, which need the room for the drums */}
        {ruins.view === "wake" || ruins.view === "woken" ? null : (
          <ul className="bt-ruins-points">
            {ruins.points.map((point) => (
              <li
                key={point.id}
                data-ruins-point={point.id}
                data-searched={point.searched ? "" : undefined}
              >
                {point.name}
                {point.searched ? (
                  <span className="bt-visually-hidden"> {RUINS_COPY.searched}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="bt-ruins-evidence">
        <p className="bt-ruins-title">{RUINS_COPY.board}</p>
        {/* @bt-visual-ignore: the empty board is optional copy under any look */}
        {ruins.evidence.length === 0 ? <p>{RUINS_COPY.empty}</p> : null}
        <ul>
          {oneHintEntry(ruins.evidence).map((fact) => (
            <li key={`${fact.source}-${fact.text}`} data-ruins-evidence={fact.source}>
              <span className="bt-ruins-source">{RUINS_COPY.source[fact.source]}</span> {fact.text}
            </li>
          ))}
        </ul>
      </div>
      <div className="bt-ruins-words">
        <p data-ruins-line="" role="status">
          {line(ruins)}
        </p>
        {/* @bt-visual-ignore: who is down is optional copy on the "trap" and "wrong" looks */}
        {ruins.fell.length > 0 ? <p>{RUINS_COPY.fell(ruins.fell.join(", "))}</p> : null}
        {ruins.drums.map((drum) => (
          <p key={drum.level} data-ruins-drum={drum.level} data-state={drum.state}>
            {RUINS_COPY.drum(drum.level, drum.home, drum.state)}
          </p>
        ))}
      </div>
    </section>
  );
}
