"use client";

import { useState } from "react";
import { FightHeading } from "../device/TowerMark.tsx";
import type { ChapterBeat } from "./ChapterCard";

type Table = NonNullable<ChapterBeat["table"]>;

/**
 * Set the table on the Story board (C3/15, PT-21, DEC-929): the rows at the foot of the next
 * chapter's card, so every line the iPad shows is on the board too, and none is covered (SCR-014).
 * The card's frame shrinks its painting to make room (DEC-705). Display only: no ticks, no button.
 */
export function SetTheTableBoard({ table }: { table: Table }) {
  return (
    <section
      data-set-table=""
      aria-label={table.title}
      style={{
        borderTop: "1px solid currentColor",
        marginTop: "0.6em",
        paddingTop: "0.4em",
        textAlign: "center",
      }}
    >
      <p className="bt-label" data-table-title="" style={{ margin: "0 0 0.2em" }}>
        {table.title}
      </p>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {table.rows.map((row) => (
          <li key={row.id} data-table-row={row.id}>
            {row.label}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Set the table on the iPad (PT-21, DEC-929): one check per chore and one Done. A tick is an aid
 * kept on this iPad only, except the seal row's (C4/13 EV-05); Done is enabled from the start and
 * never gated on ticks (EV-24).
 */
export function SetTheTableDevice({
  table,
  live,
  offered,
  onAct,
}: {
  table: Table;
  live: boolean;
  /** Done is open in the host's offers. */
  offered: boolean;
  onAct: (promptId: string, actionId: string) => void;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  return (
    <section className="bt-set-table" data-set-table="" aria-label={table.title}>
      <FightHeading label={table.title}>
        <h1 className="bt-title" data-fight-title="" data-table-title="">
          {table.title}
        </h1>
      </FightHeading>
      <ul className="bt-table-rows">
        {table.rows.map((row) => {
          // The seal row's tick records which seal broke on the tower, so the host keeps it.
          const seal = row.id === "seal" ? table.sealTick : null;
          const on = seal ? seal.ticked : ticked.includes(row.id);
          return (
            <li key={row.id} data-table-row={row.id}>
              <button
                type="button"
                className="bt-table-tick"
                data-table-tick={row.id}
                aria-pressed={on}
                data-prompt-id={seal?.promptId}
                data-action-id={seal ? "tick" : undefined}
                disabled={seal ? !live || !offered : false}
                onClick={() => {
                  if (seal) {
                    onAct(seal.promptId, "tick");
                    return;
                  }
                  setTicked((rows) =>
                    rows.includes(row.id) ? rows.filter((id) => id !== row.id) : [...rows, row.id],
                  );
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    flex: "0 0 22px",
                    width: 22,
                    height: 22,
                    border: "2px solid #c9a85a",
                    borderRadius: "50%",
                    background: on ? "#c9a85a" : "transparent",
                    boxSizing: "border-box",
                    display: "inline-block",
                  }}
                />
                <span data-table-label="">{row.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col gap-3">
        <button
          type="button"
          className="bt-primary"
          data-prompt-id={table.promptId}
          data-action-id="done"
          data-action="done"
          data-table-done=""
          disabled={!live || !offered}
          onClick={() => onAct(table.promptId, "done")}
        >
          {table.done}
        </button>
      </div>
    </section>
  );
}
