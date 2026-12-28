"use client";

// The beat desk (DESIGN.md "The beat desk", #1297 to #1299): the beat's words on the left, the TV and
// the timeline in the middle, and one piece on the right. Every panel is docked and keeps its size.
import type { TowerPiece as Cue, SourceAsset, Talk, VisualKind } from "@dark-tower/pack-core";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type Anchor,
  type Authoring,
  type AuthoringOp,
  type BeatOp,
  own,
  type StoredBinding,
} from "../../lib/authoring.ts";
import { type Draft, keptOf, usedPieces } from "../../lib/beat-copy.ts";
import {
  type BeatClip,
  type BeatTimeline,
  clipOf,
  type DialogueClip,
  EFFECT_PARTS,
  type EffectPart,
  LANE_NAMES,
  laneOf,
  PART_NAMES,
  type PictureClip,
  recordedParts,
  refsOfClip,
  rowsOfBeat,
  spanOf,
  spokenWords,
  stateOfClip,
  type TowerLane,
  TRACK_NAMES,
  type Track,
  towerPieceIn,
  type VisualClip,
  wordsOf,
} from "../../lib/beat-timeline.ts";
import {
  assetsOf,
  type BeatCard,
  type BeatGroup,
  type BeatVariant,
  portrayedIn,
  statesOf,
} from "../../lib/beats.ts";
import { timelineHeight } from "../../lib/desk-sizes.ts";
import { endingProblems, nextBeats } from "../../lib/ending.ts";
import { flagsOf, flagWords } from "../../lib/flags.ts";
import {
  foeChoices,
  previewTimeline,
  roomChoices,
  STAND_IN_FOE,
  stillLibrary,
  withStandIns,
} from "../../lib/foe-preview.ts";
import {
  type LinePart,
  NARRATOR,
  partsFit,
  readParts,
  shownWords,
  startingParts,
} from "../../lib/line-parts.ts";
import type { WallGroup } from "../../lib/names.ts";
import { namerOf, problemsOf, STATE_NAMES } from "../../lib/piece-names.ts";
import { pieceId, takeFile, takeUrl } from "../../lib/placed.ts";
import { same } from "../../lib/recovery.ts";
import type { Row } from "../../lib/rows.ts";
import type { Candidate } from "../../lib/server/candidates.ts";
import { lookupIn, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import {
  atomicOf,
  fillMouths,
  linesOver,
  mouthReason,
  talkersOf,
  talkOf,
} from "../../lib/talking.ts";
import {
  addClip,
  addEffect,
  addFoe,
  type Change,
  type EditResult,
  fadeLongBed,
  moveClip,
  needsMask,
  pictureAt,
  picturesOf,
  removeClip,
  removeFoe,
  rowOf,
  setAsset,
  setCue,
  setEffect,
  setFoe,
  setMouth,
  setTransition,
  splitClip,
  transitionMs,
  wholeAt,
} from "../../lib/timeline-edit.ts";
import { cueName, lightsAt } from "../../lib/tower-pieces.ts";
import { soundLength, type TowerSound } from "../../lib/tower-sound.ts";
import { asNotice, call } from "../api.ts";
import { type Part, type Parts, Recovery, useCopy, valuesPart } from "../editors/Recovery.tsx";
import { type Opened, useFollow } from "../opened.ts";
import type { StudioContext } from "../studio-context.ts";
import type { SaveEntry } from "../takes/useTakeActions.ts";
import { canEdit } from "../takes/useTakeActions.ts";
import { useTower } from "../tower/useTower.ts";
import { towerNote, useStageTrouble, useTowerPlay } from "../tower/useTowerPlay.ts";
import { useTowerTry } from "../tower/useTowerTry.ts";
import type { FlagsHere } from "../useFlags.ts";
import { BeatPlayer } from "./BeatPlayer.tsx";
import { BeatWords, type Style, type WordDrafts } from "./BeatWords.tsx";
import { Ending, endingWords } from "./Ending.tsx";
import { type Aim, EffectList, EffectPanel } from "./effects/EffectPanel.tsx";
import { FoePanel } from "./effects/FoePanel.tsx";
import { OnFoe } from "./effects/OnFoe.tsx";
import { OnPicture } from "./effects/OnPicture.tsx";
import { FlagList, flagAt } from "./Flags.tsx";
import { Two } from "./fields.tsx";
import { Grip } from "./Grip.tsx";
import { type Choice, type OnSound, Piece, stackOf, Tabs, type Tool, toolsOf } from "./Piece.tsx";
import { speakersOf } from "./people.ts";
import { type Chosen, Timeline } from "./Timeline.tsx";
import { type LineOf, Make, type Making } from "./tools/Make.tsx";
import { MissingPictures } from "./tools/PictureFolder.tsx";
import { PromptWords } from "./tools/PromptWords.tsx";
import {
  type Chosen as ChosenSound,
  Research,
  type Researched,
  waitingPicks,
} from "./tools/Research.tsx";
import { StackImages } from "./tools/StackImages.tsx";
import { Takes } from "./tools/Takes.tsx";
import {
  MakeMouths,
  MouthNeeds,
  PlaceOnPicture,
  type Placing,
  stripIn,
  TalkPlaces,
} from "./tools/Talking.tsx";
import { usePictures } from "./tools/usePictures.ts";
import { LineVoices } from "./tools/Voices.tsx";
import { FIRST_LIGHTS } from "./tower/TowerLights.tsx";
import { TowerPiece } from "./tower/TowerPiece.tsx";
import { SoundList } from "./tower/TowerSounds.tsx";
import { useTowerSounds } from "./tower/useTowerSounds.ts";
import { useBeat } from "./useBeat.ts";
import { lengthRead, measure } from "./useLengths.ts";
import { usePanels } from "./usePanels.ts";
import { useSight } from "./useSight.ts";
import "./desk.css";
import "./tower/tower.css";
import "./effects/effects.css";
import "./flags.css";

const KIND_OF: Partial<Record<Track, string>> = {
  picture: "image",
  dialogue: "voice",
  ambience: "ambient",
  music: "music",
  effects: "sfx",
};

export type DeskProps = {
  packId: string;
  mode: "base" | "story";
  beat: BeatCard;
  binding: StoredBinding;
  style: Style;
  rows: readonly Row[];
  wall: readonly WallGroup[];
  /** Every beat of the pack, for one to go on to. */
  beats: readonly BeatGroup[];
  /** What was flagged while playing. */
  flags: FlagsHere;
  /** Does another beat draw from the same list? */
  shared: (pool: string) => boolean;
  /** Assets some beat already plays. */
  played: ReadonlySet<string>;
  busy: boolean;
  /** Where each speaker's mouth is. */
  anchors: Readonly<Record<string, Anchor>>;
  wrote: { id: string; rows: readonly Row[] } | null;
  /** Where the header keeps this beat's own buttons. */
  slot: HTMLElement | null;
  /** The piece a link or a list asked for, chosen when the beat opens. */
  start: { variant: number; clip: string } | null;
  /** The T3 conversation, when it is paired with this piece. */
  session: (rowKey: string) => string | undefined;
  /** The pack's row for the chosen piece, for what stands in the header. */
  onPiece: (rowKey: string | null) => void;
  /** The piece whose Details are open, in place of the picture and the timeline. */
  toolRow: string | null;
  children?: ReactNode;
  onDetails: (rowKey: string) => void;
  onTimeline: () => void;
  /** Open another beat of this pack. */
  onBeat: (id: string) => void;
  /** Send an edit. Resolves to what the beat plays then, or false when it was refused. */
  send: (op: BeatOp, opened: unknown) => Promise<{ ref?: string | undefined } | false>;
  /** The copy a refusal was about is gone. */
  settled: () => void;
  onNotice: (notice: { code: string; message: string }) => void;
  ctx: StudioContext;
  opened: Opened;
  authoring: Authoring;
  saveEntry: SaveEntry;
  authoringOp: (op: AuthoringOp) => Promise<boolean>;
  /** Changes when the author drops their words for a newer version of a piece. */
  dropped: number;
};

/** One clear pixel, in place of a hidden image. */
const NOTHING = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** One variant of a beat at a time; another is another desk. */
export function Desk(props: DeskProps) {
  const [index, setIndex] = useState(props.start?.variant ?? 0);
  const { variants } = props.beat;
  const at = Math.min(index, Math.max(0, variants.length - 1));
  return <OpenDesk key={at} {...props} index={at} setIndex={setIndex} />;
}

const inWords = (event: Event): boolean =>
  event.target instanceof HTMLElement &&
  event.target.closest("input:not([type=range]),textarea,select,[contenteditable]") !== null;

function OpenDesk(props: DeskProps & { index: number; setIndex: (index: number) => void }) {
  const { beat, binding, rows, packId, busy, index } = props;
  const assets = useMemo(() => assetsOf(rows), [rows]);
  // An empty list takes its first piece, when it is this beat's own. A shared one, or the base
  // pack's, stays empty for the others, and this beat plays its piece in place of it.
  const listed = beat.variants.length === 0 ? binding.refs[0] : undefined;
  const list = rows.find((item) => item.key === `assets:${listed}`);
  const ownList = list !== undefined && !list.readOnly && !props.shared(list.id);
  const pool = ownList ? list.id : undefined;
  const variant: BeatVariant | undefined =
    beat.variants[index] ?? (listed !== undefined && !ownList ? { ref: listed } : undefined);
  const open = useBeat({
    packId,
    variant,
    pool,
    refs: binding.refs,
    rows,
    assets,
    wrote: props.wrote,
  });
  const { timeline, reading } = open;
  // Picks pasted on another beat are for a piece of this one: open on it.
  const [brought] = useState(() => {
    const waiting = typeof window === "undefined" ? null : waitingPicks();
    const here = waiting?.pack === packId && waiting.beat === beat.id ? waiting.clip : undefined;
    return here !== undefined && clipOf(timeline, here) ? here : undefined;
  });
  const [chosen, setChosen] = useState<Chosen>(() => {
    if (brought) return { id: brought };
    if (props.start?.variant === index && clipOf(timeline, props.start.clip))
      return { id: props.start.clip };
    const first = rowsOfBeat(timeline, open.assets)[0]?.clips[0];
    return first ? { id: first.id } : null;
  });
  const [panel, setPanel] = useState<
    "left" | "layers" | "lines" | "sounds" | "effects" | "ending" | "flags" | null
  >(null);
  const [flag, setFlag] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [at, setAt] = useState(0);
  const [jump, setJump] = useState(0);
  /** Go to a moment, playing or not. */
  const goTo = (ms: number) => {
    setAt(ms);
    setJump((count) => count + 1);
  };
  const [playing, setPlaying] = useState(false);
  /** Stop here when only a part is played. */
  const until = useRef<number | null>(null);
  /** The timeline under a drag, before the button is let go. */
  const [dragged, setDragged] = useState<EditResult | null>(null);
  const [drafts, setDrafts] = useState<WordDrafts>({});
  /** Which of its own tools the dock shows. It stays while the author goes from piece to piece. */
  const [dock, setDock] = useState<"edit" | "research" | "make" | "takes">(
    brought ? "research" : "edit",
  );
  const [researched, setResearched] = useState<Record<string, Researched>>({});
  /** An open sound is being heard over the beat, in place of the chosen bed. */
  /** A mouth being placed on its picture. */
  const [placing, setPlacing] = useState<Placing | null>(null);
  /** The place, the mask or the own picture of an effect, over the painting. */
  const [aim, setAim] = useState<Aim | null>(null);
  /** The foe is being moved on the TV. */
  const [foeAim, setFoeAim] = useState(false);
  /** Who stands on the desk's TV, and in which room. Only for looking: no edit ever reads them. */
  const [foeSeen, setFoeSeen] = useState<string | null>(STAND_IN_FOE);
  const [roomSeen, setRoomSeen] = useState<string | undefined>();
  /** Which picture of an effect the dock's tools work on, for one with both. */
  const [partOf, setPartOf] = useState<Record<string, EffectPart>>({});
  /** Recordings GameFoundry is following now, or why it could not. */
  const [mapping, setMapping] = useState<Record<string, true | string>>({});
  const [under, setUnder] = useState(false);
  const [making, setMaking] = useState<Record<string, Making>>({});
  const [droppedAt, setDroppedAt] = useState(props.dropped);
  if (droppedAt !== props.dropped) {
    setDroppedAt(props.dropped);
    setMaking({});
  }
  const before = useRef(new Map<string, { voice?: string; character?: string; mood?: string }>());

  const shown = dragged && "timeline" in dragged ? dragged.timeline : timeline;
  const stateOfAsset = useMemo(() => statesOf(rows, open.pieces), [rows, open.pieces]);
  /** The picture a mouth is in, with its place there. A character with none shows as a portrait. */
  const placeOf = (item: Extract<BeatClip, { track: "mouth" }>) => {
    const line = clipOf(shown, item.follows);
    if (line?.track !== "dialogue") return undefined;
    const { picture } = reasonOf(line);
    const clip = picture === undefined ? undefined : clipOf(shown, picture);
    if (clip?.track !== "picture") return undefined;
    const talk = talkOf(atomicOf(open.assets, clip.ref), item.character);
    return talk && { clip, talk };
  };
  const there = (id: string) => stateOfAsset(id) !== "missing";
  const reasonOf = (line: DialogueClip) =>
    mouthReason(shown, open.assets, line, {
      name: namer.character,
      there,
      portrayed: portrayedIn(rows, open.assets),
    });
  const stateOf = (clip: BeatClip) => {
    const line = stateOfClip(clip, shown, stateOfAsset);
    if (clip.track !== "mouth") return line;
    const mouths = placeOf(clip)?.talk.mouths;
    const strip = mouths === undefined ? line : stateOfAsset(mouths);
    return [line, strip].includes("missing") ? "missing" : line === "draft" ? line : strip;
  };
  const namer = useMemo(
    () => namerOf({ wall: props.wall, rows, assets: open.assets, pieces: open.pieces }),
    [props.wall, rows, open.assets, open.pieces],
  );
  const problems = useMemo(
    () => problemsOf(shown, open.assets, (clip) => namer.clip(clip, shown)),
    [shown, open.assets, namer],
  );
  /** Images of a stack the author hides to look behind them. The pack knows nothing of it. */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const library = useMemo(() => {
    const all = withStandIns(stageLibraryOf(rows, packId, { assets: open.pieces }));
    return hidden.size === 0
      ? all
      : {
          ...all,
          resolveUrl: (file: string) =>
            hidden.has(file) ? NOTHING : (all.resolveUrl?.(file) ?? file),
        };
  }, [rows, packId, open.pieces, hidden]);
  const media = useMemo(
    () => new Map(rows.flatMap((item) => (item.section === "assets" ? [[item.id, item]] : []))),
    [rows],
  );
  const drawn = variant?.pool === undefined ? undefined : media.get(variant.pool);
  const why = drawn?.readOnly
    ? "It draws from a list in the base pack, which is read-only while a story is open."
    : reading.stuck[0];
  const measuring = reading.unmeasured.length > 0;
  const locked = why !== undefined || measuring;

  const { sizes, resize, zoom } = usePanels();
  const pictures = usePictures(
    packId,
    timeline.clips.flatMap((clip) => (clip.track === "picture" ? [`assets:${clip.ref}`] : [])),
  );

  // Unsaved work outlives the page: the timeline with what it began from, and the words.
  const wordsSaved = { context: binding.context ?? "", style: props.style.text };
  const changedWords = (["context", "style"] as const).filter(
    (name) => drafts[name] !== undefined && drafts[name].trim() !== wordsSaved[name],
  );
  const timelinePart: Part = {
    edits: open.dirty
      ? {
          timeline: {
            was: open.began,
            mine: { draft: open.draft, began: open.began, first: open.first ?? null },
          },
        }
      : {},
    now: () => open.began,
    done: (_, mine) => {
      const kept = keptOf(mine);
      return kept === undefined || (kept.draft !== null && same(kept.draft.timeline, timeline));
    },
    restore: (edits) => {
      const kept = keptOf(edits.timeline?.mine);
      if (kept) open.restore(kept);
    },
    label: () => "the timeline",
  };
  const wordsPart: Part = {
    edits: Object.fromEntries(
      changedWords.map((name) => [name, { was: wordsSaved[name], mine: drafts[name] }]),
    ),
    now: (key) => (key === "context" || key === "style" ? wordsSaved[key] : undefined),
    restore: (edits) =>
      setDrafts(
        Object.fromEntries(Object.entries(edits).map(([key, edit]) => [key, String(edit.mine)])),
      ),
    label: (key) => (key === "context" ? "what happens" : "the style"),
  };
  // What to make, by the piece it is written for.
  const promptOf = (id: string): string => {
    const asset = Object.hasOwn(open.assets, id) ? open.assets[id] : undefined;
    return asset?.type === "atomic" ? (asset.prompt ?? "") : "";
  };
  const wants = Object.fromEntries(
    Object.entries(making).flatMap(([id, { want }]) =>
      want !== undefined && want.trim() !== promptOf(id).trim() ? [[id, want]] : [],
    ),
  );
  const wantsPart = valuesPart<string>(
    wants,
    promptOf,
    (next) =>
      setMaking((now) => ({
        ...now,
        ...Object.fromEntries(
          Object.entries(next).map(([id, want]) => [id, { ...now[id], want: String(want) }]),
        ),
      })),
    { label: () => "what to make" },
  );
  const typed = Object.keys(wants).length > 0;
  useFollow(props.opened, !typed && props.toolRow === null, rows, props.authoring);
  const parts: Parts = { beat: timelinePart, words: wordsPart, make: wantsPart };
  const dirty = open.dirty || changedWords.length > 0 || typed;
  const piece = `${packId} beat ${beat.id} ${index}`;
  const { kept, key: copy } = useCopy(piece, parts, dirty);
  const { settled } = props;
  useLayoutEffect(() => {
    if (!dirty) settled();
  }, [dirty, settled]);
  /** What the words were when the author began to change them. */
  const wordsFrom = useRef<Record<string, string>>({});
  const setWords = (next: WordDrafts) => {
    for (const name of ["context", "style"] as const) {
      if (next[name] === undefined) delete wordsFrom.current[name];
      else wordsFrom.current[name] ??= wordsSaved[name];
    }
    setDrafts(next);
  };

  const lookup = useMemo(() => lookupIn(library), [library]);
  const tower = useTowerPlay({ timeline: shown, lookup, onNotice: props.onNotice });
  const { view: towerView } = useTower();
  const tryOut = useTowerTry(playing);
  useStageTrouble(towerView, props.onNotice);
  const freeze = () => {
    // What the ending goes on to is no part of this beat, so the playhead comes back into it.
    if (view.sight) goTo(Math.min(at, timeline.durationMs));
    view.clear();
    setPlaying(false);
    setUnder(false);
    until.current = null;
  };
  const stop = () => {
    freeze();
    tower.rest();
  };
  const start = (from: number) => {
    tryOut.rest();
    setAim(null);
    setFoeAim(false);
    setPlaying(true);
    tower.begin(from);
  };
  const view = useSight({
    timeline: shown,
    assetOf: (id) => own(open.assets, id),
    play: (from) => {
      until.current = null;
      setUnder(false);
      goTo(from);
      start(from);
    },
    done: (ms) => {
      stop();
      goTo(ms);
    },
    setAt,
    tower,
  });
  const seek = (ms: number) => {
    stop();
    goTo(Math.max(0, Math.min(timeline.durationMs, ms)));
  };
  const play = () => {
    if (playing) return stop();
    until.current = null;
    const from = at >= timeline.durationMs - 50 ? 0 : at;
    // Also when it goes on: after a stall the player can be further than the time it last told.
    goTo(from);
    start(from);
  };
  const hearUnder = (on: boolean) => {
    if (!on) {
      if (under) stop();
      return;
    }
    until.current = null;
    const from = at >= timeline.durationMs - 3000 ? 0 : at;
    goTo(from);
    setUnder(true);
    start(from);
  };
  /** Play around a join, or a movement from its start. */
  const hear = (clip: BeatClip, join: boolean) => {
    const span = spanOf(clip, timeline);
    const long = clip.track === "picture" ? transitionMs(clip) : 0;
    const from = join ? Math.max(0, span.start - 1000) : span.start;
    goTo(from);
    until.current = join ? span.start + long + 1000 : span.end;
    start(from);
  };
  /** The same beat alone in its own window, for a TV. It plays there, and not here as well. */
  const fullScreen = () => {
    stop();
    const query = new URLSearchParams({
      pack: packId,
      beat: beat.id,
      variant: String(index),
      ...(open.dirty ? { copy } : {}),
    });
    if (!window.open(`/play?${query}`, "artdesign-play"))
      props.onNotice({ code: "GF_STAGE", message: "The browser did not open another window." });
  };

  const choose = (next: Chosen) => {
    setPanel(null);
    if (next?.id !== placing?.clip) setPlacing(null);
    if (next?.id !== aim?.clip) setAim(null);
    setFoeAim(false);
    if (next?.foe !== true || next.id !== chosen?.id) setRoomSeen(undefined);
    setSaid("");
    setChosen(next);
    const clip = next && clipOf(timeline, next.id);
    if (!clip) return;
    // Show the moment the piece is about.
    const { start, end } = spanOf(clip, timeline);
    const long = clip.track === "picture" ? transitionMs(clip) : 0;
    if (next.join) seek(start + long / 2);
    else if (
      clip.track === "picture" &&
      // A foe is placed in a picture that is all there, not in one still coming in from black.
      (pictureAt(timeline, at)?.id !== clip.id || (next.foe && at < wholeAt(timeline, clip)))
    )
      seek(wholeAt(timeline, clip));
    else if ((clip.track === "dialogue" || clip.track === "mouth") && (at < start || at >= end))
      seek(start);
  };

  const apply = (result: EditResult, pieces?: Record<string, SourceAsset>, tag?: string) => {
    if ("refused" in result) {
      setSaid(result.refused);
      return;
    }
    if (view.sight) stop();
    const spoken = (all: BeatTimeline) =>
      new Set(all.clips.flatMap((c) => (c.track === "dialogue" ? [`${c.id} ${c.voice}`] : [])));
    const before = spoken(timeline);
    // A line just added, or just voiced, gets its mouth when somebody in the picture says it.
    const added = result.timeline.clips.filter(
      (c) => c.track === "dialogue" && !before.has(`${c.id} ${c.voice}`),
    );
    const filled = fillMouths(
      result.timeline,
      { ...open.assets, ...pieces },
      added.map(({ id }) => id),
    );
    const next: Draft = { timeline: filled, pieces: { ...open.pieces, ...pieces } };
    // Every change of a cue makes another one. Those this step does not play stay with their own steps.
    const played = usedPieces(next);
    next.pieces = Object.fromEntries(
      Object.entries(next.pieces).filter(
        ([id, piece]) =>
          Object.hasOwn(played, id) || piece.type !== "atomic" || piece.kind !== "tower_cue",
      ),
    );
    open.edit(next, tag);
    setSaid(result.said ?? "");
    if (result.select !== undefined) {
      setChosen(
        result.select === null
          ? null
          : {
              id: result.select,
              ...(chosen?.join && chosen.id === result.select ? { join: true } : {}),
              ...(chosen?.foe && chosen.id === result.select ? { foe: true } : {}),
            },
      );
      setPanel(null);
    }
    setAt((now) => Math.min(now, result.timeline.durationMs));
  };

  /** An edit that needs a recording's length. Reading it can take a moment, so it is made on what is there then. */
  const latest = useRef({ timeline, apply });
  latest.current = { timeline, apply };
  const onSound: OnSound = (id, make, pieces) =>
    open.withLength(id, (ms) => latest.current.apply(make(latest.current.timeline, ms), pieces));

  // A piece that got another recording while the desk is open takes its length. It keeps its start.
  const heard = useRef(new Map<string, string | undefined>());
  useEffect(() => {
    let next = timeline;
    let note: string | undefined;
    const played = new Map(
      timeline.clips.flatMap((clip) => {
        const id =
          clip.track === "dialogue"
            ? clip.voice
            : clip.track === "effects" || clip.track === "ambience" || clip.track === "music"
              ? clip.ref
              : undefined;
        return id === undefined ? [] : [[clip.id, id] as const];
      }),
    );
    for (const [clipId, id] of played) {
      const url = open.urlOf(id);
      const before = heard.current;
      if (!before.has(id) || before.get(id) === url || url === undefined) continue;
      const length = open.lengths(id);
      if (length === undefined) return; // Still being read.
      if (length === null || locked || open.draft === null) continue;
      const bed = fadeLongBed(next, clipId, length);
      if (bed !== next) {
        next = bed;
        note ??= "The new recording is longer than its clip, so it fades out.";
        continue;
      }
      const track = clipOf(next, clipId)?.track;
      if (track === "ambience" || track === "music") continue;
      const fitted = setAsset(next, clipId, id, length);
      if (!("timeline" in fitted)) continue;
      const piece = clipOf(next, clipId);
      next = fitted.timeline;
      note =
        fitted.said ??
        note ??
        (piece && `“${namer.clip(piece, next)}” is now as long as its new recording.`);
    }
    for (const id of played.values()) heard.current.set(id, open.urlOf(id));
    if (next !== timeline && !same(next, timeline)) apply({ timeline: next, said: note });
  });

  const change = (
    id: string,
    what: Change,
    to: number,
    how: "drag" | "drop" | "key" | "step",
    scale = 1,
  ) => {
    const snap = how === "drag" || how === "drop" ? { playhead: at, zoom: scale } : undefined;
    const result = moveClip(timeline, id, what, to, snap, open.assets);
    if (how === "drag") {
      stop();
      setDragged(result);
      return;
    }
    setDragged(null);
    apply(result, undefined, how === "drop" ? undefined : `${what} ${id}`);
  };

  /** A piece with nothing in it yet, under an id nobody has. */
  const blank = (
    track: Track,
    words?: string,
    called?: string,
  ): { id: string; asset: SourceAsset } => {
    const kind = KIND_OF[track] ?? "image";
    const stem = `beat.${binding.id}.${called ?? (track === "dialogue" ? "voice" : track)}`;
    // Two windows that both add one never want the same id.
    let id: string;
    do id = `${stem}-${Math.random().toString(36).slice(2, 7)}`;
    while (Object.hasOwn(open.assets, id));
    return {
      id,
      asset: { type: "atomic", kind, ...(words ? { text: words } : {}) } as SourceAsset,
    };
  };

  /**
   * An open sound becomes a new piece of the draft. It fills an empty clip, takes the place of a bed,
   * and stands at the playhead as another effect.
   */
  const placeSound = async (item: BeatClip, sound: ChosenSound) => {
    const { track } = item;
    if (track !== "ambience" && track !== "music" && track !== "effects") return;
    const empty = "ref" in item && stateOf(item) === "missing" ? item.ref : undefined;
    const id =
      empty !== undefined && !media.get(empty)?.readOnly
        ? empty
        : pieceId(binding.id, sound.name, (name) => Object.hasOwn(open.assets, name));
    const take = await call<Candidate>("/api/research", "POST", {
      action: "place",
      pack: packId,
      id,
      art: sound.art,
      file: sound.file,
      member: sound.member,
    });
    const url = takeUrl(packId, id, take.id);
    await measure(url);
    const length = lengthRead(url) ?? undefined;
    const asset = {
      // An empty piece keeps what the story already says about it.
      lore: sound.name,
      ...(empty === id ? open.assets[id] : {}),
      type: "atomic",
      kind: KIND_OF[track] ?? "sfx",
      status: "draft",
      file: takeFile(take),
    } as SourceAsset;
    // It took a while, so it goes on what is there now.
    const { timeline: now, apply: put } = latest.current;
    const there = clipOf(now, item.id);
    const fills = there && (track !== "effects" || stateOf(there) === "missing");
    const result = fills
      ? setAsset(now, item.id, id, length)
      : addClip(now, { track, ref: id, lengthMs: length }, at, { row: rowOf(item) });
    const said = "said" in result ? result.said : undefined;
    put(
      "refused" in result
        ? result
        : {
            ...result,
            timeline: fadeLongBed(result.timeline, result.select ?? item.id, length),
            said: `It is on the timeline as a draft. Save the beat to keep it. ${said ?? ""}`.trim(),
          },
      { [id]: asset },
    );
  };

  /** The story's lines that no beat has yet. */
  const lines = useMemo(
    () =>
      rows.filter(
        (item) =>
          item.section === "assets" &&
          !item.suppressed &&
          item.detail === "caption" &&
          !props.played.has(item.id) &&
          !timeline.clips.some((clip) => refsOfClip(clip).includes(item.id)),
      ),
    [rows, timeline, props.played],
  );

  /** A new cue for the Tower. One in the pack is never changed: another beat may play it. */
  const cueFor = (
    tower: Cue,
    lore: string,
  ): { id: string; pieces: Record<string, SourceAsset> } => {
    let id: string;
    do id = `beat.${binding.id}.tower-${Math.random().toString(36).slice(2, 7)}`;
    while (Object.hasOwn(open.assets, id));
    return {
      id,
      pieces: { [id]: { type: "atomic", kind: "tower_cue", status: "draft", tower, lore } },
    };
  };
  const addSound = (sound: TowerSound) => {
    stop();
    const { id, pieces } = cueFor({ kind: "sound", sound: sound.number }, sound.name);
    const lengthMs = soundLength(sound);
    apply(
      addClip(timeline, { track: "tower", lane: "sound", ref: id, lengthMs }, at, {}, open.assets),
      pieces,
    );
  };
  /** A picture of an effect's own with nothing in it yet: its mask, or a fire to lay over. */
  const blankPart = (part: EffectPart, picture: PictureClip) => {
    if (part === "mask" && own(open.assets, picture.ref)?.type !== "atomic") {
      setSaid("The game picks one of several pictures here, and a mask fits only one painting.");
      return null;
    }
    const { id, asset } = blank("picture", undefined, part === "mask" ? "mask" : "fire");
    return { id, pieces: { [id]: part === "mask" ? { ...asset, mask_of: picture.ref } : asset } };
  };
  const addKind = (kind: VisualKind) => {
    const picture = pictureAt(timeline, at) ?? picturesOf(timeline)[0];
    const made = picture && needsMask(kind) ? blankPart("mask", picture) : undefined;
    if (made === null) return;
    apply(addEffect(timeline, kind, at, made?.id), made?.pieces);
  };
  const add = (track: Track, on: number, newRow = false, lane?: TowerLane) => {
    stop();
    if (track === "tower") {
      if (lane === "sound") {
        setPanel("sounds");
        setSaid("");
        return;
      }
      const { id, pieces } = cueFor(FIRST_LIGHTS, cueName(FIRST_LIGHTS));
      apply(addClip(timeline, { track, lane: "lights", ref: id }, at, {}, open.assets), pieces);
      return;
    }
    if (track === "dialogue") {
      setPanel("lines");
      setSaid("");
      return;
    }
    if (track === "visual") {
      setPanel("effects");
      setSaid("");
      return;
    }
    if (track === "camera") return apply(addClip(timeline, { track: "camera" }, at));
    if (track === "picture" || track === "ambience" || track === "music" || track === "effects") {
      const { id, asset } = blank(track);
      const result = addClip(timeline, { track, ref: id }, at, { row: on, newRow });
      apply(result, { [id]: asset });
    }
  };
  const addLine = (caption: Row) => {
    const value = caption.value as { text?: string };
    const voice = caption.id.replace(/\.caption$/, "");
    const recorded = voice !== caption.id && Object.hasOwn(open.assets, voice);
    const made = recorded ? undefined : blank("dialogue", value.text);
    onSound(
      made?.id ?? voice,
      (now, length) =>
        addClip(
          now,
          {
            track: "dialogue",
            caption: caption.id,
            voice: made?.id ?? voice,
            lengthMs: length ?? Math.max(2000, [...(value.text ?? "")].length * 45),
          },
          at,
        ),
      made && { [made.id]: made.asset },
    );
  };

  /** Open the foe layer of a picture. One without it gets it first. */
  const openFoe = (id: string) => {
    const picture = clipOf(timeline, id);
    if (picture?.track !== "picture") return;
    if (picture.foeSlot === undefined) {
      if (locked) return;
      setRoomSeen(undefined);
      apply(addFoe(timeline, id));
    }
    choose({ id, foe: true });
  };
  /** Take the foe layer off. What was looked at goes with it, and the picture is chosen again. */
  const takeFoeOff = (id: string) => {
    setFoeAim(false);
    setRoomSeen(undefined);
    apply(removeFoe(timeline, id));
    setChosen({ id });
  };
  const remove = () => {
    if (chosen === null || locked) return;
    const clip = clipOf(timeline, chosen.id);
    if (!clip) return;
    stop();
    if (chosen.join) return apply(setTransition(timeline, clip.id, "cut"));
    if (clip.track === "mouth") return apply(setMouth(timeline, clip.follows, undefined));
    if (foeClip) return takeFoeOff(foeClip.id);
    apply(removeClip(timeline, clip.id, namer.clip(clip, timeline), open.assets));
  };
  const split = () => {
    if (chosen && !locked) apply(splitClip(timeline, chosen.id, at));
  };

  const save = async () => {
    if (busy || !open.dirty) return;
    if (
      variant?.pool !== undefined &&
      props.shared(variant.pool) &&
      !window.confirm("Another beat draws from the same list, so it changes there too. Save?")
    )
      return;
    const { draft } = open;
    const done = await props.send(
      {
        op: "beat.timeline",
        binding: binding.id,
        ref: variant?.ref,
        pool: variant?.pool ?? pool,
        timeline: draft?.timeline ?? null,
        ...(draft
          ? { pieces: open.unwritten(usedPieces(draft)) }
          : { restore: open.first ?? null }),
      },
      open.began,
    );
    if (done) open.saved(done.ref);
  };
  const saveWords = async (words: WordDrafts) => {
    const names = (["context", "style"] as const).filter((name) => words[name] !== undefined);
    const opened = Object.fromEntries(
      names.map((name) => [
        name,
        name === "style" && props.style.from !== "beat"
          ? ""
          : (wordsFrom.current[name] ?? wordsSaved[name]),
      ]),
    );
    if (await props.send({ op: "beat.words", binding: binding.id, ...words }, opened))
      setWords({ ...drafts, ...Object.fromEntries(names.map((name) => [name, undefined])) });
  };
  const savePackStyle = async (text: string) => {
    const own = props.style.from === (props.mode === "story" ? "story" : "base");
    const opened = own ? (wordsFrom.current.style ?? props.style.text) : "";
    if (await props.send({ op: "pack.style", text }, opened))
      setWords({ ...drafts, style: undefined });
  };

  // Space plays, and undo is where everybody expects it.
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    if (props.toolRow !== null || inWords(event) || document.querySelector("dialog[open]")) return;
    const target = event.target as HTMLElement;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      stop();
      if (event.shiftKey) open.redo();
      else open.undo();
    } else if (event.key === " " && !target.closest("button:not(.clip),summary,a")) {
      event.preventDefault();
      play();
    }
  };
  useEffect(() => {
    const press = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, []);

  const clip = chosen && clipOf(timeline, chosen.id);
  /** The picture whose foe layer is open. */
  const foeClip =
    chosen?.foe && clip?.track === "picture" && clip.foeSlot !== undefined ? clip : undefined;
  // Undo can take the chosen piece away.
  if (chosen && !clip) setChosen(null);

  /** The picture of an effect that the tools work on. */
  const shownPart = (item: VisualClip): EffectPart | undefined => {
    const has = EFFECT_PARTS.filter((part) => item[part] !== undefined);
    const asked = partOf[item.id];
    return asked && has.includes(asked) ? asked : has[0];
  };
  /** The pack's own row for a piece, for the tools that work on it. */
  const rowKeyOf = (item: BeatClip): string | null => {
    const id =
      item.track === "dialogue"
        ? (item.voice ?? item.caption)
        : item.track === "mouth"
          ? placeOf(item)?.talk.mouths
          : item.track === "visual"
            ? item[shownPart(item) ?? "mask"]
            : "ref" in item
              ? item.ref
              : undefined;
    if (item.track === "mouth" && id === undefined) return `characters:${item.character}`;
    return id === undefined ? null : `assets:${id}`;
  };
  const { onPiece } = props;
  const standing = clip ? rowKeyOf(clip) : null;
  useEffect(() => {
    onPiece(standing);
    return () => onPiece(null);
  }, [onPiece, standing]);
  const openTool = (item: BeatClip, tool: Tool) => {
    stop();
    if (tool !== "details") {
      setDock(tool);
      if (props.toolRow !== null) props.onTimeline();
      return;
    }
    const key = rowKeyOf(item);
    if (key === null || !rows.some((found) => found.key === key)) {
      setSaid("This piece is new. Save the beat first, and then it can be made.");
      return;
    }
    props.onDetails(key);
  };

  const left = timeline.clips.flatMap((item) => {
    // A mouth is counted for its pictures. Its line stands for itself.
    const mouths = item.track === "mouth" ? placeOf(item)?.talk.mouths : undefined;
    const state =
      item.track !== "mouth" ? stateOf(item) : mouths === undefined ? null : stateOfAsset(mouths);
    return state === "missing" || state === "draft" ? [{ item, state }] : [];
  });
  const rowName = (item: BeatClip) => {
    const lane = laneOf(item, open.assets);
    return lane ? LANE_NAMES[lane] : TRACK_NAMES[item.track];
  };
  const count = (state: string) => left.filter((item) => item.state === state).length;
  const used = (track: Track) => timeline.clips.some((item) => item.track === track);
  const now = pictureAt(timeline, at);
  const still = now && !timeline.clips.some((c) => c.track === "camera" && c.picture === now.id);
  const layers: {
    track: Track;
    lane?: TowerLane;
    title: string;
    note: string;
    row: number;
    fresh: boolean;
    /** What adds it, when it is not a piece of its own. */
    go?: () => void;
  }[] = [];
  const next = (track: Track) =>
    Math.max(
      -1,
      ...timeline.clips
        .filter((c) => c.track === track)
        .map((c) => ("row" in c ? (c.row ?? 0) : 0)),
    ) + 1;
  if (!used("picture"))
    layers.push({
      track: "picture",
      title: "Picture",
      note: "Without one, the TV keeps the picture before",
      row: 0,
      fresh: false,
    });
  if (now)
    layers.push({
      track: "visual",
      title: used("visual") ? "Another effect you see" : "Effects you see",
      note: `Light, mist, fire and more, on “${namer.clip(now, timeline)}”`,
      row: 0,
      fresh: false,
    });
  if (now && now.foeSlot === undefined)
    layers.push({
      track: "picture",
      title: "Foe",
      note: `A place for a foe in “${namer.clip(now, timeline)}”`,
      row: 0,
      fresh: false,
      go: () => {
        stop();
        openFoe(now.id);
      },
    });
  if (now && still)
    layers.push({
      track: "camera",
      title: "Movement",
      note: `Drift across “${namer.clip(now, timeline)}”, or push in`,
      row: 0,
      fresh: false,
    });
  if (!used("dialogue") && lines.length > 0)
    layers.push({
      track: "dialogue",
      title: "Dialogue",
      note: `${lines.length} of the story's lines ${lines.length === 1 ? "is" : "are"} in no beat yet`,
      row: 0,
      fresh: false,
    });
  layers.push({
    track: "ambience",
    title: used("ambience") ? "Another ambience" : "Ambience",
    note: used("ambience")
      ? "Plays with the first, like wind under a crowd"
      : "The sound of the place",
    row: next("ambience"),
    fresh: used("ambience"),
  });
  if (!used("music"))
    layers.push({
      track: "music",
      title: "Music",
      note: "One piece at a time",
      row: 0,
      fresh: false,
    });
  layers.push({
    track: "effects",
    title: used("effects") ? "More sound effects" : "Sound effects",
    note: used("effects")
      ? "Another row, for sounds that overlap"
      : "Single sounds, like a crow or a bell",
    row: next("effects"),
    fresh: used("effects"),
  });

  const lanes = new Set(timeline.clips.map((item) => laneOf(item, open.assets)));
  if (!lanes.has("lights"))
    layers.push({
      track: "tower",
      lane: "lights",
      title: "Tower lights",
      note: "Any of its 24 lights, or a pattern of its own",
      row: 0,
      fresh: false,
    });
  if (!lanes.has("sound"))
    layers.push({
      track: "tower",
      lane: "sound",
      title: "Tower sounds",
      note: "One of the Tower's own 113 sounds",
      row: 0,
      fresh: false,
    });
  const sounds = useTowerSounds(lanes.has("sound") || panel === "sounds");
  const soundOfClip = (item: BeatClip): TowerSound | undefined => {
    const piece = item.track === "tower" ? towerPieceIn(item.ref, open.assets) : undefined;
    return piece?.kind === "sound"
      ? sounds.sounds?.find(({ number }) => number === piece.sound)
      : undefined;
  };
  const towerPanel = (item: Extract<BeatClip, { track: "tower" }>) => {
    const piece = towerPieceIn(item.ref, open.assets);
    const row = media.get(item.ref);
    const change = (next: Cue, name: string, sound?: { lengthMs: number | undefined }) => {
      stop();
      const { id, pieces } = cueFor(next, name);
      apply(setCue(timeline, item.id, id, sound), pieces);
    };
    return (
      <TowerPiece
        piece={piece}
        name={namer.clip(item, timeline)}
        locked={locked}
        tower={tryOut}
        sounds={sounds}
        now={playing ? { showing: lightsAt(timeline, open.assets, at) } : undefined}
        onChange={(next) => change(next, cueName(next))}
        onSound={(sound) =>
          change({ kind: "sound", sound: sound.number }, sound.name, {
            lengthMs: soundLength(sound),
          })
        }
        onLength={(lengthMs) => apply(setCue(timeline, item.id, item.ref, { lengthMs }))}
        onRefuse={setSaid}
        approval={
          row?.status === "draft" && !Object.hasOwn(open.pieces, item.ref)
            ? { row, ctx: props.ctx, saveEntry: props.saveEntry }
            : undefined
        }
      />
    );
  };

  /** What a picture shows, when the pack has a file for it. */
  const urlOf = (id: string | undefined): string | undefined => {
    const row = id === undefined ? undefined : media.get(id);
    return row?.media && !row.standIn ? packMediaUrl(row.media.pack, row.media.file) : undefined;
  };
  const effectPanel = (item: VisualClip) => {
    const picture = clipOf(timeline, item.picture);
    if (picture?.track !== "picture") return null;
    return (
      <EffectPanel
        clip={item}
        timeline={timeline}
        assets={open.assets}
        locked={locked}
        at={at}
        pictureName={namer.clip(picture, timeline)}
        layers={stackOf(open.assets, picture.ref)}
        stateOf={stateOfAsset}
        masks={rows.flatMap((row) =>
          row.section === "assets" &&
          row.media !== undefined &&
          !row.suppressed &&
          atomicOf(open.assets, row.id)?.mask_of === picture.ref
            ? [{ id: row.id, name: namer.asset(row.id) }]
            : [],
        )}
        aim={aim?.clip === item.id ? aim.what : null}
        setAim={(what) => {
          if (what) stop();
          setAim(what && { clip: item.id, what });
        }}
        drawn={urlOf(picture.ref) !== undefined}
        apply={(change, tag, pieces) => apply(setEffect(timeline, item.id, change), pieces, tag)}
        onTime={(id, what, to) => change(id, what, to, "step")}
        onNewPart={(part) => {
          const made = blankPart(part, picture);
          if (made) apply(setEffect(timeline, item.id, { [part]: made.id }), made.pieces);
        }}
        onTool={(tool, part) => {
          setPartOf((now) => ({ ...now, [item.id]: part }));
          openTool(item, tool);
        }}
      />
    );
  };
  /** An effect's place, mask or own picture, over its painting. */
  const aimed = () => {
    const item = aim && clipOf(timeline, aim.clip);
    if (!aim || item?.track !== "visual" || item.id !== chosen?.id) return null;
    const picture = clipOf(timeline, item.picture);
    const url = picture?.track === "picture" ? urlOf(picture.ref) : undefined;
    const own = aim.what === "place" ? undefined : urlOf(item[aim.what]);
    if (url === undefined || (aim.what !== "place" && own === undefined)) return null;
    return (
      <OnPicture
        url={url}
        name={namer.clip(item, timeline)}
        place={aim.what === "place" ? item.place : undefined}
        onPlace={(place, how) =>
          apply(
            setEffect(timeline, item.id, { place }),
            undefined,
            how === "key" ? `place ${item.id}` : undefined,
          )
        }
        mask={aim.what === "mask" ? own : undefined}
        alone={aim.what === "art" ? own : undefined}
      />
    );
  };

  // The TV's own copy of the beat, with the foe and the room the author is looking at.
  const aiming = foeAim && foeClip !== undefined && !playing && panel === null && now === foeClip;
  const seenIn = panel === null ? foeClip?.id : undefined;
  const seenLibrary = useMemo(() => (aiming ? stillLibrary(library) : library), [library, aiming]);
  /** The TV shows another room in place of this picture. */
  const elsewhere = (id: string) => id === seenIn && roomSeen !== undefined;
  const seen = useMemo(
    () =>
      seenIn === undefined
        ? shown
        : previewTimeline(shown, { clip: seenIn, room: roomSeen, still: aiming }),
    [shown, seenIn, roomSeen, aiming],
  );
  const foe = useMemo(
    () => (foeSeen === null ? undefined : { id: "the foe on the desk", ref: foeSeen }),
    [foeSeen],
  );
  const foePanel = (item: PictureClip) => {
    if (item.foeSlot === undefined) return null;
    const pictures = choicesFor(item);
    return (
      <FoePanel
        slot={item.foeSlot}
        pictureName={namer.clip(item, timeline)}
        layers={stackOf(open.assets, item.ref)}
        locked={locked}
        aiming={aiming}
        setAim={(on) => {
          if (on) {
            stop();
            const whole = wholeAt(timeline, item);
            if (now?.id !== item.id || at < whole) seek(whole);
          }
          setFoeAim(on);
        }}
        foes={foeChoices(pictures, open.assets)}
        foe={foeSeen}
        setFoe={setFoeSeen}
        rooms={roomChoices(pictures, open.assets)}
        room={roomSeen}
        setRoom={setRoomSeen}
        apply={(change, tag) =>
          apply(setFoe(timeline, item.id, change), undefined, tag && `${tag} ${item.id}`)
        }
        onRemove={() => takeFoeOff(item.id)}
      />
    );
  };
  /** The foe's handles, over the live TV. */
  const foeHandles = () => {
    if (!aiming || foeClip?.foeSlot === undefined) return null;
    const asset = atomicOf(library.assets as typeof open.assets, roomSeen ?? foeClip.ref);
    return (
      <OnFoe
        url={asset?.file === undefined ? undefined : library.resolveUrl?.(asset.file)}
        slot={foeClip.foeSlot}
        onChange={(change, tag) =>
          apply(setFoe(timeline, foeClip.id, change), undefined, `${tag} ${foeClip.id}`)
        }
      />
    );
  };

  const nexts = useMemo(
    () => nextBeats(props.beats, open.assets, variant?.ref),
    [props.beats, open.assets, variant?.ref],
  );
  const endProblems = useMemo(
    () => endingProblems(timeline, open.assets, variant?.ref),
    [timeline, open.assets, variant?.ref],
  );
  /** Open the beat an ending goes to. It may be another one of this beat. */
  const openNext = (ref: string) => {
    const card = props.beats
      .flatMap(({ beats }) => beats)
      .find(({ variants }) => variants.some((item) => item.ref === ref));
    if (!card) return;
    if (card.id !== beat.id) props.onBeat(card.id);
    else
      props.setIndex(
        Math.max(
          0,
          card.variants.findIndex((item) => item.ref === ref),
        ),
      );
  };

  const flags = flagsOf(props.flags.all?.flags ?? [], beat.id, index);
  const openFlags = flags.filter(({ done }) => !done);
  const goToFlag = (id: string) => {
    const found = flags.find((item) => item.id === id);
    const moment = found && flagAt(found, timeline.durationMs);
    setSaid("");
    setFlag(id);
    setPanel("flags");
    if (moment !== undefined) seek(moment);
  };

  const choicesFor = (item: BeatClip): Choice[] => {
    const kind = KIND_OF[item.track];
    return rows.flatMap((found) =>
      found.section === "assets" &&
      found.kind === "atomic" &&
      found.detail === kind &&
      found.media !== undefined &&
      !found.suppressed &&
      !found.standIn &&
      atomicOf(open.assets, found.id)?.mask_of === undefined
        ? [{ id: found.id, name: namer.asset(found.id), media: found.media }]
        : [],
    );
  };
  const people = useMemo(
    () =>
      rows.flatMap((item) =>
        item.section === "characters" && item.id !== NARRATOR && !item.suppressed
          ? [{ id: item.id, name: namer.character(item.id) }]
          : [],
      ),
    [rows, namer],
  );
  const height = timelineHeight(sizes, rowsOfBeat(shown, open.assets).length);

  const buttons = (
    <>
      {dirty && open.dirty && (
        <button
          type="button"
          className="head-button save"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save the beat"}
        </button>
      )}
      <button
        type="button"
        className="head-button"
        aria-pressed={panel === "left"}
        onClick={() => {
          if (props.toolRow !== null) props.onTimeline();
          setPanel(panel === "left" ? null : "left");
        }}
      >
        <span>
          {left.length > 0 || timeline.clips.length === 0 ? "What's left" : "Ready"}
          <small>
            {left.length > 0
              ? `${count("missing")} missing, ${count("draft")} drafts`
              : timeline.clips.length === 0
                ? "Nothing in it yet"
                : "Every piece is final"}
          </small>
        </span>
      </button>
      {flags.length > 0 && (
        <button
          type="button"
          className="head-button"
          aria-pressed={panel === "flags"}
          onClick={() => {
            if (props.toolRow !== null) props.onTimeline();
            setFlag(null);
            setPanel(panel === "flags" ? null : "flags");
          }}
        >
          <span>
            Flags
            <small>{openFlags.length > 0 ? `${openFlags.length} open` : "All done"}</small>
          </span>
        </button>
      )}
    </>
  );

  const speakers = useMemo(() => speakersOf(rows, namer), [rows, namer]);
  type Spoken = Extract<BeatClip, { track: "dialogue" }>;
  /** A line in the parts it is spoken in: as the author split it, while the story keeps its words. */
  const partsOfLine = (item: Spoken): { caption: string; parts: LinePart[] } | undefined => {
    const caption = spokenWords(open.assets, item);
    if (caption === undefined || item.voice === undefined) return undefined;
    const typed = making[item.voice]?.parts;
    if (typed && partsFit(typed, caption)) return { caption, parts: typed };
    const mouth = timeline.clips.find(
      (other) => other.track === "mouth" && other.follows === item.id,
    );
    const speaker = mouth?.track === "mouth" ? mouth.character : undefined;
    return {
      caption,
      parts: startingParts(caption, speaker, recordedParts(open.assets, item.voice)),
    };
  };
  const lineOf = (item: Spoken): LineOf | undefined => {
    const own = partsOfLine(item);
    return (
      own && {
        ...own,
        people: speakers,
        missing: timeline.clips.flatMap((other) => {
          if (other.track !== "dialogue" || other.voice === undefined) return [];
          // Only a line the pack has can be in a prompt.
          if (stateOf(other) !== "missing" || !media.has(other.voice)) return [];
          const told = partsOfLine(other);
          const want = making[other.voice]?.want ?? promptOf(other.voice);
          return told ? [{ clip: other.id, want: want.trim(), parts: told.parts }] : [];
        }),
      }
    );
  };

  // Who talks where (#1279). A place is the picture's own, so it is saved at once and for every beat.
  const { ctx } = props;
  const talking = (where: string, rowKey: string, body: Record<string, unknown>) =>
    ctx.run(where, async () => {
      ctx.afterWrite(
        await call<Parameters<typeof ctx.afterWrite>[0]>("/api/talking", "POST", {
          pack: packId,
          row: rowKey,
          expected: rows.find((item) => item.key === rowKey)?.value,
          ...body,
        }),
        rowKey,
      );
    });
  const savePlace = async (picture: PictureClip, who: string, talk: Talk) => {
    const asset = atomicOf(open.assets, picture.ref);
    if (!asset) return false;
    const done = await talking("save the mouth", `assets:${picture.ref}`, {
      action: "place",
      who,
      talk,
    });
    if (done && !talk.off && !locked) {
      // The lines over the picture get their mouths, as the author just asked.
      const { timeline: now, apply: put } = latest.current;
      const after = {
        ...open.assets,
        [picture.ref]: { ...asset, talks: { ...asset.talks, [who]: talk } },
      };
      const filled = fillMouths(now, after, linesOver(now, picture.id));
      if (filled !== now) put({ timeline: filled, said: "Its lines have a mouth now." });
    }
    return done;
  };
  const stripOf = (talk: Talk | undefined) => stripIn(media, open.assets, talk);
  const placedPicture = placing && media.get(placing.ref)?.media;
  const placedUrl = placedPicture && packMediaUrl(placedPicture.pack, placedPicture.file);
  const talksHere = (item: PictureClip) => {
    const found = media.get(item.ref);
    const asset = atomicOf(open.assets, item.ref);
    if (!found?.media || found.standIn || !asset) return null;
    return (
      <TalkPlaces
        clip={item}
        asset={asset}
        talkers={talkersOf(timeline, open.assets, item.id)}
        people={people}
        nameOf={namer.character}
        layers={stackOf(open.assets, item.ref)}
        ready={(talk) => talk.mouths !== undefined && there(talk.mouths)}
        editable={canEdit(found)}
        busy={busy}
        placing={placing}
        setPlacing={setPlacing}
        onStart={stop}
        save={(who, talk) => savePlace(item, who, talk)}
      />
    );
  };

  /** Ask GameFoundry to follow a line's recording. */
  const mapLine = async (line: DialogueClip, parts?: LinePart[]): Promise<boolean> => {
    const { voice } = line;
    if (voice === undefined) return false;
    setMapping((now) => ({ ...now, [voice]: true }));
    try {
      const words = spokenWords(open.assets, line) ?? "";
      ctx.afterWrite(
        await call<Parameters<typeof ctx.afterWrite>[0]>("/api/talking", "POST", {
          action: "map",
          pack: packId,
          row: `assets:${voice}`,
          expected: media.get(voice)?.value,
          words: shownWords(words) ?? words,
          ...(parts ? { parts } : {}),
        }),
        `assets:${voice}`,
      );
      setMapping(({ [voice]: _, ...rest }) => rest);
      return true;
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] mouth map of ${voice}: ${notice.message}`);
      setMapping((now) => ({
        ...now,
        [voice]: `${notice.code === "GF_AI_OFFLINE" ? "It waits until GameFoundry answers. " : ""}${notice.message} (${notice.code})`,
      }));
      return false;
    }
  };
  // A mouth that is new here, or a recording that is, has its map made by itself. Opening a beat
  // writes nothing: what was there before waits for the author's button.
  const unmapped = timeline.clips.flatMap((item) => {
    if (item.track !== "mouth" || !placeOf(item)) return [];
    const line = clipOf(timeline, item.follows);
    if (line?.track !== "dialogue" || line.voice === undefined) return [];
    const row = media.get(line.voice);
    if (!row?.media || !canEdit(row) || atomicOf(open.assets, line.voice)?.mouth_map) return [];
    return [{ line, key: `${line.voice} ${row.media.file}` }];
  });
  const known = useRef<Set<string> | null>(null);
  known.current ??= new Set(unmapped.map(({ key }) => key));
  const [waiting] = unmapped.filter(({ key }) => !known.current?.has(key));
  const mapNext = useRef(mapLine);
  mapNext.current = mapLine;
  const waitingKey = waiting?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: one recording is asked about once.
  useEffect(() => {
    if (!waiting || busy) return;
    known.current?.add(waiting.key);
    void mapNext.current(waiting.line);
  }, [waitingKey, busy]);

  const mouthNeeds = (item: Extract<BeatClip, { track: "mouth" }>) => {
    const place = placeOf(item);
    const line = clipOf(timeline, item.follows);
    if (!place || line?.track !== "dialogue") return null;
    const { voice } = line;
    const row = voice === undefined ? undefined : media.get(voice);
    const caption = shownWords(spokenWords(open.assets, line) ?? "");
    const recorded = readParts(recordedParts(open.assets, voice));
    const state = voice === undefined ? undefined : mapping[voice];
    const ready = voice !== undefined && there(voice);
    return (
      <MouthNeeds
        who={item.character}
        name={namer.character(item.character)}
        picture={namer.clip(place.clip, timeline)}
        talk={place.talk}
        reason={reasonOf(line)}
        strip={stripOf(place.talk)?.url}
        voice={{
          ready,
          note: ready ? `${(line.durationMs / 1000).toFixed(1)} s` : "Not recorded yet",
        }}
        parts={
          recorded ?? (caption ? readParts([{ who: item.character, words: caption }]) : undefined)
        }
        mapped={atomicOf(open.assets, voice)?.mouth_map !== undefined}
        waiting={typeof state === "string" ? state : undefined}
        mapping={state === true}
        editable={row !== undefined && canEdit(row)}
        busy={busy}
        onPicture={() => choose({ id: place.clip.id })}
        onMake={() => setDock("make")}
        onLine={() => choose({ id: line.id })}
        onMap={(parts) => mapLine(line, parts)}
      />
    );
  };

  const holdParts = (voice: string, parts: LinePart[]) =>
    setMaking((now) => ({ ...now, [voice]: { ...now[voice], parts, run: undefined } }));

  const toolsFor = (item: BeatClip) =>
    toolsOf(
      item.track,
      item.track === "visual"
        ? shownPart(item) !== undefined
        : item.track === "mouth" && placeOf(item)?.talk.mouths !== undefined,
    );
  const shownTool: Tool = clip && toolsFor(clip).includes(dock) ? dock : "edit";
  const toolFor = (item: BeatClip): ReactNode => {
    if (shownTool === "edit" || chosen?.join || foeClip) return null;
    const key = rowKeyOf(item);
    const row = rows.find((found) => found.key === key);
    if (shownTool === "research" && item.track === "dialogue") {
      const { voice } = item;
      const line = partsOfLine(item);
      if (voice === undefined || !line)
        return <p className="meta">Only a voiced line with written words needs a voice.</p>;
      return (
        <LineVoices
          key={item.id}
          pack={packId}
          rows={rows}
          parts={line.parts}
          people={speakers}
          busy={busy}
          hold={(parts) => holdParts(voice, parts)}
          saveEntry={props.saveEntry}
          onMake={() => setDock("make")}
        />
      );
    }
    if (shownTool === "research")
      return (
        <Research
          key={item.id}
          pack={packId}
          beat={beat.id}
          clip={item.id}
          track={item.track}
          row={row?.key}
          unsaved={open.dirty}
          busy={busy || locked}
          held={researched[item.id] ?? {}}
          hold={(next) => setResearched((now) => ({ ...now, [item.id]: next }))}
          onPlace={(sound) => placeSound(item, sound)}
          onUnder={hearUnder}
          under={under && playing}
          onGo={(to) => {
            if (to.pack !== packId)
              window.location.assign(`/?pack=${encodeURIComponent(to.pack)}#beat=${to.beat}`);
            else if (to.beat !== beat.id) props.onBeat(to.beat);
            else if (clipOf(timeline, to.clip)) choose({ id: to.clip });
            else setSaid("That piece is in another version of this beat, or no longer in it.");
          }}
          onTaken={() => setDock("takes")}
        />
      );
    if (!row?.key.startsWith("assets:"))
      return (
        <div className="desk-note">
          <p>This piece is new. Save the beat, and then it can be made.</p>
          <p className="beat-saves">
            <button
              type="button"
              className="pill-button strong"
              disabled={busy || !open.dirty}
              onClick={() => void save()}
            >
              Save the beat
            </button>
          </p>
        </div>
      );
    const part = item.track === "visual" ? shownPart(item) : undefined;
    const name =
      item.track === "mouth"
        ? `${namer.character(item.character)}'s mouth pictures`
        : part
          ? `${namer.clip(item, timeline)}, ${PART_NAMES[part]}`
          : namer.clip(item, timeline);
    if (shownTool === "make" && item.track === "mouth") {
      const place = placeOf(item);
      const picture = place && media.get(place.clip.ref);
      if (!place || !picture?.media) return null;
      return (
        <MakeMouths
          key={row.key}
          pack={packId}
          picture={{
            row: picture.key,
            name: namer.clip(place.clip, timeline),
            url: packMediaUrl(picture.media.pack, picture.media.file),
          }}
          row={row.key}
          who={item.character}
          editable={canEdit(row)}
          busy={busy}
          onKept={() => setDock("takes")}
        />
      );
    }
    if (shownTool === "takes")
      return (
        <Takes
          key={row.key}
          ctx={props.ctx}
          row={row}
          name={name}
          pictures={pictures}
          saveEntry={props.saveEntry}
          nameOf={namer.character}
          onMake={toolsFor(item).includes("make") ? () => setDock("make") : undefined}
          bedMs={item.track === "ambience" || item.track === "music" ? item.durationMs : undefined}
          bring={
            item.track === "effects"
              ? { beat: beat.id, clip: item.id, onResearch: () => setDock("research") }
              : undefined
          }
        />
      );
    return (
      <Make
        key={row.key}
        pack={packId}
        beat={beat.id}
        clip={item.id}
        track={item.track}
        part={part}
        name={name}
        row={row.key}
        pictures={pictures}
        saved={promptOf(row.id)}
        drawn={row.media !== undefined && !row.standIn}
        version={rows}
        making={making[row.id] ?? {}}
        set={(next) => setMaking((now) => ({ ...now, [row.id]: next }))}
        busy={busy}
        unsaved={open.dirty}
        saveWords={
          canEdit(row)
            ? (want) => void props.authoringOp({ op: "prompt", row: row.key, prompt: want })
            : undefined
        }
        onTakes={() => setDock("takes")}
        line={item.track === "dialogue" ? lineOf(item) : undefined}
        beside={
          <PromptWords
            ctx={props.ctx}
            row={row.key}
            editable={canEdit(row)}
            saved={promptOf(row.id)}
            typed={Object.hasOwn(wants, row.id)}
            history={own(props.authoring.history, row.id) ?? []}
            session={props.session(row.key)}
            write={(want) => setMaking((now) => ({ ...now, [row.id]: { ...now[row.id], want } }))}
          />
        }
      />
    );
  };

  /** The open tool. An effect with a mask and a picture of its own says which one it is for. */
  const dockFor = (item: BeatClip): ReactNode => {
    const tool = toolFor(item);
    if (!tool || item.track !== "visual" || !item.mask || !item.art) return tool;
    return (
      <>
        <Two
          label="Which picture"
          on={shownPart(item) === "mask"}
          yes="Its mask"
          no="Its own picture"
          set={(mask) => setPartOf((now) => ({ ...now, [item.id]: mask ? "mask" : "art" }))}
        />
        {tool}
      </>
    );
  };

  const side =
    panel === "left" ? (
      <section aria-label="What's left">
        <h2 className="side-title">What's left</h2>
        {left.length === 0 && (
          <p className="meta">
            {timeline.clips.length === 0
              ? "Everything. Add a layer to begin."
              : "Nothing. Every piece is final."}
          </p>
        )}
        {[...left]
          .sort((a, b) => (a.state === b.state ? 0 : a.state === "missing" ? -1 : 1))
          .map(({ item, state }) => (
            <button
              key={item.id}
              type="button"
              className="todo"
              onClick={() => choose({ id: item.id })}
            >
              <span>
                {namer.clip(item, timeline)}
                <small>{rowName(item)}</small>
              </span>
              <em className={`is-${state}`}>{STATE_NAMES[state]}</em>
            </button>
          ))}
        {left.some(({ item, state }) => item.track === "picture" && state === "missing") && (
          <MissingPictures
            pack={packId}
            beat={beat.id}
            typed={Object.fromEntries(
              Object.entries(making).map(([id, { want, ticks }]) => [
                `assets:${id}`,
                { want, ticks },
              ]),
            )}
            busy={busy}
            onWritten={() => void pictures.refresh()}
          />
        )}
      </section>
    ) : panel === "layers" ? (
      <section aria-label="Add a layer">
        <h2 className="side-title">Add a layer</h2>
        <div className="big">
          {layers.map((item) => (
            <button
              key={`${item.track} ${item.lane ?? ""} ${item.title}`}
              type="button"
              onClick={() =>
                item.go ? item.go() : add(item.track, item.row, item.fresh, item.lane)
              }
            >
              {item.title}
              <small>{item.note}</small>
            </button>
          ))}
        </div>
        <p className="meta">
          {!used("mouth") && "A mouth row appears by itself when someone in the picture talks. "}A
          row goes away when nothing is left on it.
        </p>
      </section>
    ) : panel === "flags" ? (
      <FlagList
        flags={flags}
        here={props.flags}
        beat={beat.id}
        durationMs={timeline.durationMs}
        unsaved={open.dirty}
        chosen={flag}
        onChoose={goToFlag}
      />
    ) : panel === "effects" ? (
      <section aria-label="Add an effect you see">
        <h2 className="side-title">Add an effect</h2>
        <EffectList off={locked || !used("picture")} onAdd={addKind} />
        <p className="meta">
          It goes on the picture at the playhead, and lasts as long as that picture.
        </p>
      </section>
    ) : panel === "ending" ? (
      <Ending
        timeline={timeline}
        beats={nexts}
        problems={endProblems}
        locked={locked}
        seeing={view.sight !== null}
        apply={(result, tag) => apply(result, undefined, tag)}
        onSee={view.sight ? stop : view.see}
        onOpen={openNext}
      />
    ) : panel === "sounds" ? (
      <section aria-label="Add a Tower sound">
        <h2 className="side-title">Add a Tower sound</h2>
        <SoundList all={sounds} tower={tryOut} locked={locked} onUse={addSound} />
      </section>
    ) : panel === "lines" ? (
      <section aria-label="Add a line">
        <h2 className="side-title">Add a line</h2>
        {lines.length === 0 ? (
          <p className="meta">
            Every line of the story is in a beat already. New words are written in the story.
          </p>
        ) : (
          <div className="big">
            {lines.map((item) => (
              <button key={item.id} type="button" className="said" onClick={() => addLine(item)}>
                {wordsOf(open.assets, { caption: item.id })}
              </button>
            ))}
          </div>
        )}
      </section>
    ) : clip && chosen ? (
      <Piece
        key={`${chosen.id} ${chosen.join ?? ""} ${chosen.foe ?? ""}`}
        timeline={timeline}
        assets={open.assets}
        chosen={chosen}
        namer={namer}
        stateOf={stateOf}
        guessed={reading.guessed}
        problem={problems.get(clip.id)}
        locked={locked}
        choices={choicesFor}
        people={people}
        lengthOf={open.lengths}
        onSound={onSound}
        before={before.current}
        newVoice={(words) => blank("dialogue", words)}
        apply={apply}
        onTime={(id, what, to) => change(id, what, to, "step")}
        onChoose={choose}
        onHear={hear}
        onAddMovement={() => {
          const span = spanOf(clip, timeline);
          apply(addClip(timeline, { track: "camera" }, Math.max(at, span.start)));
        }}
        onStack={(picture) => {
          const item = clipOf(timeline, picture);
          if (item?.track !== "picture") return;
          choose({ id: picture });
          setDock("make");
          setMaking((now) => ({ ...now, [item.ref]: { ...now[item.ref], stack: 3 } }));
        }}
        stackImages={(item) => {
          const row = media.get(item.ref);
          const pack = row?.media?.pack ?? packId;
          return (
            <StackImages
              pack={packId}
              beat={beat.id}
              clip={item.id}
              layers={stackOf(open.assets, item.ref)}
              urlOf={(file) => `${packMediaUrl(pack, file)}&size=small`}
              hidden={hidden}
              onHide={(file) =>
                setHidden((now) => {
                  const next = new Set(now);
                  if (!next.delete(file)) next.add(file);
                  return next;
                })
              }
              onAgain={(name) => {
                setMaking((now) => ({
                  ...now,
                  [item.ref]: { ...now[item.ref], again: name, where: undefined, run: undefined },
                }));
                setDock("make");
              }}
              onKept={() => setDock("takes")}
              editable={row !== undefined && canEdit(row)}
              busy={busy || locked}
            />
          );
        }}
        reasonOf={reasonOf}
        mouthNeeds={mouthNeeds}
        towerPanel={towerPanel}
        effectPanel={effectPanel}
        foePanel={foePanel}
        onFoe={openFoe}
        talksHere={talksHere}
        tools={toolsFor(clip)}
        onPortrait={(character) => props.onDetails(`characters:${character}`)}
        tool={shownTool}
        onTool={(tool) => openTool(clip, tool)}
      >
        {dockFor(clip)}
      </Piece>
    ) : (
      <p className="meta">
        {timeline.clips.length === 0
          ? "Nothing is in this beat yet. Add a layer to begin."
          : "Nothing chosen. Choose a piece on the timeline."}
      </p>
    );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only stops the browser's own drag.
    <div
      className="desk"
      data-dirty={dirty}
      // The desk moves things itself. The browser's own drag of a picture or a word would take over.
      onDragStart={(event) => event.preventDefault()}
      style={{
        gridTemplateColumns: `${sizes.left}px 9px minmax(0,1fr) 9px ${sizes.right}px`,
        ...(zoom < 1 ? { zoom } : {}),
      }}
    >
      {props.slot && createPortal(buttons, props.slot)}
      <BeatWords
        when={beat.when}
        context={wordsSaved.context}
        style={props.style}
        drafts={drafts}
        setDrafts={setWords}
        busy={busy}
        story={props.mode === "story"}
        saveWords={(words) => void saveWords(words)}
        savePackStyle={(text) => void savePackStyle(text)}
        timeline={timeline}
        assets={open.assets}
        rows={rows}
        namer={namer}
        stateOf={stateOfAsset}
        selected={chosen?.id ?? null}
        moves={(line) => reasonOf(line).moves}
        onLine={(item) => {
          if (props.toolRow !== null) props.onTimeline();
          choose({ id: item.id });
        }}
      />
      <Grip
        panel="left"
        label="Resize the beat panel"
        value={sizes.left}
        zoom={zoom}
        onSize={(value) => resize("left", value)}
      />
      {props.toolRow !== null ? (
        <div className="desk-tool">
          <div className="desk-tool-bar">
            <button type="button" className="pill-button" onClick={props.onTimeline}>
              Back to the timeline
            </button>
            {clip && (
              <Tabs tools={toolsFor(clip)} tool="details" onTool={(tool) => openTool(clip, tool)} />
            )}
          </div>
          <div className="desk-tool-body">{props.children}</div>
        </div>
      ) : (
        <>
          <div className="mid" style={{ gridTemplateRows: `auto minmax(0,1fr) 9px ${height}px` }}>
            <div className="desk-said">
              <Recovery piece={piece} parts={parts} dirty={dirty} />
              {!kept && dirty && (
                <p role="status">
                  This browser cannot keep a copy of unsaved work. Save before you leave.
                </p>
              )}
              {why && <p role="status">This beat plays, but it cannot be changed here. {why}</p>}
              {said && (
                <p role="status">
                  {said}{" "}
                  <button type="button" onClick={() => setSaid("")} aria-label="Dismiss">
                    ×
                  </button>
                </p>
              )}
            </div>
            <div className="tv-room">
              <section className="tv" aria-label="The TV">
                {!used("picture") && (
                  <p className="tv-none">No picture in this beat. The TV keeps the one before.</p>
                )}
                {now && stateOf(now) === "missing" && !elsewhere(now.id) && (
                  <p className="tv-none">
                    {wordsSaved.context || "This picture is not there yet."}
                  </p>
                )}
                <BeatPlayer
                  timeline={
                    view.sight
                      ? view.sight.timeline
                      : under && clip && (clip.track === "ambience" || clip.track === "music")
                        ? { ...shown, clips: shown.clips.filter((item) => item !== clip) }
                        : seen
                  }
                  foe={foe}
                  library={seenLibrary}
                  at={at}
                  playing={playing}
                  loop={view.sight?.kind === "loop"}
                  onTime={(ms) => {
                    if (view.sight) return view.onTime(ms);
                    if (until.current !== null && ms >= until.current) {
                      goTo(until.current);
                      stop();
                    } else {
                      setAt(ms);
                      tower.time(ms);
                    }
                  }}
                  onEnd={() => {
                    if (view.sight) return view.onEnd();
                    freeze();
                    tower.end(shown.durationMs);
                  }}
                  anchors={props.anchors}
                  jump={jump}
                  missing={(id) => {
                    const clip = clipOf(shown, id);
                    if (clip) return stateOf(clip) === "missing" && !elsewhere(id);
                    // A piece of the beat it goes to.
                    const next = view.sight && clipOf(view.sight.timeline, id);
                    return next ? refsOfClip(next).some((ref) => !there(ref)) : false;
                  }}
                  onError={props.onNotice}
                />
                {aimed()}
                {foeHandles()}
                {placing && placedUrl && (
                  <PlaceOnPicture
                    url={placedUrl}
                    placing={placing}
                    name={namer.character(placing.who)}
                    strip={stripOf(placing.talk)}
                    set={(talk) => setPlacing({ ...placing, talk })}
                  />
                )}
              </section>
            </div>
            <Grip
              panel="timeline"
              label="Resize the timeline"
              value={height}
              zoom={zoom}
              onSize={(value) => resize("timeline", value)}
            />
            <Timeline
              timeline={shown}
              assets={open.assets}
              namer={namer}
              stateOf={stateOf}
              problems={problems}
              imageOf={(item) => {
                const found = media.get(item.ref)?.media;
                return found && !media.get(item.ref)?.standIn
                  ? `${packMediaUrl(found.pack, found.file)}&size=small`
                  : undefined;
              }}
              soundOf={(item) => {
                const id =
                  item.track === "dialogue"
                    ? item.voice
                    : item.track === "ambience" ||
                        item.track === "music" ||
                        item.track === "effects"
                      ? item.ref
                      : undefined;
                return id === undefined ? undefined : open.urlOf(id);
              }}
              stackOf={(item) => stackOf(open.assets, item.ref).length}
              guessed={reading.guessed}
              chosen={panel === null ? chosen : null}
              row={
                clip && panel === null
                  ? { track: clip.track, row: rowOf(clip), lane: laneOf(clip, open.assets) }
                  : null
              }
              untimed={(item) => {
                const sound = soundOfClip(item);
                return sound !== undefined && soundLength(sound) === undefined;
              }}
              at={at}
              playing={playing}
              locked={locked}
              canUndo={open.canUndo}
              canRedo={open.canRedo}
              onChoose={choose}
              onRow={(found) => {
                const here = found.clips.find((item) => {
                  const { start, end } = spanOf(item, timeline);
                  return start <= at && end > at;
                });
                const pick = here ?? found.clips[0];
                if (pick) choose({ id: pick.id });
              }}
              onSeek={seek}
              onPlay={play}
              onFullScreen={fullScreen}
              ending={{
                words: endingWords(timeline, nexts),
                open: panel === "ending",
                refused: endProblems.length > 0,
              }}
              flags={openFlags.flatMap((item) => {
                const moment = flagAt(item, shown.durationMs);
                return moment === undefined
                  ? []
                  : [
                      {
                        id: item.id,
                        at: moment,
                        words: flagWords(item),
                        chosen: panel === "flags" && flag === item.id,
                      },
                    ];
              })}
              onFlag={goToFlag}
              onEnding={() => {
                setSaid("");
                setPanel(panel === "ending" ? null : "ending");
              }}
              towerNote={towerNote(towerView)}
              onChange={change}
              onCancel={() => setDragged(null)}
              onAdd={({ track, row, lane }) => add(track, row, false, lane)}
              onLayers={() => {
                setSaid("");
                setPanel(panel === "layers" ? null : "layers");
              }}
              onSplit={split}
              onRemove={remove}
              onUndo={() => {
                stop();
                open.undo();
              }}
              onRedo={() => {
                stop();
                open.redo();
              }}
              picker={
                beat.variants.length > 1 && (
                  <select
                    aria-label="Which one of this beat"
                    value={index}
                    onChange={(event) => {
                      if (
                        !dirty ||
                        window.confirm("Leave this one with unsaved changes? They are kept here.")
                      )
                        props.setIndex(Number(event.target.value));
                    }}
                  >
                    {beat.variants.map((item, i) => (
                      <option key={`${item.pool ?? ""} ${item.ref}`} value={i}>
                        {i + 1} of {beat.variants.length}
                      </option>
                    ))}
                  </select>
                )
              }
            />
          </div>
          <Grip
            panel="right"
            label="Resize the tool panel"
            value={sizes.right}
            zoom={zoom}
            onSize={(value) => resize("right", value)}
          />
          <aside className="dock" aria-label="Tools">
            {side}
          </aside>
        </>
      )}
    </div>
  );
}
