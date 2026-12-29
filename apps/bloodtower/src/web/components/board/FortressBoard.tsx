"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";

export type FortressScene = NonNullable<NonNullable<DeviceView["table"]>["fortress"]>;
type Position = FortressScene["positions"][number];

/** Draft words (MEC-029), for Bob to approve. */
export const FORTRESS_COPY = {
  title: "The fortress.",
  label: "The Fortress",
  gate: "Main Gate",
  state: {
    standing: "Banner flying, fire lit.",
    assault: "Taken. Banner down, fire out.",
    key: "Opened with a key. Banner down, fire out.",
    breach: "Wall broken. Banner down, fire out.",
  },
  shut: "shut",
  wait: "Every banner that flies strengthens the rest.",
  banner: (name: string) => `The banner of ${name.replace(/^The /, "the ")} comes down.`,
  pick: (name: string) => `Who takes the ${name.replace(/^The /, "")}?`,
  choose: "Choose where to strike",
  assault: (name: string) => `Assault ${name.replace(/^The /, "the ")}`,
  rush: "Rush the Keep",
  rushNote: "The commander, with every banner behind them.",
  key: (name: string) => `Use a key on ${name.replace(/^The /, "the ")}`,
  breach: (name: string) => `Breach ${name.replace(/^The /, "the ")}`,
  breachNote: "No fight and no reward. Once this visit.",
  leave: "Leave",
  leaveNote: "Back to the road. Fallen positions stay fallen.",
  hpUnknown: "Hit points unavailable. No fight can start.",
  seeBoard: "See the Story board.",
  auto: "Moves on by itself.",
} as const;

/** Visual testing (#867): the fortress's states. */
export const FORTRESS_VISUAL_STATES = ["fortress", "battle", "banner", "pick"] as const;
export const FORTRESS_SCREEN = defineScreen({
  screen: "mec029-fortress",
  role: "storyboard",
  variants: FORTRESS_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/FortressBoard.tsx",
});

const line = (fortress: FortressScene): string => {
  if (fortress.view === "pick") return FORTRESS_COPY.pick(fortress.item ?? "unavailable");
  const fallen = fortress.positions.find((p) => p.id === fortress.fallen);
  if (fallen) return FORTRESS_COPY.banner(fallen.name);
  return fortress.hpUnknown ? FORTRESS_COPY.hpUnknown : FORTRESS_COPY.wait;
};

const Card = ({ position }: { position: Position }) => (
  <li
    className="bt-fortress-position"
    style={{ gridColumn: position.column + 1, gridRow: position.row + 1 }}
    data-fortress-position={position.id}
    data-state={position.state}
    data-keep={position.keep ? "" : undefined}
  >
    <p className="bt-fortress-name">
      <span className="bt-fortress-banner" aria-hidden="true" />
      {position.name}
    </p>
    <p>{FORTRESS_COPY.state[position.state]}</p>
    {position.benefit ? <p data-fortress-benefit="">{position.benefit}</p> : null}
  </li>
);

/**
 * The Fortress on the TV (MEC-029): the whole fortress from the Main Gate to the Keep, every
 * position joined by walls and paths, each standing one flying its banner with its benefit beside
 * it. All of it shows from entry. PLACEHOLDER shapes stand in for the paintings. Display only.
 */
export function FortressBoard({ fortress }: { fortress: FortressScene }) {
  const spot = (id: string) =>
    id === "gate" ? fortress.gate : fortress.positions.find((p) => p.id === id)!;
  const x = (column: number) => ((column + 0.5) / fortress.columns) * 100;
  const y = (row: number) => ((row + 0.5) / fortress.rows) * 100;
  /*
   * A join that would run behind a card standing between its two ends, in their column or their
   * row, bows out past it: hidden, it would read as two joins through that card.
   */
  const places = [fortress.gate, ...fortress.positions];
  const route = (a: { column: number; row: number }, b: { column: number; row: number }) => {
    const from = `M ${x(a.column)} ${y(a.row)}`;
    const to = `${x(b.column)} ${y(b.row)}`;
    const between = (at: number, one: number, other: number) =>
      at > Math.min(one, other) && at < Math.max(one, other);
    if (
      a.column === b.column &&
      places.some((p) => p.column === a.column && between(p.row, a.row, b.row))
    ) {
      const side = a.column === fortress.columns - 1 ? -1 : 1;
      return `${from} Q ${x(a.column) + side * 25} ${(y(a.row) + y(b.row)) / 2} ${to}`;
    }
    if (
      a.row === b.row &&
      places.some((p) => p.row === a.row && between(p.column, a.column, b.column))
    ) {
      const side = a.row < fortress.rows / 2 ? -1 : 1;
      return `${from} Q ${(x(a.column) + x(b.column)) / 2} ${y(a.row) + (side * 100) / fortress.rows} ${to}`;
    }
    return `${from} L ${to}`;
  };
  return (
    <section
      {...screenMark(FORTRESS_SCREEN, fortress.view, { questId: fortress.questId })}
      className="bt-fortress"
      data-fortress={fortress.questId}
      data-fortress-state={fortress.view}
      data-fortress-placeholder=""
      data-fortress-line-id={fortress.wait?.lineId ?? undefined}
    >
      <div className="bt-fortress-words">
        <p>{FORTRESS_COPY.title}</p>
        <p data-fortress-line="" role="status">
          {line(fortress)}
        </p>
      </div>
      <div className="bt-fortress-field">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {fortress.paths.map((path) => (
            <path
              key={`${path.from}-${path.to}`}
              className="bt-fortress-path"
              data-fortress-path={`${path.from}-${path.to}`}
              data-shut={path.shut ? "" : undefined}
              d={route(spot(path.from), spot(path.to))}
            />
          ))}
        </svg>
        <ul
          style={{
            gridTemplateColumns: `repeat(${fortress.columns}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${fortress.rows}, minmax(0, 1fr))`,
          }}
        >
          <li
            className="bt-fortress-position"
            style={{ gridColumn: fortress.gate.column + 1, gridRow: fortress.gate.row + 1 }}
            data-fortress-gate=""
          >
            <p className="bt-fortress-name">{FORTRESS_COPY.gate}</p>
          </li>
          {fortress.positions.map((position) => (
            <Card key={position.id} position={position} />
          ))}
        </ul>
      </div>
    </section>
  );
}
