"use client";

// The beat desk (DESIGN.md "The beat desk", #1297 to #1299): the beat's words on the left, the TV and
// the timeline in the middle, and one piece on the right. Every panel is docked and keeps its size.
import type { SourceAsset } from "@dark-tower/pack-core";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Anchor, Authoring, AuthoringOp, BeatOp, StoredBinding } from "../../lib/authoring.ts";
import { type Draft, keptOf, usedPieces } from "../../lib/beat-copy.ts";
import {
  type BeatClip,
  clipOf,
  refsOfClip,
  rowsOfBeat,
  spanOf,
  stateOfClip,
  TRACK_NAMES,
  type Track,
  wordsOf,
} from "../../lib/beat-timeline.ts";
import { assetsOf, type BeatCard, type BeatVariant, statesOf } from "../../lib/beats.ts";
import {
  FIRST_SIZES,
  type Panel,
  readSizes,
  SIZES_KEY,
  timelineHeight,
  within,
} from "../../lib/desk-sizes.ts";
import { type LinePart, NARRATOR, partsFit, partsOf } from "../../lib/line-parts.ts";
import type { WallGroup } from "../../lib/names.ts";
import { isObject } from "../../lib/objects.ts";
import { namerOf, problemsOf, STATE_NAMES } from "../../lib/piece-names.ts";
import { pieceId, takeFile, takeUrl } from "../../lib/placed.ts";
import { same } from "../../lib/recovery.ts";
import type { Row } from "../../lib/rows.ts";
import type { Candidate } from "../../lib/server/candidates.ts";
import { packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import {
  addClip,
  type Change,
  type EditResult,
  fadeLongBed,
  moveClip,
  pictureAt,
  removeClip,
  rowOf,
  setAsset,
  setMouth,
  setTransition,
  splitClip,
  transitionMs,
} from "../../lib/timeline-edit.ts";
import { LOREMASTER_VOICE } from "../../lib/voices.ts";
import { call } from "../api.ts";
import { type Part, type Parts, Recovery, useKept, valuesPart } from "../editors/Recovery.tsx";
import { type Opened, useFollow } from "../opened.ts";
import type { StudioContext } from "../studio-context.ts";
import type { SaveEntry } from "../takes/useTakeActions.ts";
import { canEdit } from "../takes/useTakeActions.ts";
import { BeatPlayer } from "./BeatPlayer.tsx";
import { BeatWords, type Style, type WordDrafts } from "./BeatWords.tsx";
import { Grip } from "./Grip.tsx";
import { type Choice, type OnSound, Piece, stackOf, Tabs, type Tool, toolsOf } from "./Piece.tsx";
import { type Chosen, Timeline } from "./Timeline.tsx";
import type { Person } from "./tools/LineParts.tsx";
import { type LineOf, Make, type Making } from "./tools/Make.tsx";
import {
  type Chosen as ChosenSound,
  Research,
  type Researched,
  waitingPicks,
} from "./tools/Research.tsx";
import { StackImages } from "./tools/StackImages.tsx";
import { Takes } from "./tools/Takes.tsx";
import { Voices } from "./tools/Voices.tsx";
import { useBeat } from "./useBeat.ts";
import { lengthRead, measure } from "./useLengths.ts";
import "./desk.css";

/** The desk is drawn for this much room, and smaller as a whole in less. */
const LEAST_WIDTH = 1240;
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
  /** The tool open on a piece, in place of the picture and the timeline. */
  tool: Tool;
  toolRow: string | null;
  children?: ReactNode;
  onTool: (rowKey: string, tool: Tool) => void;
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
  const [index, setIndex] = useState(0);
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
    const first = rowsOfBeat(timeline)[0]?.clips[0];
    return first ? { id: first.id } : null;
  });
  const [panel, setPanel] = useState<"left" | "layers" | "lines" | null>(null);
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
  const stateOf = (clip: BeatClip) => stateOfClip(clip, shown, stateOfAsset);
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
    const all = stageLibraryOf(rows, packId, { assets: open.pieces });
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

  // The panels' sizes, on this computer only.
  const [sizes, setSizes] = useState(FIRST_SIZES);
  useEffect(() => {
    try {
      setSizes(readSizes(localStorage.getItem(SIZES_KEY)));
    } catch (error) {
      console.error("[GF_INTERNAL] desk panel sizes", error);
    }
  }, []);
  const resize = (which: Panel, value: number) => {
    const next = { ...sizes, [which]: within(which, value) };
    setSizes(next);
    try {
      localStorage.setItem(SIZES_KEY, JSON.stringify(next));
    } catch (error) {
      console.error("[GF_INTERNAL] desk panel sizes", error);
    }
  };
  const root = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const measure = () => setZoom(Math.min(1, window.innerWidth / LEAST_WIDTH));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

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
  const kept = useKept(piece, parts, dirty);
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

  const stop = () => {
    setPlaying(false);
    setUnder(false);
    until.current = null;
  };
  const seek = (ms: number) => {
    stop();
    goTo(Math.max(0, Math.min(timeline.durationMs, ms)));
  };
  const play = () => {
    if (playing) return stop();
    until.current = null;
    if (at >= timeline.durationMs - 50) goTo(0);
    setPlaying(true);
  };
  const hearUnder = (on: boolean) => {
    if (!on) {
      if (under) stop();
      return;
    }
    until.current = null;
    if (at >= timeline.durationMs - 3000) goTo(0);
    setUnder(true);
    setPlaying(true);
  };
  /** Play around a join, or a movement from its start. */
  const hear = (clip: BeatClip, join: boolean) => {
    const span = spanOf(clip, timeline);
    const long = clip.track === "picture" ? transitionMs(clip) : 0;
    goTo(join ? Math.max(0, span.start - 1000) : span.start);
    until.current = join ? span.start + long + 1000 : span.end;
    setPlaying(true);
  };

  const choose = (next: Chosen) => {
    setPanel(null);
    setSaid("");
    setChosen(next);
    const clip = next && clipOf(timeline, next.id);
    if (!clip) return;
    // Show the moment the piece is about.
    const { start, end } = spanOf(clip, timeline);
    const long = clip.track === "picture" ? transitionMs(clip) : 0;
    if (next.join) seek(start + long / 2);
    else if (clip.track === "picture" && pictureAt(timeline, at)?.id !== clip.id)
      seek(start + long);
    else if ((clip.track === "dialogue" || clip.track === "mouth") && (at < start || at >= end))
      seek(start);
  };

  const apply = (result: EditResult, pieces?: Record<string, SourceAsset>, tag?: string) => {
    if ("refused" in result) {
      setSaid(result.refused);
      return;
    }
    const next: Draft = { timeline: result.timeline, pieces: { ...open.pieces, ...pieces } };
    open.edit(next, tag);
    setSaid(result.said ?? "");
    if (result.select !== undefined) {
      setChosen(
        result.select === null
          ? null
          : {
              id: result.select,
              ...(chosen?.join && chosen.id === result.select ? { join: true } : {}),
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
    const result = moveClip(timeline, id, what, to, snap);
    if (how === "drag") {
      stop();
      setDragged(result);
      return;
    }
    setDragged(null);
    apply(result, undefined, how === "drop" ? undefined : `${what} ${id}`);
  };

  /** A piece with nothing in it yet, under an id nobody has. */
  const blank = (track: Track, words?: string): { id: string; asset: SourceAsset } => {
    const kind = KIND_OF[track] ?? "image";
    const stem = `beat.${binding.id}.${track === "dialogue" ? "voice" : track}`;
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

  const add = (track: Track, on: number, newRow = false) => {
    stop();
    if (track === "dialogue") {
      setPanel("lines");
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

  const remove = () => {
    if (chosen === null || locked) return;
    const clip = clipOf(timeline, chosen.id);
    if (!clip) return;
    stop();
    if (chosen.join) return apply(setTransition(timeline, clip.id, "cut"));
    if (clip.track === "mouth") return apply(setMouth(timeline, clip.follows, undefined));
    apply(removeClip(timeline, clip.id, namer.clip(clip, timeline)));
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
  // Undo can take the chosen piece away.
  if (chosen && !clip) setChosen(null);

  /** The pack's own row for a piece, for the tools that work on it. */
  const rowKeyOf = (item: BeatClip): string | null => {
    const id =
      item.track === "dialogue"
        ? (item.voice ?? item.caption)
        : item.track === "mouth"
          ? undefined
          : "ref" in item
            ? item.ref
            : undefined;
    if (item.track === "mouth") return `characters:${item.character}`;
    return id === undefined ? null : `assets:${id}`;
  };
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
    props.onTool(key, tool);
  };

  const left = timeline.clips.flatMap((item) => {
    const state = item.track === "mouth" ? null : stateOf(item);
    return state === "missing" || state === "draft" ? [{ item, state }] : [];
  });
  const count = (state: string) => left.filter((item) => item.state === state).length;
  const used = (track: Track) => timeline.clips.some((item) => item.track === track);
  const now = pictureAt(timeline, at);
  const still = now && !timeline.clips.some((c) => c.track === "camera" && c.picture === now.id);
  const layers: { track: Track; title: string; note: string; row: number; fresh: boolean }[] = [];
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
    title: used("effects") ? "More effects" : "Effects",
    note: used("effects")
      ? "Another row, for sounds that overlap"
      : "Single sounds, like a crow or a bell",
    row: next("effects"),
    fresh: used("effects"),
  });

  const choicesFor = (item: BeatClip): Choice[] => {
    const kind = KIND_OF[item.track];
    return rows.flatMap((found) =>
      found.section === "assets" &&
      found.kind === "atomic" &&
      found.detail === kind &&
      found.media !== undefined &&
      !found.suppressed &&
      !found.standIn
        ? [{ id: found.id, name: namer.asset(found.id), media: found.media }]
        : [],
    );
  };
  const people = useMemo(
    () =>
      rows.flatMap((item) =>
        item.section === "characters" && item.media !== undefined && !item.suppressed
          ? [{ id: item.id, name: namer.character(item.id) }]
          : [],
      ),
    [rows, namer],
  );
  const height = timelineHeight(sizes, rowsOfBeat(shown).length);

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
          {left.length > 0 ? "What's left" : "Ready"}
          <small>
            {left.length > 0
              ? `${count("missing")} missing, ${count("draft")} drafts`
              : "Every piece is final"}
          </small>
        </span>
      </button>
    </>
  );

  /** Everybody who can speak a line, with the voice they have. */
  const speakers = useMemo<Person[]>(() => {
    const all = rows.flatMap((item) =>
      item.section === "characters" && !item.suppressed ? [item.id] : [],
    );
    return [NARRATOR, ...all.filter((id) => id !== NARRATOR)].map((id) => {
      const value = rows.find((item) => item.key === `characters:${id}`)?.value;
      const voice = isObject(value) && isObject(value.voice) ? value.voice.voice : undefined;
      return {
        id,
        name: id === NARRATOR ? "Loremaster" : namer.character(id),
        voice: typeof voice === "string" ? voice : LOREMASTER_VOICE,
      };
    });
  }, [rows, namer]);
  type Spoken = Extract<BeatClip, { track: "dialogue" }>;
  /** A line in the parts it is spoken in: as the author split it, while the story keeps its words. */
  const partsOfLine = (item: Spoken): { caption: string; parts: LinePart[] } | undefined => {
    const caption = wordsOf(open.assets, item);
    if (caption === undefined || item.voice === undefined) return undefined;
    const typed = making[item.voice]?.parts;
    if (typed && partsFit(typed, caption)) return { caption, parts: typed };
    const mouth = timeline.clips.find(
      (other) => other.track === "mouth" && other.follows === item.id,
    );
    const speaker = mouth?.track === "mouth" ? mouth.character : undefined;
    return { caption, parts: partsOf(caption, speaker) };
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
  const holdParts = (voice: string, parts: LinePart[]) =>
    setMaking((now) => ({ ...now, [voice]: { ...now[voice], parts, run: undefined } }));

  const shownTool: Tool = clip && toolsOf(clip.track).includes(dock) ? dock : "edit";
  const toolFor = (item: BeatClip): ReactNode => {
    if (shownTool === "edit" || chosen?.join) return null;
    const key = rowKeyOf(item);
    const row = rows.find((found) => found.key === key);
    if (shownTool === "research" && item.track === "dialogue") {
      const { voice } = item;
      const line = partsOfLine(item);
      if (voice === undefined || !line)
        return <p className="meta">Only a voiced line with written words needs a voice.</p>;
      const character = (who: string) => rows.find((found) => found.key === `characters:${who}`);
      return (
        <Voices
          key={item.id}
          pack={packId}
          parts={line.parts}
          people={speakers}
          busy={busy}
          fixed={(who) => {
            const found = character(who);
            return found && canEdit(found) && isObject(found.value) && isObject(found.value.voice)
              ? undefined
              : "This voice belongs to the base pack. Open the base pack to change it for every story.";
          }}
          onTry={(who, tried) =>
            holdParts(
              voice,
              line.parts.map((part) => (part.who === who ? { ...part, voice: tried } : part)),
            )
          }
          onGive={async (who, given) => {
            const found = character(who);
            const value = found?.value;
            if (!found || !isObject(value) || !isObject(value.voice)) return false;
            return props.saveEntry(found, { ...value, voice: { ...value.voice, voice: given } }, [
              "voice",
            ]);
          }}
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
    const name = namer.clip(item, timeline);
    if (shownTool === "takes")
      return (
        <Takes
          key={row.key}
          ctx={props.ctx}
          row={row}
          name={name}
          saveEntry={props.saveEntry}
          nameOf={(who) => (who === NARRATOR ? "Loremaster" : namer.character(who))}
          onMake={toolsOf(item.track).includes("make") ? () => setDock("make") : undefined}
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
        name={name}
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
      />
    );
  };

  const side =
    panel === "left" ? (
      <section aria-label="What's left">
        <h2 className="side-title">What's left</h2>
        {left.length === 0 && <p className="meta">Nothing. Every piece is final.</p>}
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
                <small>{TRACK_NAMES[item.track]}</small>
              </span>
              <em className={`is-${state}`}>{STATE_NAMES[state]}</em>
            </button>
          ))}
      </section>
    ) : panel === "layers" ? (
      <section aria-label="Add a layer">
        <h2 className="side-title">Add a layer</h2>
        <div className="big">
          {layers.map((item) => (
            <button
              key={item.track}
              type="button"
              onClick={() => add(item.track, item.row, item.fresh)}
            >
              {item.title}
              <small>{item.note}</small>
            </button>
          ))}
        </div>
        <p className="meta">
          {!used("mouth") && "A mouth row appears by itself when someone talks. "}A row goes away
          when nothing is left on it.
        </p>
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
        key={`${chosen.id} ${chosen.join ?? ""}`}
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
        onPortrait={(character) => props.onTool(`characters:${character}`, "details")}
        tool={shownTool}
        onTool={(tool) => openTool(clip, tool)}
      >
        {toolFor(clip)}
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
      ref={root}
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
              <Tabs
                tools={toolsOf(clip.track)}
                tool={props.tool}
                onTool={(tool) => openTool(clip, tool)}
              />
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
                {now && stateOf(now) === "missing" && (
                  <p className="tv-none">
                    {wordsSaved.context || "This picture is not there yet."}
                  </p>
                )}
                <BeatPlayer
                  timeline={
                    under && clip && (clip.track === "ambience" || clip.track === "music")
                      ? { ...shown, clips: shown.clips.filter((item) => item !== clip) }
                      : shown
                  }
                  library={library}
                  at={at}
                  playing={playing}
                  onTime={(ms) => {
                    if (until.current !== null && ms >= until.current) {
                      goTo(until.current);
                      stop();
                    } else setAt(ms);
                  }}
                  onEnd={stop}
                  anchors={props.anchors}
                  jump={jump}
                  missing={(id) => {
                    const clip = clipOf(shown, id);
                    return clip !== undefined && stateOf(clip) === "missing";
                  }}
                  onError={props.onNotice}
                />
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
              row={clip && panel === null ? { track: clip.track, row: rowOf(clip) } : null}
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
              onChange={change}
              onCancel={() => setDragged(null)}
              onAdd={(track, on) => add(track, on)}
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
