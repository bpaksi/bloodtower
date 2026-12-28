"use client";

import type { StageRoomView, TOWER_VIEWS, TowerScene } from "bloodtower-protocols";
import { type ReactNode, useMemo, useState } from "react";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { HeroIcon } from "../HeroIcon.tsx";
import { DialogFrame } from "./DialogFrame";
import { FOE_PAINTING, wardenPaintingFile } from "./FoePanel.tsx";
import { atmosphereLibrary, LivePicture, RoomLivePicture } from "./LivePicture.tsx";
import { type RoomPicture, towerRoomOf, useRoomPicture } from "./roomPicture.ts";
import { ScenePainting } from "./ScenePainting.tsx";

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

/** What a room shows while the story has no beat for it: the Tower, darker the lower they stand. */
const ROOM_PAINTING = "painting.ch3-the-tower.webp";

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
      {/* The trap's view and a battle's panel list the heroes with their hit points, so they show once. */}
      {tower.view === "trap" || tower.view === "battle" ? null : (
        <div className="bt-tower-group">
          <HitPoints heroes={tower.heroes} />
        </div>
      )}
    </div>
  );
}

/** The Warden's phase-1 painting, shown in their room before the fight (C5/07 EV-14). */
export const WARDEN_PAINTING = wardenPaintingFile(1);

/** The Warden before the fight: his arrival's own beat, or his painting with mist and sparks. */
function WardenPainting({ picture }: { picture: RoomPicture | null }) {
  const library = useMemo(() => atmosphereLibrary(packStillImageUrl(WARDEN_PAINTING), true), []);
  const headOf = useMemo(() => [packStillImageUrl(WARDEN_PAINTING)], []);
  const painting = <ScenePainting file={WARDEN_PAINTING} code={FOE_PAINTING} />;
  return (
    <figure
      className="bt-tower-painting"
      data-tower-painting="foe.warden~phase-1"
      aria-hidden="true"
    >
      {picture ? (
        <RoomLivePicture
          picture={picture}
          head
          under={<ScenePainting file={picture.still} code={TOWER_PICTURE} still />}
          fallback={painting}
        />
      ) : (
        <LivePicture
          id="warden-arrival"
          playKey="warden"
          library={library}
          beatRef="beat"
          headOf={headOf}
          under={painting}
        />
      )}
    </figure>
  );
}

/** The room in front of the group: the level's own beat for it, or the Tower's still. */
function RoomArt({ tower, picture }: { tower: TowerScene; picture: RoomPicture | null }) {
  return (
    <div className="bt-tower-room-art" data-tower-room={picture ? picture.beat : "still"}>
      {picture ? (
        <RoomLivePicture
          picture={picture}
          under={<ScenePainting file={picture.still} code={TOWER_PICTURE} still />}
        />
      ) : (
        <ScenePainting file={ROOM_PAINTING} code={TOWER_PICTURE} grade={tower.levelName} />
      )}
    </div>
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
function RoomView({
  tower,
  picture,
  battle,
}: {
  tower: TowerScene;
  picture: RoomPicture | null;
  battle: ReactNode;
}) {
  return (
    <div className="bt-tomb-view" data-view={tower.view} data-room-beat={picture?.beat}>
      {tower.view === "door" && tower.roomsFound === 0 ? (
        <Line id="opening">{TOWER_COPY.opening}</Line>
      ) : null}
      {tower.view === "battle" ? null : <RoomArt tower={tower} picture={picture} />}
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
 * without a frame of its own (the "Guard battle" mockup tab). The Warden is the exception: their room
 * takes the whole TV with no floor plan (#1412), and the board draws their battle as a scene of its
 * own, and no Tower (C5/08; `CoreStoryBoard.tsx`).
 * Display only: every choice is on the iPads.
 */
export function TowerBoard({
  tower,
  room = null,
  battle,
}: {
  tower: TowerScene;
  /** The host's room. It shows only in the view and on the level it belongs to. */
  room?: StageRoomView | null | undefined;
  battle: ReactNode;
}) {
  const picture = useRoomPicture(towerRoomOf(tower, room));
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
        <RoomView tower={tower} picture={picture} battle={battle} />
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
      {tower.view === "warden" ? (
        <>
          <WardenPainting picture={picture} />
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
