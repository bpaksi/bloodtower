"use client";

import type { TOWER_VIEWS, TowerScene } from "bloodtower-protocols";
import { type ReactNode, useState } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { HeroIcon } from "../HeroIcon.tsx";
import { DialogFrame } from "./DialogFrame";
import { FOE_PAINTING } from "./FoePanel.tsx";

type Kind = NonNullable<TowerScene["rooms"][number]["kind"]>;

/** Copy table, C5/07 (Loremaster 2026-11-12); the level and room names Bob, 2026-12-05. */
export const TOWER_COPY = {
  opening: "The Tower door stands open. Inside, the stairs climb into the dark.",
  title: (level: number) => `The Tower. Level ${level}.`,
  rooms: (found: number) => `Rooms found: ${found}.`,
  door: "A door, shut and cold.",
  shrine: "A shrine. You can rest here.",
  stairs: "The stairs climb on.",
  /** Rows 7, 22 and 23 (Loremaster, 2026-12-05): the hero's real loss. */
  trap: (hero: string, lost: number) =>
    lost === 1 ? `${hero} loses 1 hit point.` : `${hero} loses ${lost} hit points.`,
  level: (level: number, name: string) => `Level ${level} of 3: ${name}`,
  view: "View",
  kind: {
    guard: "Guard",
    trap: "Trap",
    shrine: "Shrine",
    stair_guard: "Stair guard",
    warden: "The Warden",
  } satisfies Record<Kind, string>,
  hitPoints: (hp: { hp: number; max: number } | null) =>
    hp ? `${hp.hp}/${hp.max} HP` : "unavailable",
  ipadLevel: (level: number) => `Level ${level}`,
  ipadTitle: "The Tower",
  stairsTitle: "Stairs",
  open: "Open the next door",
  climb: "Climb",
  rest: "Rest",
  retreat: "Retreat",
  proceed: "Continue",
  fight: "Fight",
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

/** A Tower painting could not be loaded. Logged and toasted (decision 0003). */
export const TOWER_PICTURE = "tower-picture";

/** The door's and the trap's room view (#935, Bob 2026-12-08). */
const ROOM_PAINTING = "painting.keep-crypt~left-corridor";

/** The map half's backdrop, by level: 1 basement, 2 main, 3 top. */
const MAP_PAINTINGS = [
  "painting.tower-basement-map",
  "painting.tower-main-map",
  "painting.tower-top-map",
];

/** A painting from the pack. One that fails to load is logged and leaves nothing in its place. */
function TowerPicture({ assetId, className }: { assetId: string; className: string }) {
  const [failed, setFailed] = useState<string | undefined>();
  const src = packStillImageUrl(`${assetId}.webp`);
  if (failed === assetId) return null;
  return (
    // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
    <img
      className={className}
      data-tower-art={assetId}
      src={src}
      alt=""
      onError={() => {
        setFailed(assetId);
        void reportPageLog({
          level: "error",
          code: TOWER_PICTURE,
          message: `The picture ${assetId} could not be loaded from ${src}.`,
          source: "board",
        });
      }}
    />
  );
}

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

/**
 * UI-066, the map half: the level, its three rooms with the stair guard last, the group, laid over
 * the level's map painting.
 */
function LevelMap({ tower }: { tower: TowerScene }) {
  const painting = MAP_PAINTINGS[tower.level - 1];
  return (
    <div className="bt-tower-chart" data-tower-map="">
      {painting ? <TowerPicture assetId={painting} className="bt-tower-chart__art" /> : null}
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
      {/* The trap's view and a battle's panel list the heroes with their hit points, so they show once.
          The Warden's room has no Rest and no climb, so no eval reads hit points there (C5/07 EV-05, EV-11),
          and the mockup tab draws no list. */}
      {tower.view === "trap" || tower.view === "battle" || tower.view === "warden" ? null : (
        <div className="bt-tower-group">
          <HitPoints heroes={tower.heroes} />
        </div>
      )}
    </div>
  );
}

/** The Warden's phase-1 painting, shown in their room before the fight (C5/07 EV-14). */
export const WARDEN_PAINTING = "foe.warden~phase-1.webp";

function WardenPainting() {
  const src = packStillImageUrl(WARDEN_PAINTING);
  return (
    <figure
      className="bt-tower-painting"
      data-tower-painting="foe.warden~phase-1"
      aria-hidden="true"
    >
      {/* biome-ignore lint/performance/noImgElement: pack stills are static files on the session host */}
      <img
        src={src}
        alt=""
        onError={() => {
          void reportPageLog({
            level: "error",
            code: FOE_PAINTING,
            message: `The foe painting ${WARDEN_PAINTING} could not be loaded from ${src}.`,
            source: "board",
          });
        }}
      />
    </figure>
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
      {tower.view === "door" || tower.view === "trap" ? (
        <TowerPicture assetId={ROOM_PAINTING} className="bt-tower-room-art" />
      ) : null}
      {tower.view === "warden" ? <WardenPainting /> : null}
      {tower.view === "trap" ? (
        <>
          <div data-tower-line="trap">
            {tower.heroes.map((hero) =>
              hero.lost === null ? null : (
                <p key={hero.heroId} className="bt-caption" data-trap-line={hero.heroId}>
                  {TOWER_COPY.trap(hero.name, hero.lost)}
                </p>
              ),
            )}
          </div>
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
 * room view, both on one parchment card. A battle takes the view half and draws its panel there
 * without a frame of its own (the "Guard battle" mockup tab). The Warden's battle is the exception:
 * the board draws it as a card of its own, and no Tower (C5/08; `CoreStoryBoard.tsx`).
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
      <DialogFrame className="bt-tomb-page">
        <FightTowerMark />
        {halves}
        {state}
      </DialogFrame>
    </section>
  );
}
