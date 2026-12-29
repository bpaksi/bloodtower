"use client";

import type { DeviceView } from "bloodtower-protocols";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";

export type CaveScene = NonNullable<NonNullable<DeviceView["table"]>["cave"]>;
type Chamber = CaveScene["chambers"][number];

/** Draft words (MEC-027), for Bob to approve. */
export const CAVE_COPY = {
  title: "The cave.",
  label: "The Cave",
  chamber: (number: number) => `Chamber ${number}`,
  scent: (scent: number, full: number) => `Scent ${scent} of ${full}.`,
  wait: "Something moves in the dark.",
  near: "You hear claws on stone, close by.",
  toward: (number: number) => `The signs lead toward chamber ${number}.`,
  here: (number: number) => `It is in chamber ${number}.`,
  next: (number: number) => `Wait, and it moves to chamber ${number}.`,
  stays: "Wait, and it stays where it is.",
  strike: {
    none: "You walk into it. An even fight.",
    bold: "It takes the bait. You strike first.",
    "on-guard": "It has found you. It strikes first.",
  },
  party: "Your torch",
  tracks: "claw tracks, gnawed bones",
  creature: "It is here",
  nextMark: "It goes here",
  pick: (name: string) => `Who takes the ${name.replace(/^The /, "")}?`,
  choose: "Hunt the creature",
  track: "Track",
  lure: "Lure",
  advance: (number: number) => `Advance to chamber ${number}`,
  leave: "Leave",
  leaveNote: "Back to the road. The creature stays where it is.",
  hpUnknown: "Hit points unavailable. No fight can start, so you can only leave.",
  seeBoard: "See the Story board.",
  auto: "Moves on by itself.",
} as const;

/** Visual testing (#867): the cave's states. */
export const CAVE_VISUAL_STATES = ["cave", "found", "battle", "pick"] as const;
export const CAVE_SCREEN = defineScreen({
  screen: "mec027-cave",
  role: "storyboard",
  variants: CAVE_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/CaveBoard.tsx",
});

/** An irregular outline: no two chambers quite alike, the same one every time. */
const outline = (chamber: Chamber): string =>
  Array.from({ length: 9 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 9;
    const wobble = 1 + (((chamber.number * 7 + i * 5) % 9) - 4) / 18;
    const x = chamber.x + Math.cos(angle) * 6.5 * wobble;
    const y = (chamber.y / 100) * 64 + Math.sin(angle) * 5 * wobble;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

/** The ellipse the map stands its ring chambers on (engine `cave/map.ts`), in drawing units. */
const RING = { x: 50, y: 32, rx: 39, ry: 26 };

/**
 * A passage between ring chambers follows the ring, so it never runs through a dead end inside it.
 * A dead end's own passage is crooked: it bends once, off the straight line.
 */
const passage = (a: Chamber, b: Chamber): string => {
  const ay = (a.y / 100) * 64;
  const by = (b.y / 100) * 64;
  const onRing = (x: number, y: number) =>
    Math.hypot((x - RING.x) / RING.rx, (y - RING.y) / RING.ry) > 0.75;
  if (onRing(a.x, ay) && onRing(b.x, by)) {
    const clockwise = (a.x - RING.x) * (by - RING.y) - (ay - RING.y) * (b.x - RING.x) > 0;
    return `M ${a.x} ${ay} A ${RING.rx} ${RING.ry} 0 0 ${clockwise ? 1 : 0} ${b.x} ${by}`;
  }
  const bend = (a.number + b.number) % 2 === 0 ? 2.5 : -2.5;
  return `M ${a.x} ${ay} Q ${(a.x + b.x) / 2 + bend} ${(ay + by) / 2 - bend} ${b.x} ${by}`;
};

const marksOf = (chamber: Chamber): string =>
  [
    chamber.party ? CAVE_COPY.party : null,
    chamber.creature ? CAVE_COPY.creature : null,
    chamber.next ? CAVE_COPY.nextMark : null,
    chamber.tracks ? CAVE_COPY.tracks : null,
  ]
    .filter((mark) => mark !== null)
    .join(", ");

const line = (cave: CaveScene): string => {
  if (cave.view === "pick") return CAVE_COPY.pick(cave.item ?? "unavailable");
  if (cave.strike) return CAVE_COPY.strike[cave.strike];
  if (cave.hpUnknown) return CAVE_COPY.hpUnknown;
  return cave.near ? CAVE_COPY.near : CAVE_COPY.wait;
};

/**
 * The Cave on the TV (MEC-027): a cut-away of irregular chambers joined by crooked passages, the
 * party's torch in one, tracks where the creature has been and the Scent along the floor. The
 * creature is never drawn. PLACEHOLDER shapes stand in for the paintings. Display only.
 */
export function CaveBoard({ cave }: { cave: CaveScene }) {
  const byNumber = new Map(cave.chambers.map((chamber) => [chamber.number, chamber]));
  return (
    <section
      {...screenMark(CAVE_SCREEN, cave.view, { questId: cave.questId, scent: cave.scent })}
      className="bt-cave"
      data-cave={cave.questId}
      data-cave-state={cave.view}
      data-cave-placeholder=""
      data-cave-line-id={cave.wait?.lineId ?? undefined}
    >
      <div className="bt-cave-map">
        <svg viewBox="0 0 100 64" preserveAspectRatio="none" aria-hidden="true">
          {cave.passages.map(([from, to]) => (
            <path
              key={`${from}-${to}`}
              className="bt-cave-passage"
              data-cave-passage={`${from}-${to}`}
              d={passage(byNumber.get(from)!, byNumber.get(to)!)}
            />
          ))}
          {cave.chambers.map((chamber) => (
            <polygon
              key={chamber.number}
              className="bt-cave-rock"
              data-known={chamber.known}
              data-party={chamber.party ? "" : undefined}
              data-creature={chamber.creature ? "" : undefined}
              data-next={chamber.next ? "" : undefined}
              points={outline(chamber)}
            />
          ))}
        </svg>
        <ul>
          {cave.chambers.map((chamber) => (
            <li
              key={chamber.number}
              style={{ left: `${chamber.x}%`, top: `${chamber.y}%` }}
              data-cave-chamber={chamber.number}
              data-known={chamber.known}
              data-party={chamber.party ? "" : undefined}
              data-tracks={chamber.tracks ? "" : undefined}
              data-creature={chamber.creature ? "" : undefined}
              data-next={chamber.next ? "" : undefined}
            >
              <strong>{chamber.number}</strong>
              <span>{marksOf(chamber)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="bt-cave-words">
        <p data-cave-scent={cave.scent}>
          {CAVE_COPY.title} {CAVE_COPY.scent(cave.scent, cave.scentFull)}
          <span className="bt-cave-breath" aria-hidden="true">
            {Array.from({ length: cave.scentFull }, (_, at) => at + 1).map((step) => (
              <span key={step} data-lit={step <= cave.scent} />
            ))}
          </span>
        </p>
        <p data-cave-line="" role="status">
          {line(cave)}
        </p>
        {/* @bt-visual-ignore: a Track's sign is one more line under the same look */}
        {cave.sign ? (
          <p data-cave-sign="">
            {CAVE_COPY.toward(cave.sign.toward)}
            {cave.sign.creature !== null && cave.sign.next !== null
              ? ` ${CAVE_COPY.here(cave.sign.creature)} ${
                  cave.sign.next === cave.sign.creature
                    ? CAVE_COPY.stays
                    : CAVE_COPY.next(cave.sign.next)
                }`
              : null}
          </p>
        ) : null}
      </div>
    </section>
  );
}
