"use client";

import type { TOWER_VIEWS, TowerScene } from "bloodtower-protocols";
import type { ReactNode } from "react";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { HeroIcon } from "../HeroIcon.tsx";
import { DialogFrame } from "./DialogFrame";

type Kind = NonNullable<TowerScene["rooms"][number]["kind"]>;

/** Copy table, C5/07 (Loremaster 2026-11-12); the level and room names Bob, 2026-12-05. */
export const TOWER_COPY = {
  opening: "The Tower door stands open. Inside, the stairs climb into the dark.",
  title: (level: number) => `The Tower. Level ${level}.`,
  rooms: (found: number) => `Rooms found: ${found}.`,
  door: "A door, shut and cold.",
  shrine: "A shrine. You can rest here.",
  stairs: "The stairs climb on.",
  trap: "Every hero loses 2 hit points.",
  level: (level: number, name: string) => `Level ${level} of 3: ${name}`,
  view: "View",
  kind: {
    guard: "Guard",
    trap: "Trap",
    shrine: "Shrine",
    stair_guard: "Stair guard",
    warden: "The Warden",
  } satisfies Record<Kind, string>,
  placeholder: "PLACEHOLDER: room view: placeholder art",
  hitPoints: (hp: { hp: number; max: number } | null) =>
    hp ? `${hp.hp}/${hp.max} HP` : "unavailable",
  ipadLevel: (level: number) => `Level ${level}`,
  ipadTitle: "The Tower",
  stairsTitle: "Stairs",
  open: "Open the next door",
  climb: "Climb",
  rest: "Rest",
  retreat: "Retreat",
  end: "End turn",
  seeBoard: "See the Story board.",
} as const;

/** Visual testing (#867): the view half's states (TOWER_VIEWS in the protocol). */
export const TOWER_VISUAL_STATES = [
  "door",
  "shrine",
  "stairs",
  "trap",
  "battle",
  "warden",
] as const satisfies typeof TOWER_VIEWS;
export const TOWER_SCREEN = defineScreen({
  screen: "c5.07-tower",
  role: "storyboard",
  variants: TOWER_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/TowerBoard.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C5/07-tower-screens/mockup.html",
});

function HitPoints({ heroes }: { heroes: TowerScene["heroes"] }) {
  return (
    <ul className="bt-list">
      {heroes.map((hero) => (
        <li key={hero.heroId} className="bt-row bt-hero-row" data-tower-hero={hero.heroId}>
          <HeroIcon />
          <div className="bt-row__main">
            <div className="bt-row__title">{hero.name}</div>
            <div data-hp={hero.hp ? `${hero.hp.hp}/${hero.hp.max}` : "unavailable"}>
              {TOWER_COPY.hitPoints(hero.hp)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** UI-066, the map half: the level, its three rooms with the stair guard last, the group. */
function LevelMap({ tower }: { tower: TowerScene }) {
  return (
    <div data-tower-map="">
      <div className="bt-tower-map">
        {tower.rooms.map((room) => (
          <div
            key={room.key}
            className={room.kind ? "bt-tomb-cell bt-tomb-room" : "bt-tomb-cell bt-tower-shut"}
            data-room={room.key}
            data-kind={room.kind ?? undefined}
            data-current={room.current ? "" : undefined}
            data-cleared={room.cleared ? "" : undefined}
          >
            {room.kind ? TOWER_COPY.kind[room.kind] : null}
          </div>
        ))}
      </div>
      {/* The trap's view carries the hit points it just took, so they show once. */}
      {tower.view === "trap" ? null : (
        <div className="bt-tower-group">
          <HitPoints heroes={tower.heroes} />
        </div>
      )}
    </div>
  );
}

function RoomArt() {
  return (
    <p className="bt-tower-placeholder" data-tower-placeholder="">
      {TOWER_COPY.placeholder}
    </p>
  );
}

function Line({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="bt-caption" data-tower-line={id}>
      {children}
    </p>
  );
}

/** UI-066, the view half: the room in front of the group. */
function RoomView({ tower, battle }: { tower: TowerScene; battle: ReactNode }) {
  return (
    <div className="bt-tomb-view" data-view={tower.view}>
      {tower.view === "door" && tower.roomsFound === 0 ? (
        <Line id="opening">{TOWER_COPY.opening}</Line>
      ) : null}
      {tower.view === "door" || tower.view === "trap" || tower.view === "warden" ? (
        <RoomArt />
      ) : null}
      {tower.view === "trap" ? (
        <>
          <Line id="trap">{TOWER_COPY.trap}</Line>
          <HitPoints heroes={tower.heroes} />
        </>
      ) : null}
      {tower.view === "shrine" ? <Line id="shrine">{TOWER_COPY.shrine}</Line> : null}
      {tower.view === "stairs" ? <Line id="stairs">{TOWER_COPY.stairs}</Line> : null}
      {tower.view === "battle" ? battle : null}
    </div>
  );
}

/**
 * The Tower on the Story board (C5/07, UI-066): the Tomb's two halves, the level's room map and the
 * room view. A battle takes the view half and keeps the dark board its panel is drawn for (C4/09).
 * Display only: every choice is on the iPads.
 */
export function TowerBoard({ tower, battle }: { tower: TowerScene; battle: ReactNode }) {
  const halves = (
    <div className="bt-tomb-halves">
      <div className="bt-tomb-half" data-level={tower.level}>
        <p className="bt-label" data-tower-level="">
          {TOWER_COPY.level(tower.level, tower.levelName)}
        </p>
        <LevelMap tower={tower} />
      </div>
      <div className="bt-tomb-half">
        <p className="bt-label">{TOWER_COPY.view}</p>
        <RoomView tower={tower} battle={battle} />
      </div>
    </div>
  );
  const state = (
    <p className="bt-caption bt-tomb-state">
      <span data-tower-line="title">{TOWER_COPY.title(tower.level)}</span>{" "}
      <span data-tower-line="rooms">{TOWER_COPY.rooms(tower.roomsFound)}</span>
      {tower.view === "door" || tower.view === "trap" ? (
        <>
          {" "}
          <span data-tower-line="door">{TOWER_COPY.door}</span>
        </>
      ) : null}
    </p>
  );
  return (
    <section
      {...screenMark(TOWER_SCREEN, tower.view, {
        level: tower.level,
        roomsFound: tower.roomsFound,
        heroes: tower.heroes.length,
      })}
      className="bt-tomb bt-tower"
      data-tower={tower.groupId}
      data-tower-state={tower.view}
    >
      {tower.view === "battle" ? (
        <>
          {halves}
          {state}
        </>
      ) : (
        <DialogFrame className="bt-tomb-page">
          <FightTowerMark />
          {halves}
          {state}
        </DialogFrame>
      )}
    </section>
  );
}
