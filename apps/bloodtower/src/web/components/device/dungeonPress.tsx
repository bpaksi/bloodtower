import type { DeviceView } from "bloodtower-protocols";

/**
 * One of a dungeon's presses on the iPad: a button only for an action the host offered this iPad,
 * so a press it did not offer cannot be sent.
 */
export const dungeonPresses =
  (
    view: DeviceView,
    live: boolean,
    onAct: (promptId: string, actionId: string) => void,
    mark: string,
  ) =>
  (promptId: string | null, label: string, kind: string, primary = false) => {
    const action = view.actions.find((row) => row.promptId === promptId);
    if (!action) return null;
    return (
      <button
        key={kind}
        type="button"
        className={primary ? "bt-primary" : "bt-secondary"}
        {...{ [mark]: kind }}
        data-prompt-id={action.promptId}
        data-action-id={action.actionId}
        data-action={action.actionId}
        disabled={!live || !action.open}
        onClick={() => onAct(action.promptId, action.actionId)}
      >
        {label}
      </button>
    );
  };
