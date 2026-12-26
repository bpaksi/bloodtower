// A beat as clips over time (design decision 0006), whatever it is stored as: a timeline, a chain, a
// composite or one asset. An older beat is measured from its real recordings, by the rules the player
// uses today, so the first edit can store what is already seen and heard. Pure: reading writes nothing.
import {
  type CameraMoveKind,
  type ClipOf,
  type PictureTransition,
  type SourceAsset,
  type Timeline,
  type TimelineClip,
  type TowerPiece,
  TRACKS,
  type Track,
  towerPieceOf,
} from "@dark-tower/pack-core";
import { CAPTION_MIN_MS, CAPTION_MS_PER_CHAR, VISUAL_STEP_MS } from "@dark-tower/stage-player";

export { CAMERA_MOVES as MOVES, PICTURE_TRANSITIONS as TRANSITIONS } from "@dark-tower/pack-core";
export type { Track };
export type Move = CameraMoveKind;

export const TRACK_NAMES: Record<Track, string> = {
  picture: "Picture",
  camera: "Movement",
  visual: "Effects",
  dialogue: "Dialogue",
  mouth: "Mouth",
  ambience: "Ambience",
  music: "Music",
  effects: "Sound effects",
  tower: "Tower",
};

export type TransitionKind = PictureTransition;
export type PictureClip = ClipOf<"picture">;
export type CameraClip = ClipOf<"camera">;
export type VisualClip = ClipOf<"visual">;
export type DialogueClip = ClipOf<"dialogue">;
export type SoundClip = ClipOf<"ambience" | "music" | "effects">;
export type BeatClip = TimelineClip;
export type BeatTimeline = Timeline;

/** What the player does today (`TRANSITION_MS`, `BED_FADE_MS`), written into the clips. */
export const OLD_TRANSITION_MS = 400;
export const OLD_BED_FADE_MS = 600;

export type Assets = Readonly<Record<string, SourceAsset>>;
const lookup = (assets: Assets, id: string): SourceAsset | undefined =>
  Object.hasOwn(assets, id) ? assets[id] : undefined;

/** Who says what in the recording a line has. */
export const recordedParts = (assets: Assets, voice: string | undefined) => {
  const asset = voice === undefined ? undefined : lookup(assets, voice);
  return asset?.type === "atomic" ? asset.parts : undefined;
};

/** A recording's length: `undefined` while nobody has measured it, `null` when it cannot be read. */
export type Lengths = (assetId: string) => number | null | undefined;

export type ReadOptions = {
  lengths: Lengths;
  /** Does the player show this speaker's portrait over the picture? */
  portrayed: (character: string, mood?: string) => boolean;
};

export type BeatReading = {
  /** How the pack stores it. */
  stored: "timeline" | "older" | "empty";
  timeline: BeatTimeline;
  /** Clips whose length is a guess, because there is no recording. */
  guessed: ReadonlySet<string>;
  /** Recordings nobody has measured yet. The lengths are not right until this is empty. */
  unmeasured: string[];
  /** Why it plays but cannot be edited here. */
  stuck: string[];
  /** Every asset read to build this, so a save can tell whether one has changed since. */
  reads: string[];
};

/** How long a caption stays up when nothing else says so. The player's own rule. */
export const readingMs = (text: string): number =>
  Math.max(CAPTION_MIN_MS, [...text].length * CAPTION_MS_PER_CHAR);

/** The words of a line: its caption, or the caption saved beside its recording. */
export function wordsOf(
  assets: Assets,
  clip: { caption?: string | undefined; voice?: string | undefined },
): string | undefined {
  for (const id of [clip.caption, clip.voice && `${clip.voice}.caption`]) {
    const asset = id ? lookup(assets, id) : undefined;
    if (asset?.type === "atomic" && asset.kind === "caption" && asset.text) return asset.text;
  }
  return undefined;
}

/** The words a line's recording has to say: its caption, else the words kept with the voice. */
export function spokenWords(
  assets: Assets,
  clip: { caption?: string | undefined; voice?: string | undefined },
): string | undefined {
  const voice = clip.voice === undefined ? undefined : lookup(assets, clip.voice);
  return wordsOf(assets, clip) ?? ((voice?.type === "atomic" && voice.text) || undefined);
}

type Speaker = { character: string; mood?: string | undefined };
type Transition = "cut" | "fade" | "crossfade" | "wait";
type Step = {
  transition: Transition;
  durationMs?: number | undefined;
  picture?: string;
  ambience?: string;
  music?: string;
  speaker?: Speaker;
  portrait?: string;
  voice?: string;
  effect?: string;
  tower?: string;
  caption?: string;
};

/** Reads one asset tree into the steps the player would play, keeping asset ids. */
class Reader {
  readonly reads = new Set<string>();
  readonly stuck = new Set<string>();
  private readonly path: string[] = [];

  constructor(private readonly assets: Assets) {}

  /** Past pools of one, to an asset. A pool of several pictures or beds stays a pool. */
  private follow(ref: string): { id: string; asset: SourceAsset } | undefined {
    const seen = new Set(this.path);
    let id = ref;
    for (;;) {
      if (seen.has(id)) {
        this.stuck.add("Something in it refers to itself.");
        return undefined;
      }
      seen.add(id);
      this.reads.add(id);
      const asset = lookup(this.assets, id);
      if (asset === undefined) return undefined;
      if (asset.type !== "pool") return { id, asset };
      const [first, ...others] = asset.refs;
      if (first === undefined) return undefined;
      if (others.length > 0) {
        this.stuck.add(
          "One of several pieces inside it is picked at random each time, so it has no single timeline.",
        );
      }
      id = first;
    }
  }

  private add(step: Step, ref: string): void {
    const found = this.follow(ref);
    if (found === undefined) {
      if (lookup(this.assets, ref) === undefined)
        this.stuck.add("It uses a piece this pack no longer has.");
      return;
    }
    const { id, asset } = found;
    if (asset.type !== "atomic") {
      this.stuck.add("It holds a sequence where one piece belongs.");
      return;
    }
    const field = {
      image: "picture",
      portrait: "portrait",
      ambient: "ambience",
      music: "music",
      voice: "voice",
      sfx: "effect",
      caption: "caption",
      tower_cue: "tower",
      mouth_set: undefined,
      data: undefined,
    } as const;
    const name = field[asset.kind];
    if (name !== undefined) step[name] = id;
  }

  steps(ref: string): Step[] {
    const found = this.follow(ref);
    if (found === undefined) {
      if (lookup(this.assets, ref) === undefined)
        this.stuck.add("It uses a piece this pack no longer has.");
      return [];
    }
    const { id, asset } = found;
    const step: Step = { transition: "cut" };
    switch (asset.type) {
      case "atomic":
        this.add(step, id);
        return [step];
      case "composite": {
        const { backdrop, speaker, voice, sfx, tower_cue } = asset.layers;
        for (const layer of [backdrop, voice, sfx, tower_cue])
          if (layer !== undefined) this.add(step, layer);
        if (speaker !== undefined) step.speaker = speaker;
        return [step];
      }
      case "chain": {
        this.path.push(id);
        const out = asset.steps.flatMap((link) =>
          this.steps(link.ref).map((inner, i) =>
            i > 0
              ? inner
              : {
                  ...inner,
                  transition: (link.transition ?? "cut") as Transition,
                  durationMs: link.durationMs ?? inner.durationMs,
                },
          ),
        );
        this.path.pop();
        const first = out[0] ?? step;
        for (const bed of [asset.ambient, asset.music]) if (bed !== undefined) this.add(first, bed);
        return out.length > 0 ? out : [first];
      }
      default:
        this.stuck.add("It holds a timeline inside a sequence.");
        return [];
    }
  }
}

const timelineOf = (asset: SourceAsset | undefined): BeatTimeline | undefined =>
  asset?.type === "timeline" ? { ...asset, clips: asset.clips.map(fitted) } : undefined;
/** A movement with no times of its own lasts as long as its picture, whether or not it says so. */
const fitted = (clip: BeatClip): BeatClip =>
  clip.track === "camera" && clip.startMs === undefined && clip.fit === undefined
    ? { ...clip, fit: true }
    : clip;

/** The pictures an effect can have of its own: where it shows, and a fire cut from another painting. */
export const EFFECT_PARTS = ["mask", "art"] as const;
export type EffectPart = (typeof EFFECT_PARTS)[number];
export const isEffectPart = (value: unknown): value is EffectPart =>
  value === "mask" || value === "art";
/** What a part of an effect is called after its name: "Mist, its mask". */
export const PART_NAMES: Record<EffectPart, string> = { mask: "its mask", art: "its own picture" };

/** Every asset a clip plays. */
export function refsOfClip(clip: BeatClip): string[] {
  switch (clip.track) {
    case "dialogue":
      return [clip.caption, clip.voice].filter((id) => id !== undefined);
    case "camera":
    case "mouth":
      return [];
    case "visual":
      return [clip.mask, clip.art].filter((id) => id !== undefined);
    default:
      return [clip.ref];
  }
}

/** Read what one ref of a beat plays, as clips. An older beat is laid out, never changed. */
export function readBeat(
  ref: string | undefined,
  assets: Assets,
  { lengths, portrayed }: ReadOptions,
): BeatReading {
  const guessed = new Set<string>();
  const unmeasured = new Set<string>();
  const stored = ref === undefined ? undefined : lookup(assets, ref);
  const kept = timelineOf(stored);
  if (ref !== undefined && kept !== undefined) {
    for (const clip of kept.clips) {
      if (clip.track !== "dialogue" || clip.voice === undefined) continue;
      const voice = lookup(assets, clip.voice);
      if (voice?.type === "atomic" && voice.file === undefined) guessed.add(clip.id);
    }
    const reads = new Set([ref, ...kept.clips.flatMap(refsOfClip)]);
    return {
      stored: "timeline",
      timeline: kept,
      guessed,
      unmeasured: [],
      stuck: [],
      reads: [...reads],
    };
  }

  const reader = new Reader(assets);
  const steps = ref === undefined ? [] : reader.steps(ref);
  const { stuck } = reader;
  const clips: BeatClip[] = [];
  const counts = new Map<string, number>();
  const name = (kind: string): string => {
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    return `${kind}-${n}`;
  };
  /** A recording's length, or a guess that is marked as one. */
  const measure = (id: string, guess: number): { ms: number; guess: boolean } => {
    const asset = lookup(assets, id);
    if (asset?.type === "atomic" && asset.file === undefined) return { ms: guess, guess: true };
    const ms = lengths(id);
    if (ms === undefined) unmeasured.add(id);
    if (ms === null) stuck.add("One of its recordings cannot be read, so its length is not known.");
    return ms == null || ms <= 0
      ? { ms: guess, guess: true }
      : { ms: Math.round(ms), guess: false };
  };
  /** A clip that plays on until the next of its kind, or the end. */
  const open = new Map<"picture" | "ambience" | "music", PictureClip | SoundClip>();
  const close = (kind: "picture" | "ambience" | "music", at: number): void => {
    const clip = open.get(kind);
    if (clip === undefined) return;
    clip.durationMs = at - clip.startMs;
    // Replaced at the moment it began: nobody sees or hears it.
    if (clip.durationMs <= 0) clips.splice(clips.indexOf(clip), 1);
    open.delete(kind);
  };

  let at = 0;
  let soundsEnd = 0;
  let line: DialogueClip | undefined;
  let held: { speaker?: Speaker | undefined; caption?: string | undefined } = {};
  for (const step of steps) {
    const words = step.caption && lookup(assets, step.caption);
    const reading =
      words && words.type === "atomic" && words.text ? readingMs(words.text) : CAPTION_MIN_MS;
    const voice =
      step.voice === undefined
        ? undefined
        : measure(step.voice, readingMs(wordsOf(assets, { voice: step.voice }) ?? ""));
    const ms =
      step.durationMs ??
      voice?.ms ??
      (step.caption !== undefined
        ? reading
        : (step.picture ?? step.portrait ?? step.speaker)
          ? VISUAL_STEP_MS
          : 0);

    if (step.picture !== undefined) {
      const first = !clips.some((clip) => clip.track === "picture");
      close("picture", at);
      const kind: TransitionKind =
        step.transition === "fade" || (step.transition === "crossfade" && first)
          ? "through-black"
          : step.transition === "crossfade"
            ? "crossfade"
            : "cut";
      const clip: PictureClip = {
        id: name("picture"),
        track: "picture",
        ref: step.picture,
        startMs: at,
        durationMs: 0,
        ...(kind === "cut" ? {} : { in: { kind, durationMs: OLD_TRANSITION_MS } }),
      };
      clips.push(clip);
      open.set("picture", clip);
    }
    for (const track of ["ambience", "music"] as const) {
      const bed = step[track];
      if (bed === undefined || (open.get(track) as SoundClip | undefined)?.ref === bed) continue;
      close(track, at);
      const clip: SoundClip = {
        id: name(track),
        track,
        ref: bed,
        startMs: at,
        durationMs: 0,
        fadeInMs: OLD_BED_FADE_MS,
      };
      clips.push(clip);
      open.set(track, clip);
    }

    // `wait` keeps the speaker and the caption of the step before under the new one.
    const now =
      step.transition === "wait"
        ? { speaker: step.speaker ?? held.speaker, caption: step.caption ?? held.caption }
        : { speaker: step.speaker, caption: step.caption };
    const same =
      line !== undefined &&
      step.transition === "wait" &&
      step.voice === undefined &&
      step.caption === undefined &&
      step.speaker === undefined;
    held = now;
    if (step.portrait !== undefined)
      stuck.add("It shows a portrait with nobody speaking, which a timeline cannot hold.");
    if (same && line !== undefined) line.durationMs += ms;
    else {
      line = undefined;
      const seen = now.speaker && portrayed(now.speaker.character, now.speaker.mood);
      if (step.voice !== undefined || now.caption !== undefined) {
        if (ms > 0) {
          line = {
            id: name("line"),
            track: "dialogue",
            ...(now.caption === undefined ? {} : { caption: now.caption }),
            ...(step.voice === undefined ? {} : { voice: step.voice }),
            startMs: at,
            durationMs: ms,
          };
          clips.push(line);
          if (voice?.guess) guessed.add(line.id);
          if (seen && now.speaker) {
            clips.push({
              id: name("mouth"),
              track: "mouth",
              follows: line.id,
              character: now.speaker.character,
              ...(now.speaker.mood === undefined ? {} : { mood: now.speaker.mood }),
            });
          }
        }
      } else if (seen && ms > 0) {
        stuck.add("Someone is on screen without a line, which a timeline cannot hold.");
      }
    }

    if (step.effect !== undefined) {
      const { ms: length, guess } = measure(step.effect, CAPTION_MIN_MS);
      const busy = clips.filter(
        (clip): clip is SoundClip =>
          clip.track === "effects" && clip.startMs + clip.durationMs > at,
      );
      const row = busy.length === 0 ? 0 : Math.max(...busy.map((clip) => clip.row ?? 0)) + 1;
      const clip: SoundClip = {
        id: name("effect"),
        track: "effects",
        ...(row === 0 ? {} : { row }),
        ref: step.effect,
        startMs: at,
        durationMs: length,
      };
      clips.push(clip);
      if (guess) guessed.add(clip.id);
      soundsEnd = Math.max(soundsEnd, at + length);
    }
    if (step.tower !== undefined) {
      clips.push({
        id: name("tower"),
        track: "tower",
        ref: step.tower,
        startMs: at,
        durationMs: TOWER_CLIP_MS,
      });
      soundsEnd = Math.max(soundsEnd, at + TOWER_CLIP_MS);
    }
    at += ms;
  }
  // A sound is never cut short by the last step ending. A bed alone has no length of its own.
  const only = clips.length > 0 && Math.max(at, soundsEnd) === 0;
  const durationMs = only ? BED_ALONE_MS : Math.max(at, soundsEnd);
  for (const kind of ["picture", "ambience", "music"] as const) close(kind, durationMs);
  return {
    stored: clips.length === 0 && stuck.size === 0 ? "empty" : "older",
    timeline: { type: "timeline", durationMs, clips },
    guessed,
    unmeasured: [...unmeasured],
    stuck: [...stuck],
    reads: [...reader.reads],
  };
}

/** A cue is a moment. It is drawn this long so that it can be seen and chosen. */
export const TOWER_CLIP_MS = 1000;
/** An ambience or music with nothing beside it plays until the next beat. */
export const BED_ALONE_MS = 10_000;

export const clipOf = (timeline: BeatTimeline, id: string | null): BeatClip | undefined =>
  timeline.clips.find((clip) => clip.id === id);

/** When a clip starts and ends, with the ones that take their time from another. */
export function spanOf(clip: BeatClip, timeline: BeatTimeline): { start: number; end: number } {
  if (
    clip.track === "mouth" ||
    (clip.track === "camera" && clip.fit) ||
    (clip.track === "visual" && clip.startMs === undefined)
  ) {
    const other = clipOf(timeline, clip.track === "mouth" ? clip.follows : clip.picture);
    if (other?.track === "picture" || other?.track === "dialogue")
      return { start: other.startMs, end: other.startMs + other.durationMs };
  }
  const start = "startMs" in clip ? (clip.startMs ?? 0) : 0;
  return { start, end: start + ("durationMs" in clip ? (clip.durationMs ?? 0) : 0) };
}

/** What a Tower clip does. Lights, sounds and drums each have a row; an old word for a cue has its own. */
export const TOWER_LANES = ["lights", "sound", "drums", "word"] as const;
export type TowerLane = (typeof TOWER_LANES)[number];
export const LANE_NAMES: Record<TowerLane, string> = {
  lights: "Tower lights",
  sound: "Tower sounds",
  drums: "Tower drums",
  word: "Tower",
};

/** What a cue makes the Tower do, through any pools on the way: the first piece found, as the pack's rules read it. */
export function towerPieceIn(
  ref: string,
  assets: Assets,
  seen = new Set<string>(),
): TowerPiece | undefined {
  if (seen.has(ref)) return undefined;
  seen.add(ref);
  const asset = lookup(assets, ref);
  if (asset?.type === "pool") {
    for (const id of asset.refs) {
      const found = towerPieceIn(id, assets, seen);
      if (found) return found;
    }
    return undefined;
  }
  return asset?.type === "atomic" && asset.kind === "tower_cue" ? towerPieceOf(asset) : undefined;
}
export const laneOf = (clip: BeatClip, assets: Assets): TowerLane | undefined =>
  clip.track === "tower" ? (towerPieceIn(clip.ref, assets)?.kind ?? "word") : undefined;

export type TimelineRow = {
  track: Track;
  row: number;
  /** Of a Tower row: what its clips do. */
  lane?: TowerLane | undefined;
  label: string;
  clips: BeatClip[];
};
/** One row's own name, for a list of them. */
export const rowKey = ({ track, row, lane }: Pick<TimelineRow, "track" | "row" | "lane">): string =>
  `${track}-${lane ?? row}`;

/** The rows in use, top to bottom. A row is there because something is on it. */
export function rowsOfBeat(timeline: BeatTimeline, assets: Assets): TimelineRow[] {
  const starts = (clip: BeatClip) => spanOf(clip, timeline).start;
  return TRACKS.flatMap((track): TimelineRow[] => {
    const clips = timeline.clips
      .filter((clip) => clip.track === track)
      .sort((a, b) => starts(a) - starts(b));
    if (track === "tower")
      return TOWER_LANES.flatMap((lane) => {
        const own = clips.filter((clip) => laneOf(clip, assets) === lane);
        return own.length === 0
          ? []
          : [{ track, row: 0, lane, label: LANE_NAMES[lane], clips: own }];
      });
    const row = (clip: BeatClip) => ("row" in clip ? (clip.row ?? 0) : 0);
    return [...new Set(clips.map(row))]
      .sort((a, b) => a - b)
      .map((n, i) => ({
        track,
        row: n,
        label: i === 0 ? TRACK_NAMES[track] : `${TRACK_NAMES[track]} ${i + 1}`,
        clips: clips.filter((clip) => row(clip) === n),
      }));
  });
}

export type PieceState = "missing" | "draft" | "final";

/** A clip's state, from what it plays. A movement has none of its own. */
export function stateOfClip(
  clip: BeatClip,
  timeline: BeatTimeline,
  stateOf: (assetId: string) => PieceState,
): PieceState | null {
  if (clip.track === "camera") return null;
  if (clip.track === "mouth") {
    const line = clipOf(timeline, clip.follows);
    return line === undefined ? "missing" : stateOfClip(line, timeline, stateOf);
  }
  const states = refsOfClip(clip).map(stateOf);
  // Most effects are drawn by the player and play no file.
  if (clip.track === "visual" && states.length === 0) return null;
  return states.includes("missing") || states.length === 0
    ? "missing"
    : states.includes("draft")
      ? "draft"
      : "final";
}
