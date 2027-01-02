"use client";

import type { StageRoomView, TombScene } from "bloodtower-protocols";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { questItemName } from "../../../engine/views/questItems.ts";
import type { BoardAudio } from "../../lib/audio/boardAudio.ts";
import { levelToGain, readLevels } from "../../lib/audio/levels.ts";
import { packedFileUrl } from "../../lib/audio/packedLine.ts";
import { storyBoardAudio } from "../../lib/audio/storyAudio.tsx";
import { packStillImageUrl } from "../../lib/packAsset.ts";
import { reportPageLog } from "../../lib/pageLog.ts";
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
import { RoomLivePicture } from "./LivePicture.tsx";
import { type RoomPicture, tombRoomOf, useRoomPicture } from "./roomPicture.ts";
import { ScenePainting } from "./ScenePainting.tsx";

const hitPointWords = (count: number): string => `${count} hit point${count === 1 ? "" : "s"}`;

/** Copy table, C4/12 (Loremaster 2026-11-12; the Signet rows Bob, 2026-12-03). Braces are filled in. */
export const TOMB_COPY = {
  title: "The Tomb.",
  rooms: (found: number) => `Rooms found: ${found}.`,
  undead: (advantage: number) => `Undead Advantage: ${advantage}.`,
  /** #1191: the room says how many ways lead on, so the words and the picture agree. */
  corridor: (doors: number) =>
    doors === 0
      ? "A cold corridor. No door leads on."
      : `A cold corridor. ${["One door waits", "Two doors wait", "Three doors wait"][doors - 1]}.`,
  /** What the listen's own sound is, by asset (DEC-618). It can mislead, and never names what waits. */
  heard: {
    "snd.listen-nothing": "You listen at the door. Only the dark, humming.",
    "snd.listen-trap": "You listen at the door. A breath of wind, where no wind should be.",
    "snd.listen-battle": "You listen at the door. Something shifts its weight.",
  },
  trap: "A trap.",
  battle: "Something wakes in the dark.",
  exit: "The Exit is open.",
  chooseWay: "Choose a way",
  direction: { left: "Left", ahead: "Ahead", right: "Right" },
  wall: "wall",
  listen: "Listen",
  listenAgain: "Listen again",
  bold: "Bold",
  guard: "On guard",
  back: "Back to the last fork",
  leave: "Leave",
  /** #1191: what each press costs, in the picker's own words (DEC-492, DEC-587, DEC-497). */
  listenNote: "Listen: a hint of what waits, but then only On guard is left.",
  /** The Quartermaster's Lantern: a corridor listened down keeps Bold (DEC-1040). */
  listenKeptNote: "Listen: a hint of what waits. By the Lantern's light you can still go in Bold.",
  boldNote: "Bold: strike first, but a trap hits in full.",
  guardNote: "On guard: a trap hits softer, but a foe strikes first.",
  backNote: "Back to the last fork, without leaving the Tomb.",
  leaveNote: "Back to the road. The rooms you found stay found.",
  listenLine: "You listen down the corridor.",
  pitTitle: "Who takes the fall?",
  /** The loss is what this stance really costs: on guard halves it (DEC-607). */
  trapLine: {
    pit: (loss: number) =>
      `The floor gives way. Choose one hero to take the fall and lose ${hitPointWords(loss)}.`,
    "falling-rocks": (loss: number) =>
      `Stones crash from the ceiling. Every hero loses ${hitPointWords(loss)}.`,
  },
  exitTitle: "The Exit",
  auto: "Moves on by itself.",
  seeBoard: "See the Story board.",
  signet: "On one bony hand is a ring with the same crest: the Warden's Signet.",
  signetTitle: "Who takes the Signet?",
  itemTitle: (name: string | null) => `Who takes ${name?.replace(/^The /, "the ") ?? "it"}?`,
  /** The won Cache's skull (DEC-1040). "Too many" is the TV's own word for a skull that goes back. */
  skullQuestion: (building: string, aside: number) =>
    aside === 0 ? `Is there a skull on ${building}?` : `Is there another skull on ${building}?`,
  skullAside: (aside: number) =>
    aside === 0
      ? null
      : aside === 1
        ? "1 skull is one too many and goes back to the reserve. Leave it out."
        : `${aside} skulls are too many and go back to the reserve. Leave them out.`,
  skullAnswer: "Answer on the iPad.",
  yes: "Yes",
  no: "No",
  /** The headings the approved mockup draws over the screens' parts (EV-05). */
  label: "The Tomb",
  trapLabel: "Trap",
  mapLabel: "Rooms found",
  entrance: "Entrance",
  room: (number: number) => `Room ${number}`,
  exitCell: "Exit",
  hitPoints: (hp: { hp: number; max: number } | null) => (hp ? `${hp.hp}/${hp.max} HP` : null),
} as const;

type TombWords = { title: string; exit: string; descent?: string; threshold?: string };

/**
 * The Tomb's words: the pack's own (DEC-1043), which the game keeps in its save, else the game's. The
 * title starts the line along the foot, so it always ends as a sentence.
 */
export const tombWords = ({ skin }: Pick<TombScene, "skin">): TombWords => ({
  title: skin?.title ? skin.title.replace(/(?<![.!?…])$/, ".") : TOMB_COPY.title,
  exit: skin?.exit ?? TOMB_COPY.exit,
  ...(skin?.descent ? { descent: skin.descent } : {}),
  ...(skin?.threshold ? { threshold: skin.threshold } : {}),
});

/** The line under the item the guardian leaves. Only the Signet has one of the game's own. */
export const tombItemLine = (tomb: Pick<TombScene, "skin" | "signet">): string | undefined =>
  tomb.skin?.item ?? (tomb.signet?.item === "signet" ? TOMB_COPY.signet : undefined);

/** Visual testing (#867): the view half's states (TOMB_VIEWS in the protocol). */
export const TOMB_VISUAL_STATES = [
  "corridors",
  "threshold",
  "trap",
  "battle",
  "signet",
  "skull",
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

/** The doorway out, lit for the Exit and dark behind the Signet. */
const EXIT_PAINTING = "painting.keep-crypt~ahead-corridor.webp";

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

type Heard = NonNullable<TombScene["heard"]>;

/** Where each door stands in the room, for the ears: left, ahead, right. */
export const LISTEN_PAN: Record<Heard["direction"], number> = { left: -0.6, ahead: 0, right: 0.6 };
/** The board drops a cue its audio context wakes too late for (400 ms): by now it was refused. */
export const LISTEN_WAKE_MS = 500;
/** How long an awake board has to fetch and decode a clue. */
export const LISTEN_START_MS = 2_000;
/** How long past its own length a clue may go without saying it ended. */
const LISTEN_END_GRACE_MS = 1_000;

/** Starts one clue on `context`, panned toward its door where the browser can pan. */
export const scheduleListen = (
  context: BaseAudioContext,
  out: AudioNode,
  sound: AudioBuffer,
  direction: Heard["direction"],
  volume: number,
): AudioBufferSourceNode => {
  const source = context.createBufferSource();
  source.buffer = sound;
  const gain = context.createGain();
  gain.gain.value = volume;
  source.connect(gain);
  if (typeof context.createStereoPanner === "function") {
    const panner = context.createStereoPanner();
    panner.pan.value = LISTEN_PAN[direction];
    gain.connect(panner);
    panner.connect(out);
  } else {
    gain.connect(out);
  }
  source.start();
  return source;
};

/**
 * Plays one clue on the TV. `done` runs once: when the clue has been heard, at once on a muted
 * board, or when it cannot be played (logged, decision 0003). `started` runs when its sound starts.
 * The returned function stops the clue and drops both.
 */
export const playListen = (
  heard: Heard,
  volume: number,
  done: () => void,
  audio: Pick<BoardAudio, "playCue">,
  started: () => void = () => undefined,
): (() => void) => {
  if (volume === 0) {
    done();
    return () => undefined;
  }
  let source: AudioBufferSourceNode | undefined;
  let over = false;
  let timer: ReturnType<typeof setTimeout>;
  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    done();
  };
  const fail = (error: unknown) => {
    if (over) return;
    finish();
    const detail = error instanceof Error ? error.message : String(error);
    void reportPageLog({
      level: "error",
      code: TOMB_SOUND,
      message: `The listen sound did not play: ${detail}`,
      source: "board",
    });
  };
  const giveUp = (after: number, why: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => fail(new Error(why)), after);
  };
  giveUp(LISTEN_WAKE_MS, "The browser refused playback: its audio did not wake.");
  const url = packedFileUrl("base", heard.sound);
  const load = (context: AudioContext, out: AudioNode) => {
    if (over) return;
    giveUp(LISTEN_START_MS, "The sound was not ready in time.");
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`${url} answered ${response.status}`);
        return response.arrayBuffer();
      })
      .then((bytes) => context.decodeAudioData(bytes))
      .then((sound) => {
        if (over) return;
        clearTimeout(timer);
        source = scheduleListen(context, out, sound, heard.direction, volume);
        source.onended = finish;
        timer = setTimeout(finish, sound.duration * 1000 + LISTEN_END_GRACE_MS);
        started();
      })
      .catch(fail);
  };
  // A rejected start is logged by the board's audio: the caption only has to stop waiting.
  const played = audio.playCue(load, finish);
  if (!played) fail(new Error("This browser has no audio."));
  return () => {
    over = true;
    clearTimeout(timer);
    source?.stop();
  };
};

/**
 * DEC-586, DEC-618: a listen plays the room kind's sound on the board's speakers, once, toward its
 * door. A page that loads with a listen already made (a reload, a Continue) stays quiet and shows
 * its captions. A listen at another door leaves this one's clue playing. Returns the doors whose new
 * captions still wait for their sound. `data-cue-asks` counts the listens the page asked a sound for,
 * `data-cue-plays` the sounds that started.
 */
function useListenCue(tomb: TombScene) {
  const { heard } = tomb;
  const serial = heard?.serial ?? null;
  const room = tomb.exit.current ? "exit" : String(tomb.rooms.find((row) => row.current)?.number);
  const [settled, setSettled] = useState<ReadonlySet<number>>(new Set());
  const seen = useRef(serial);
  const plays = useRef(0);
  const asks = useRef(0);
  const mark = useRef<HTMLSpanElement>(null);
  const stops = useRef(new Map<Heard["direction"], () => void>());
  /** This room's captions: the doors shown already, and the listen each other door waits for. */
  const doors = useRef({
    room,
    serial,
    shown: new Set<Heard["direction"]>(),
    pending: new Map<Heard["direction"], number>(),
  });
  if (doors.current.room !== room) {
    doors.current = { room, serial, shown: new Set(), pending: new Map() };
  }
  const state = doors.current;
  // Held from the render that first sees the listen, so its caption never flashes early.
  if (heard && heard.serial !== state.serial) {
    state.serial = heard.serial;
    // Hearing a shown caption again does not take it away.
    if (!state.shown.has(heard.direction)) state.pending.set(heard.direction, heard.serial);
  }
  const waiting = new Set(
    [...state.pending].filter(([, listen]) => !settled.has(listen)).map(([door]) => door),
  );
  useEffect(() => {
    for (const corridor of tomb.corridors) {
      if (corridor.heard && !waiting.has(corridor.direction)) state.shown.add(corridor.direction);
    }
  });
  // Leaving the room, or the Tomb leaving the screen, stops every clue.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the room is what ends them.
  useEffect(
    () => () => {
      for (const stop of stops.current.values()) stop();
      stops.current.clear();
    },
    [room],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: one listen sounds once, at the level it was made at.
  useEffect(() => {
    const previous = seen.current;
    seen.current = serial;
    if (!heard || previous === serial) return;
    const levels = readLevels(window.localStorage);
    const audio = storyBoardAudio(levels);
    const volume = audio.isMuted ? 0 : levelToGain(levels.voice);
    stops.current.get(heard.direction)?.();
    asks.current += 1;
    mark.current?.setAttribute("data-cue-asks", String(asks.current));
    const stop = playListen(
      heard,
      volume,
      () => setSettled((done) => new Set(done).add(heard.serial)),
      audio,
      () => {
        plays.current += 1;
        mark.current?.setAttribute("data-cue-plays", String(plays.current));
      },
    );
    stops.current.set(heard.direction, stop);
  }, [serial]);
  const cue = (
    <span
      ref={mark}
      hidden
      data-tomb-cue={heard?.sound ?? ""}
      data-cue-asks="0"
      data-cue-plays="0"
    />
  );
  return { cue, waiting };
}

const SIDES = ["north", "east", "south", "west"] as const;
type Side = (typeof SIDES)[number];
const BESIDE: Record<Side, { x: number; y: number }> = {
  north: { x: 0, y: -1 },
  east: { x: 1, y: 0 },
  south: { x: 0, y: 1 },
  west: { x: -1, y: 0 },
};
const TURN = { left: 3, ahead: 0, right: 1 } as const;

/**
 * The way the party faces: the way they came in, since left, ahead and right count from there
 * (DEC-584). Each room is entered by one door, so the room that opens on this one says it. The
 * entrance is entered from outside the plan, and there the open corridors say it. Null when neither
 * does, and then the plan shows no arrow.
 */
export const tombFacing = (tomb: Pick<TombScene, "rooms" | "exit" | "corridors">): Side | null => {
  const room = tomb.rooms.find((row) => row.current);
  const here = room ?? (tomb.exit.current ? tomb.exit : undefined);
  if (!here) return null;
  for (const from of tomb.rooms) {
    const side = from.doors.find(
      (door) => from.x + BESIDE[door].x === here.x && from.y + BESIDE[door].y === here.y,
    );
    if (side) return side;
  }
  const open = tomb.corridors.filter((corridor) => corridor.open);
  if (!room || open.length === 0) return null;
  const fits = SIDES.filter((facing, at) => {
    const behind = { x: here.x - BESIDE[facing].x, y: here.y - BESIDE[facing].y };
    const outside = behind.x < 0 || behind.y < 0 || behind.x >= GRID || behind.y >= GRID;
    const ways = open.map(({ direction }) => SIDES[(at + TURN[direction]) % SIDES.length]);
    return (
      outside &&
      ways.length === room.doors.length &&
      room.doors.every((door) => ways.includes(door))
    );
  });
  return fits.length === 1 ? (fits[0] ?? null) : null;
};

/**
 * DEC-583, DEC-603: the 4×4 floor plan beside the room, north up: found rooms, the current one
 * glowing with an arrow the way the party faces, doorways, the Exit. A room not yet found is not
 * drawn, not even as an empty cell.
 */
function TombMap({ tomb }: { tomb: TombScene }) {
  const facing = tombFacing(tomb);
  return (
    <section className="bt-tomb-map" data-tomb-map="" aria-label={TOMB_COPY.mapLabel}>
      <p className="bt-tomb-map__title">{TOMB_COPY.mapLabel}</p>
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
                data-facing={room.current ? (facing ?? undefined) : undefined}
              >
                <span className="bt-visually-hidden">
                  {room.number === 1 ? TOMB_COPY.entrance : TOMB_COPY.room(room.number)}
                </span>
                <span aria-hidden="true">{room.number}</span>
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
              data-facing={tomb.exit.current ? (facing ?? undefined) : undefined}
            >
              {TOMB_COPY.exitCell}
            </div>
          ) : (
            <div key={key} className="bt-tomb-cell" data-cell={key} aria-hidden="true" />
          );
        })}
      </div>
    </section>
  );
}

/**
 * DEC-584: the wall in front of the party in its three parts, all in view at once (#1191), so the
 * table can point at a door and argue. An open way is lit from beyond and carries its name; a wall
 * stays dark. The one the party listened down is marked.
 */
function Corridors({ tomb }: { tomb: TombScene }) {
  return (
    <div className="bt-tomb-bays" data-tomb-bays="">
      {tomb.corridors.map((corridor) => (
        <div
          key={corridor.direction}
          className="bt-tomb-bay"
          data-bay={corridor.direction}
          data-bay-open={corridor.open ? "" : undefined}
          data-bay-heard={tomb.heard?.direction === corridor.direction ? "" : undefined}
        >
          <TombPicture
            assetId={`painting.keep-crypt~${corridor.direction}-${corridor.open ? "corridor" : "wall"}`}
          />
          {corridor.open ? (
            <p className="bt-tomb-bay__name">{TOMB_COPY.direction[corridor.direction]}</p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Trap({ trap, live }: { trap: NonNullable<TombScene["trap"]>; live: ReactNode }) {
  return (
    <>
      {live ?? <TombPicture assetId={`painting.trap-${trap.kind}`} className="bt-tomb-still" />}
      <div className="bt-tomb-words">
        <p className="bt-tomb-shout" data-tomb-line="trap">
          {TOMB_COPY.trap}
        </p>
        <p data-tomb-line="trap-result">{TOMB_COPY.trapLine[trap.kind](trap.loss)}</p>
        <ul className="bt-list bt-tomb-party">
          {trap.heroes.map((hero) => (
            <li key={hero.heroId} data-trap-hero={hero.heroId}>
              <span className="bt-row__title">{hero.name}</span>{" "}
              <span data-hp={hero.hp ? `${hero.hp.hp}/${hero.hp.max}` : "unavailable"}>
                {TOMB_COPY.hitPoints(hero.hp) ?? "unavailable"}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

/** The way down is told while the first room is the only one found, a return before that included. */
const descentLine = (tomb: TombScene): string | undefined =>
  tomb.roomsFound === 1 && !tomb.heard && !tomb.corridors.some((corridor) => corridor.heard)
    ? tombWords(tomb).descent
    : undefined;

/** What was heard at each door, under that door's third of the view, until the party moves on. */
function HeardCaptions({
  tomb,
  waiting,
}: {
  tomb: TombScene;
  waiting: ReadonlySet<Heard["direction"]>;
}) {
  const heard = tomb.corridors.flatMap((corridor, at) =>
    corridor.heard && !waiting.has(corridor.direction)
      ? [{ direction: corridor.direction, sound: corridor.heard, column: at + 1 }]
      : [],
  );
  if (heard.length === 0) return null;
  return (
    <div
      className="bt-tomb-words"
      role="status"
      // One column over each door, and no panel of its own behind a door nothing was heard at.
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
        left: 0,
        right: 0,
        padding: 0,
        background: "none",
      }}
    >
      {heard.map((row) => (
        <p
          key={row.direction}
          data-tomb-line="listen-hint"
          data-heard-door={row.direction}
          style={{
            gridColumn: row.column,
            gridRow: 1,
            alignSelf: "stretch",
            margin: "0 calc(12 * var(--u))",
            padding: "calc(8 * var(--u)) calc(12 * var(--u))",
            background: "rgb(11 8 6 / 0.72)",
          }}
        >
          {TOMB_COPY.heard[row.sound]}
        </p>
      ))}
    </div>
  );
}

/** What the room in front of the group shows (DEC-584, DEC-592), filling the frame. */
function TombView({
  tomb,
  picture,
  battle,
  waiting,
}: {
  tomb: TombScene;
  /** The doors whose captions still wait for their sound. */
  waiting: ReadonlySet<Heard["direction"]>;
  /** The room's own beat, when the story has one. Its stills show without it. */
  picture: RoomPicture | null;
  battle: ReactNode;
}) {
  const live = picture ? (
    <RoomLivePicture
      picture={picture}
      under={<ScenePainting file={picture.still} code={TOMB_PICTURE} still />}
    />
  ) : null;
  const descent = tomb.view === "corridors" ? descentLine(tomb) : undefined;
  return (
    <div
      className="bt-tomb-view"
      data-view={tomb.view}
      data-room-beat={picture?.beat}
      data-descent={descent === undefined ? undefined : ""}
    >
      {tomb.view === "corridors" ? (
        <>
          {live}
          <Corridors tomb={tomb} />
          <HeardCaptions tomb={tomb} waiting={waiting} />
          {tomb.discovery ? (
            <div className="bt-tomb-discovery" role="status">
              <p data-tomb-line="discovery">{tomb.discovery}</p>
            </div>
          ) : null}
          {descent ? (
            <div className="bt-tomb-words" role="status">
              <p data-tomb-line="descent">{descent}</p>
            </div>
          ) : null}
        </>
      ) : null}
      {tomb.view === "threshold" ? (
        <>
          {live ?? <TombPicture assetId="painting.keep-sealed-door" className="bt-tomb-still" />}
          {tombWords(tomb).threshold ? (
            <div className="bt-tomb-words" role="status">
              <p data-tomb-line="threshold">{tombWords(tomb).threshold}</p>
            </div>
          ) : null}
        </>
      ) : null}
      {tomb.view === "trap" && tomb.trap ? <Trap trap={tomb.trap} live={live} /> : null}
      {/* The foe comes out of the crypt's own dark, not out of the country it is painted in. The
          battle draws the room's beat itself, since the foe stands in it (`FoePanel.tsx`). */}
      {tomb.view === "battle" ? (
        <>
          <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="crypt" />
          {battle}
        </>
      ) : null}
      {tomb.view === "signet" && tomb.signet ? (
        <>
          {live ?? <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="dark" />}
          <div className="bt-tomb-words" data-signet-reveal="" role="status">
            <TombPicture assetId={`item.${tomb.signet.item}`} className="bt-tomb-item" />
            <p className="bt-tomb-shout" data-reveal-item={tomb.signet.item}>
              {questItemName(tomb.signet.item)}
            </p>
            {tombItemLine(tomb) ? <p data-tomb-line="signet">{tombItemLine(tomb)}</p> : null}
          </div>
        </>
      ) : null}
      {tomb.view === "skull" && tomb.skull ? (
        <>
          {live ?? <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="dark" />}
          <div className="bt-tomb-words" role="status">
            {TOMB_COPY.skullAside(tomb.skull.aside) ? (
              <p data-tomb-line="skull-aside">{TOMB_COPY.skullAside(tomb.skull.aside)}</p>
            ) : null}
            <p className="bt-tomb-shout" data-tomb-line="skull">
              {TOMB_COPY.skullQuestion(tomb.skull.building, tomb.skull.aside)}
            </p>
            <p data-tomb-line="skull-answer">{TOMB_COPY.skullAnswer}</p>
          </div>
        </>
      ) : null}
      {tomb.view === "exit" ? (
        <>
          {live ?? <ScenePainting file={EXIT_PAINTING} code={TOMB_PICTURE} grade="daylight" />}
          <div className="bt-tomb-words">
            <p className="bt-tomb-shout" data-tomb-line="exit">
              {tombWords(tomb).exit}
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** One line along the foot: rooms found, the Advantage and, in a corridor, the room. */
function TombState({ tomb }: { tomb: TombScene }) {
  return (
    <p className="bt-tomb-state">
      <span data-tomb-line="title">
        {tombWords(tomb).title}{" "}
        <span className="bt-tomb-rooms">{TOMB_COPY.rooms(tomb.roomsFound)}</span>
      </span>{" "}
      <span
        className={tomb.advantage === 0 ? "bt-visually-hidden" : undefined}
        data-undead-advantage={tomb.advantage}
      >
        {TOMB_COPY.undead(tomb.advantage)}
      </span>
      {tomb.view === "corridors" ? (
        <>
          {" "}
          <span data-tomb-line="corridor">
            {TOMB_COPY.corridor(tomb.corridors.filter((corridor) => corridor.open).length)}
          </span>
        </>
      ) : null}
      {tomb.view === "battle" ? (
        <>
          {" "}
          <span data-tomb-line="battle">{TOMB_COPY.battle}</span>
        </>
      ) : null}
    </p>
  );
}

/**
 * The Tomb on the TV (C4/12, #1191, #1409): its floor plan on the left and the room the party stands
 * in on the right. The plan stays through every view, a trap and a battle too, so nobody loses their
 * place (DEC-583, DEC-592). Display only: every choice is on the iPads.
 */
export function TombBoard({
  tomb,
  room = null,
  battle,
}: {
  tomb: TombScene;
  /** The host's room. It shows only in the view it belongs to. */
  room?: StageRoomView | null | undefined;
  battle: ReactNode;
}) {
  const picture = useRoomPicture(tombRoomOf(tomb, room));
  const { cue, waiting } = useListenCue(tomb);
  return (
    <section
      {...screenMark(TOMB_SCREEN, tomb.view, {
        questId: tomb.questId,
        roomsFound: tomb.roomsFound,
        trap: tomb.trap?.kind,
        heard: tomb.heard?.sound,
      })}
      className="bt-crypt"
      data-tomb={tomb.questId}
      data-tomb-state={tomb.view}
      data-trap-line={tomb.trap?.wait?.lineId ?? undefined}
    >
      {cue}
      <TombMap tomb={tomb} />
      <TombView tomb={tomb} picture={picture} battle={battle} waiting={waiting} />
      <TombState tomb={tomb} />
    </section>
  );
}
