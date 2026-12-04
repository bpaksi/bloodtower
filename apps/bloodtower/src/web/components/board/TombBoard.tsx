"use client";

import type { TombScene } from "bloodtower-protocols";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { questItemName } from "../../../engine/views/questItems.ts";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { FightTowerMark } from "../device/TowerMark.tsx";
import { DialogFrame } from "./DialogFrame";

/** Copy table, C4/12 (Loremaster 2026-11-12; the Signet rows Bob, 2026-12-03). Braces are filled in. */
export const TOMB_COPY = {
  title: (found: number) => `The Tomb. Rooms found: ${found}.`,
  undead: (advantage: number) => `Undead Advantage: ${advantage}.`,
  corridor: "A cold corridor. Three doors wait.",
  listenHint: "You hear something behind the door.",
  trap: "A trap.",
  battle: "Something wakes in the dark.",
  exit: "The Exit is open.",
  chooseWay: "Choose a way",
  direction: { left: "Left", ahead: "Ahead", right: "Right" },
  wall: "wall",
  listen: "Listen",
  bold: "Bold",
  guard: "On guard",
  leave: "Leave",
  listenLine: "You listen down the corridor.",
  pitTitle: "Who takes the fall?",
  trapLine: {
    pit: "The floor gives way. Choose one hero to take the fall and lose 4 hit points.",
    "falling-rocks": "Stones crash from the ceiling. Every hero loses 2 hit points.",
  },
  exitTitle: "The Exit",
  auto: "Moves on by itself.",
  seeBoard: "See the Story board.",
  signet: "On one bony hand is a ring with the same crest: the Warden's Signet.",
  signetTitle: "Who takes the Signet?",
  /** The headings the approved mockup draws over the screens' parts (EV-05). */
  label: "The Tomb",
  trapLabel: "Trap",
  mapLabel: "Map, 4×4",
  viewLabel: "View",
  entrance: "Entrance",
  room: (number: number) => `Room ${number}`,
  exitCell: "Exit",
  hitPoints: (hp: { hp: number; max: number } | null) => (hp ? `${hp.hp}/${hp.max} HP` : null),
} as const;

type TombWords = { title: (found: number) => string; exit: string };

/** A pack's own words for its Tomb, by quest id (Copy rows `pack.board.*`). */
const SKINS: Record<string, TombWords> = {
  barrow: {
    title: (found) => `The barrow. Rooms found: ${found}.`,
    exit: "The way out is open.",
  },
};

export const tombWords = (questId: string): TombWords => SKINS[questId] ?? TOMB_COPY;

/** Visual testing (#867): the view half's states (TOMB_VIEWS in the protocol). */
export const TOMB_VISUAL_STATES = [
  "corridors",
  "threshold",
  "trap",
  "battle",
  "signet",
  "exit",
] as const;
export const TOMB_SCREEN = defineScreen({
  screen: "c4.12-tomb",
  role: "storyboard",
  variants: TOMB_VISUAL_STATES,
  source: "apps/bloodtower/src/web/components/board/TombBoard.tsx",
  mockupRef: "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html",
});

/** A Tomb painting or item picture could not be loaded. Logged and toasted (decision 0003). */
export const TOMB_PICTURE = "tomb-picture";
/** A listen sound the board could not play. */
export const TOMB_SOUND = "tomb-listen-sound";

const GRID = 4;
const CELLS = Array.from({ length: GRID * GRID }, (_, index) => ({
  x: index % GRID,
  y: Math.floor(index / GRID),
}));

function TombPicture({ assetId, className }: { assetId: string; className?: string }) {
  const [failed, setFailed] = useState<string | undefined>();
  const src = packStillImageUrl(`${assetId}.webp`);
  if (failed === assetId) {
    return <p data-tomb-placeholder="">PLACEHOLDER: {assetId} did not load</p>;
  }
  return (
    // biome-ignore lint/performance/noImgElement: pack art is a static file on the session host
    <img
      className={className}
      data-tomb-art={assetId}
      src={src}
      alt=""
      onError={() => {
        setFailed(assetId);
        void reportPageLog({
          level: "error",
          code: TOMB_PICTURE,
          message: `The picture ${assetId} could not be loaded from ${src}. The placeholder shows.`,
          source: "board",
        });
      }}
    />
  );
}

/**
 * DEC-586, DEC-618: a listen plays the room kind's sound on the board's speakers, once. A page that
 * loads with a listen already made (a reload, a Continue) stays quiet. `data-cue-plays` counts.
 */
function ListenSound({ heard }: { heard: TombScene["heard"] }) {
  const seen = useRef<number | null | undefined>(undefined);
  const plays = useRef(0);
  const audio = useRef<HTMLAudioElement>(null);
  const serial = heard?.serial ?? null;
  useEffect(() => {
    const previous = seen.current;
    seen.current = serial;
    if (previous === undefined || serial === null || previous === serial) return;
    const node = audio.current;
    if (!node) return;
    plays.current += 1;
    node.setAttribute("data-cue-plays", String(plays.current));
    node.currentTime = 0;
    node.play().catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      void reportPageLog({
        level: "error",
        code: TOMB_SOUND,
        message: `The listen sound did not play: ${detail}`,
        source: "board",
      });
    });
  }, [serial]);
  return (
    // biome-ignore lint/a11y/useMediaCaption: a one-shot sound cue has no speech to caption
    <audio
      ref={audio}
      data-tomb-cue={heard?.sound ?? ""}
      data-cue-plays="0"
      preload="none"
      src={heard ? packedFileUrl("base", heard.sound) : undefined}
    />
  );
}

/** DEC-583, DEC-603: the 4×4 floor plan: found rooms, the current one glowing, doorways, the Exit. */
function TombMap({ tomb }: { tomb: TombScene }) {
  return (
    <div className="bt-tomb-map" data-tomb-map="">
      <div className="bt-tomb-grid">
        {CELLS.map(({ x, y }) => {
          const room = tomb.rooms.find((row) => row.x === x && row.y === y);
          const exit = tomb.exit.x === x && tomb.exit.y === y;
          const key = `${x}-${y}`;
          if (room) {
            return (
              <div
                key={key}
                className="bt-tomb-cell bt-tomb-room"
                data-cell={key}
                data-room={room.number}
                data-current={room.current ? "" : undefined}
                data-doors={room.doors.join(" ")}
              >
                {room.number === 1 ? TOMB_COPY.entrance : TOMB_COPY.room(room.number)}
              </div>
            );
          }
          return exit ? (
            <div
              key={key}
              className="bt-tomb-cell bt-tomb-room"
              data-cell={key}
              data-exit=""
              data-current={tomb.exit.current ? "" : undefined}
            >
              {TOMB_COPY.exitCell}
            </div>
          ) : (
            <div key={key} className="bt-tomb-cell" data-cell={key} aria-hidden="true" />
          );
        })}
      </div>
    </div>
  );
}

/** DEC-584, DEC-585: one wide room of three sections, corridor or wall, that the view pans across. */
function Corridors({ tomb }: { tomb: TombScene }) {
  return (
    <div className="bt-tomb-pan" data-tomb-pan="">
      <div className="bt-tomb-pan__strip">
        {tomb.corridors.map((corridor) => (
          <TombPicture
            key={corridor.direction}
            assetId={`painting.keep-crypt~${corridor.direction}-${corridor.open ? "corridor" : "wall"}`}
          />
        ))}
      </div>
    </div>
  );
}

function Trap({ trap }: { trap: NonNullable<TombScene["trap"]> }) {
  return (
    <>
      <TombPicture assetId={`painting.trap-${trap.kind}`} className="bt-tomb-still" />
      <p className="bt-label" data-tomb-line="trap">
        {TOMB_COPY.trap}
      </p>
      <p className="bt-caption" data-tomb-line="trap-result">
        {TOMB_COPY.trapLine[trap.kind]}
      </p>
      <ul className="bt-list">
        {trap.heroes.map((hero) => (
          <li key={hero.heroId} className="bt-row" data-trap-hero={hero.heroId}>
            <div className="bt-row__main">
              <div className="bt-row__title">{hero.name}</div>
              <div data-hp={hero.hp ? `${hero.hp.hp}/${hero.hp.max}` : "unavailable"}>
                {TOMB_COPY.hitPoints(hero.hp) ?? "unavailable"}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The view half: what the room in front of the group shows (DEC-584, DEC-592). */
function TombView({ tomb, battle }: { tomb: TombScene; battle: ReactNode }) {
  return (
    <div className="bt-tomb-view" data-view={tomb.view}>
      {tomb.view === "corridors" ? (
        <>
          <Corridors tomb={tomb} />
          {tomb.heard ? (
            <p className="bt-caption" data-tomb-line="listen-hint">
              {TOMB_COPY.listenHint}
            </p>
          ) : null}
        </>
      ) : null}
      {tomb.view === "threshold" ? (
        <TombPicture assetId="painting.keep-sealed-door" className="bt-tomb-still" />
      ) : null}
      {tomb.view === "trap" && tomb.trap ? <Trap trap={tomb.trap} /> : null}
      {tomb.view === "battle" ? (
        <>
          <p className="bt-caption" data-tomb-line="battle">
            {TOMB_COPY.battle}
          </p>
          {battle}
        </>
      ) : null}
      {tomb.view === "signet" && tomb.signet ? (
        <div data-signet-reveal="" role="status">
          <p className="bt-label" data-reveal-item={tomb.signet.item}>
            {questItemName(tomb.signet.item)}
          </p>
          <TombPicture assetId={`item.${tomb.signet.item}`} className="bt-tomb-item" />
          <p className="bt-caption" data-tomb-line="signet">
            {TOMB_COPY.signet}
          </p>
        </div>
      ) : null}
      {tomb.view === "exit" ? (
        <p className="bt-caption" data-tomb-line="exit">
          {tombWords(tomb.questId).exit}
        </p>
      ) : null}
    </div>
  );
}

/** The state lines under the halves: rooms found, the Advantage and, in a corridor, the room. */
function TombState({ tomb }: { tomb: TombScene }) {
  return (
    <p className="bt-caption bt-tomb-state">
      <span data-tomb-line="title">{tombWords(tomb.questId).title(tomb.roomsFound)}</span>{" "}
      <span data-undead-advantage={tomb.advantage}>{TOMB_COPY.undead(tomb.advantage)}</span>
      {tomb.view === "corridors" ? (
        <>
          {" "}
          <span data-tomb-line="corridor">{TOMB_COPY.corridor}</span>
        </>
      ) : null}
    </p>
  );
}

/**
 * The Tomb on the Story board (C4/12): the map and the view, always side by side (DEC-583), on the
 * board's framed page. A battle takes the view half (DEC-592) and keeps the dark board its panel is
 * drawn for (C4/09). Display only: every choice is on the iPads.
 */
export function TombBoard({ tomb, battle }: { tomb: TombScene; battle: ReactNode }) {
  const halves = (
    <div className="bt-tomb-halves">
      <div className="bt-tomb-half">
        <p className="bt-label">{TOMB_COPY.mapLabel}</p>
        <TombMap tomb={tomb} />
      </div>
      <div className="bt-tomb-half">
        <p className="bt-label">{TOMB_COPY.viewLabel}</p>
        <TombView tomb={tomb} battle={battle} />
      </div>
    </div>
  );
  return (
    <section
      {...screenMark(TOMB_SCREEN, tomb.view, {
        questId: tomb.questId,
        roomsFound: tomb.roomsFound,
        trap: tomb.trap?.kind,
        heard: tomb.heard?.sound,
      })}
      className="bt-tomb"
      data-tomb={tomb.questId}
      data-tomb-state={tomb.view}
      data-trap-line={tomb.trap?.wait?.lineId ?? undefined}
    >
      <ListenSound heard={tomb.heard} />
      {tomb.view === "battle" ? (
        <>
          {halves}
          <TombState tomb={tomb} />
        </>
      ) : (
        <DialogFrame className="bt-tomb-page">
          <FightTowerMark />
          {halves}
          <TombState tomb={tomb} />
        </DialogFrame>
      )}
    </section>
  );
}
