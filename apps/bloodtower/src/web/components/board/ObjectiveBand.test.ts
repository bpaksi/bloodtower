import type { BoardView, GearView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DayPanel } from "./DayPanels.tsx";
import { GearBoardPanel } from "./GearBoardPanel.tsx";
import { ObjectiveBand } from "./ObjectiveBand.tsx";
import { SetTheTableBoard, SetTheTableDevice } from "./SetTheTable.tsx";
import { StartupBoard } from "./StartupBoard.tsx";

type Table = NonNullable<BoardView["table"]>;
type Objectives = NonNullable<Table["objectives"]>;
type BoardCheck = NonNullable<GearView["boardCheck"]>;

const objectives: Objectives = {
  current: "Enter Inner Kinghills and descend into The Keep Below.",
  side: { line: "The Sunken Grain Cache at Utar's Barrows.", countdown: null, lastDay: false },
  goal: "Bring Greyford's winter grain home before spring.",
  goalChanged: false,
};

/** The words on the page, tags off and quotes read back. */
const words = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]*>/g, "|")
    .replace(/&#x27;/g, "'")
    .replace(/\|+/g, "|");

describe("the objective band on the TV (#1382, DEC-1039)", () => {
  const render = (value: Objectives) =>
    renderToStaticMarkup(createElement(ObjectiveBand, { objectives: value }));

  it("shows the current objective, the side objective and the ultimate goal", () => {
    expect(words(render(objectives))).toBe(
      [
        "|Current objective",
        objectives.current,
        "Side objective",
        objectives.side?.line,
        "Ultimate goal",
        objectives.goal,
        "",
      ].join("|"),
    );
  });

  it("has no side slot while no side job is open", () => {
    expect(render({ ...objectives, side: null })).not.toContain("Side objective");
  });

  it("shows the days left beside the side job, and marks its last day", () => {
    const html = render({
      ...objectives,
      side: { line: "The Shrine.", countdown: "Last day.", lastDay: true },
    });
    expect(html).toContain('data-last-day="true"');
    expect(html).toContain('data-countdown=""> Last day.');
    // A TV opened on that day shows it with no glow: it is not news then.
    expect(html).not.toContain("is-turning");
  });

  it("marks a changed goal, without the glow on a TV that opened after the change", () => {
    const html = render({ ...objectives, goalChanged: true });
    expect(html).toContain('data-goal-changed="true"');
    expect(html).not.toContain("is-turning");
  });
});

describe("the Board piece prompt on the TV (#1385)", () => {
  it("shows its title and every line, and no button", () => {
    const table = {
      day: 2,
      pieceTask: {
        title: "Set the table",
        lines: ["Take the piece off Egan’s End (North).", "Put a Foe token on Muted Forest."],
        promptId: "pieces-done--herald-done",
      },
    } as Table;
    const html = renderToStaticMarkup(createElement(DayPanel, { table }));
    expect(html).toContain('data-day-panel="piece-task"');
    expect(html.match(/data-piece-task-line/g)).toHaveLength(2);
    expect(html).not.toContain("<button");
  });
});

describe("Set the table with Board pieces (#1385)", () => {
  const table = {
    title: "Set the table",
    rows: [
      { id: "seal", label: "The Road Seal" },
      { id: "skulls", label: "Freed skulls" },
      { id: "place-1", label: "Put quest markers on Greater Tombstones and Howling Desert." },
      { id: "place-2", label: "Put a Foe token on the Grass Sea (West)." },
    ],
    sealTick: { promptId: "table-seal--3", ticked: true },
    promptId: "table-done--3",
    done: "Done",
  } satisfies Parameters<typeof SetTheTableBoard>[0]["table"];

  it("lists all four rows on the TV and gives each its own tick on the iPad", () => {
    const tv = renderToStaticMarkup(createElement(SetTheTableBoard, { table }));
    const pad = renderToStaticMarkup(
      createElement(SetTheTableDevice, {
        table,
        live: true,
        offered: true,
        onAct: () => undefined,
      }),
    );
    for (const row of table.rows) expect(tv).toContain(`data-table-row="${row.id}"`);
    const ticks = [...pad.matchAll(/data-table-tick="([^"]+)" aria-pressed="([^"]+)"/g)];
    expect(ticks.map((tick) => [tick[1], tick[2]])).toEqual([
      ["seal", "true"],
      ["skulls", "false"],
      ["place-1", "false"],
      ["place-2", "false"],
    ]);
  });
});

describe("Check the Board (#1382, #1385)", () => {
  const check: BoardCheck = {
    groups: [],
    quests: [
      {
        id: "ambush",
        name: "The Ambush",
        place: "Muted Forest",
        kind: "required",
        piece: "Foe token",
        status: "open",
      },
    ],
    buildings: [],
    reserve: 20,
    inside: "unavailable",
  };
  const render = (boardCheck: BoardCheck) =>
    renderToStaticMarkup(
      createElement(GearBoardPanel, {
        gear: { panel: "check-the-board", party: [], boardCheck } as unknown as GearView,
      }),
    );

  it("shows the objectives, every open side job and what the party knows", () => {
    const html = render({
      ...check,
      objectives: {
        current: "Clear the forest road.",
        side: [
          { id: "grain-cache", line: "The Grain Cache.", countdown: "2 days left." },
          { id: "shrine", line: "The Shrine.", countdown: null },
        ],
        goal: "Bring the grain home.",
        clues: ["Raiders wait at Muted Forest."],
      },
    });
    const text = words(html);
    expect(text).toContain("Clear the forest road.");
    expect(text).toContain("The Grain Cache. 2 days left.");
    expect(text).toContain("Bring the grain home.");
    expect(html.match(/data-side-job=/g)).toHaveLength(2);
    expect(text).toContain("|What you know|Raiders wait at Muted Forest.|");
  });

  it("names each piece by its space, and leaves out a Warden nobody has met", () => {
    const html = render(check);
    expect(words(html)).toContain("Foe token on Muted Forest");
    expect(html).not.toContain("data-board-warden");
    expect(html).not.toContain("What you know");
    expect(html).not.toContain("Objectives");
  });

  it("shows a story with no objectives as before", () => {
    const html = render({ ...check, warden: { onBoard: false, line: "Off the Board." } });
    expect(html).toContain('data-board-warden="off"');
  });
});

describe("Continue's piece check (#1385)", () => {
  const render = (piece?: string) =>
    renderToStaticMarkup(
      createElement(StartupBoard, {
        view: {
          screen: "piece-check",
          levels: [],
          devices: [],
          pieceCheck: {
            stepId: "quest-tokens",
            stepNumber: "4a",
            stepIndex: 0,
            stepCount: 1,
            title: "Quest tokens",
            line: null,
            skippedCount: 0,
            questTokens: [
              {
                spaceId: "E-greater-tombstones",
                spaceName: "Greater Tombstones",
                kingdom: "E",
                ...(piece ? { piece } : {}),
              },
            ],
          },
        } as unknown as BoardView,
      }),
    );

  it("names the piece, its space and its side of the Board", () => {
    expect(render("Quest marker")).toContain("Quest marker: Greater Tombstones (East)");
  });

  it("keeps the old row for a story that names no pieces", () => {
    expect(render()).toContain("Greater Tombstones (E-greater-tombstones)");
  });
});
