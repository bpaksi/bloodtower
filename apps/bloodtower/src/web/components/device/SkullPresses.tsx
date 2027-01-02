"use client";

import type { DeviceView } from "bloodtower-protocols";

type OfferedAction = DeviceView["actions"][number];

/** Over the answers for a skull nobody was due; the TV says what to do with it. */
export const SKULL_TOO_MANY = "That is a skull too many. Where is it now?";

/** The presses about tonight's skulls (#1188): one count, or a building that fell with it. */
export const isSkullPress = (action: OfferedAction): boolean =>
  /^skull-(fell|in|undo|back|stuck)--/.test(action.promptId);

/** The group's own buttons. A building that fell has its own list. */
export const isSkullButton = (action: OfferedAction): boolean =>
  isSkullPress(action) && !action.promptId.startsWith("skull-fell--");

/**
 * What the table may say about a skull in the Tower (DEC-1005, DEC-1006). The Tower senses the
 * drop, so these only put a count right. On the last turn the line stands where End turn was.
 */
export function SkullPresses({
  actions,
  line,
  fell,
  live,
  onAct,
  onFell,
}: {
  actions: OfferedAction[];
  /** The TV's line about the Tower, or null when the step says it already. */
  line: string | null;
  /** True while a building can be reported as fallen. */
  fell: boolean;
  live: boolean;
  onAct: (promptId: string, actionId: string) => void;
  onFell: () => void;
}) {
  if (!line && !fell && actions.length === 0) return null;
  const hasDrop = actions.some((action) => action.promptId.startsWith("skull-in--"));
  const hasUndo = actions.some((action) => action.promptId.startsWith("skull-undo--"));
  const hasExtra = actions.some(
    (action) =>
      action.promptId.startsWith("skull-back--") || action.promptId.startsWith("skull-stuck--"),
  );
  const guidance = hasDrop
    ? "Drop the skull into the Tower. Only tap Already dropped if the Tower missed a skull you already dropped."
    : null;
  const consequences = hasExtra
    ? hasUndo && fell
      ? "Not a skull clears an extra count (no new drop is asked). A building fell permanently destroys a building that took its 4th skull."
      : hasUndo
        ? "Not a skull clears an extra count (no new drop is asked)."
        : fell
          ? "Only if a building took its 4th skull: A building fell permanently destroys it."
          : null
    : hasUndo && fell
      ? "Corrections only — skip these if skulls were placed normally. Not a skull undoes the last count and asks for the drop again. A building fell permanently destroys a building that took its 4th skull."
      : hasUndo
        ? "Correction only — skip this if the drop counted normally. Not a skull undoes the last count and asks for the drop again."
        : fell
          ? "Only if a building took its 4th skull: A building fell permanently destroys it."
          : null;
  return (
    <section className="bt-skull-presses" data-skull-presses="" aria-label="Skulls in the Tower">
      {line ? (
        <p className="bt-skull-presses__line" data-skull-cue="" role="status">
          {line}
        </p>
      ) : null}
      {guidance ? (
        <p className="bt-skull-presses__help" data-skull-guidance="">
          {guidance}
        </p>
      ) : null}
      <div className="bt-skull-presses__row">
        {actions.map((action) => (
          <button
            key={action.promptId}
            type="button"
            className="bt-secondary"
            data-prompt-id={action.promptId}
            data-action-id={action.actionId}
            data-action={action.actionId}
            disabled={!live}
            onClick={() => onAct(action.promptId, action.actionId)}
          >
            {action.label}
          </button>
        ))}
        {fell ? (
          <button
            type="button"
            className="bt-secondary"
            data-fallen-open=""
            disabled={!live}
            onClick={onFell}
          >
            A building fell
          </button>
        ) : null}
      </div>
      {consequences ? (
        <p className="bt-skull-presses__consequences" data-skull-consequences="">
          {consequences}
        </p>
      ) : null}
    </section>
  );
}
