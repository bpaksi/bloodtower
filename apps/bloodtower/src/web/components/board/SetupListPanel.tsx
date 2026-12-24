import type { BoardView } from "bloodtower-protocols";

const MARK = { done: "Done", now: "Now", next: "Later" } as const;

/**
 * One of the three setup lists (DEC-1010), whole and numbered from 1, for a table that stands around
 * the Board and reads from there. No row may drop out to make room, so the rows are not the dialog's
 * fitted lines: the type steps down with the length of the list instead. The Tower's list ticks its
 * rows as the Tower answers, and says under them where it stands.
 */
export function SetupListPanel({
  list,
  status,
  failed = false,
}: {
  list: NonNullable<BoardView["setupList"]>;
  /** Where the Tower stands, under its list. */
  status?: string | undefined;
  failed?: boolean;
}) {
  const ticked = list.id === "tower";
  return (
    <div data-startup-panel={`setup-list-${list.id}`} data-setup-list={list.id}>
      <p className="bt-kicker">Set the table</p>
      <h1 className="bt-startup-title">{list.title}</h1>
      <ol className="bt-setup-list" data-long={list.rows.length > 4 ? "" : undefined}>
        {list.rows.map((row) => (
          <li key={row.text} data-setup-row={row.state} data-dialog-row="">
            {row.text}
            {ticked ? <span className="bt-visually-hidden"> {MARK[row.state]}</span> : null}
          </li>
        ))}
      </ol>
      {status ? (
        <p
          className={failed ? "bt-setup-status bt-setup-status--failed" : "bt-setup-status"}
          role="status"
          data-tower-progress=""
          data-tower-status={failed ? "" : undefined}
        >
          {status}
        </p>
      ) : null}
    </div>
  );
}
