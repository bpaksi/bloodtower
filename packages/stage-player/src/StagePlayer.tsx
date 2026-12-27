"use client";
// <StagePlayer />: renders the four presentation channels for the beat it is given. The same
// component dresses Bloodtower's Story board and auditions beats in Artdesign's previewer.
import {
  type CameraMove,
  clipsOn,
  nextBeat,
  type PictureIn,
  positionAt,
  speaksAt,
  type Timeline,
} from "@dark-tower/pack-core";
import {
  type ComponentProps,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { cameraFrames, cameraTransform } from "./camera.ts";
import { castTimeline } from "./cast.ts";
import {
  advance,
  BED_FADE_MS,
  type BedChannel,
  type BedState,
  bedGain,
  type CarriedBed,
  DUCK_GAIN,
  dropCarried,
  goTo,
  type Handover,
  type HeldMedia,
  hasAudioTransition,
  hasVisualTransition,
  initialStageState,
  releaseBeds,
  type StageState,
  settle,
  startBeat,
  stepDwellMs,
  timelineEnded,
  voiceEnded,
} from "./controller.ts";
import { errorText, isAbort, mediaErrorOf, type StageErrorCode } from "./errors.ts";
import type { StageFoe } from "./frame.ts";
import {
  LIPSYNC_TICK_MS,
  lineTiming,
  type MouthCue,
  type MouthShape,
  mouthFrameOfShape,
  shapeAt,
  timingKey,
} from "./lipsync.ts";
import type { PageSize } from "./living/bats.ts";
import { HeldPicture, reducedMotion, SpeakerFigure } from "./parts.tsx";
import { planAsset, type StageLibrary, type StageMedia, type StageTimeline } from "./plan.ts";
import { MOUTH_FRAME_MS, mouthFrame, OLD_MOUTH_FRAMES, resolveSpeaker } from "./portrait.ts";
import {
  filesOf,
  type TimelineHandle,
  type TimelineLine,
  TimelinePlayer,
} from "./TimelinePlayer.tsx";

export { BED_FADE_MS } from "./controller.ts";
export { mediaErrorOf, type StageErrorCode } from "./errors.ts";

/** How long a visual crossfade or fade runs before the outgoing layer is dropped. */
export const TRANSITION_MS = 400;
const RAMP_TICK_MS = 50;

export type StagePlayerBeat = {
  readonly id: string;
  /** The asset the beat resolved to; leave it out for a beat that resolved to nothing. */
  readonly ref?: string | undefined;
  /** The beat this one closes (its beds fade out). Defaults to the `x.leave` → `x.enter` pairing. */
  readonly exits?: string | undefined;
  /** Change it to replay the same beat and ref. */
  readonly key?: string | number | undefined;
  /**
   * How long ago it began, for a page that opens while it plays. It joins where the beat is now.
   * Read once, when the beat starts here.
   */
  readonly elapsedMs?: number | undefined;
};

export type StagePlayerProps = {
  /** The pack's assets and characters. Keep it stable (memoize it): a new object replays the beat. */
  readonly library: StageLibrary;
  readonly beat?: StagePlayerBeat | undefined;
  /** Seed for pool draws. */
  readonly seed?: string | undefined;
  /** Which draw from each pool. The preview's "Next variant" moves it on from here. */
  readonly variant?: number | undefined;
  /** Simulated mood for every speaker: `""` shows the default, `undefined` the authored mood. */
  readonly mood?: string | undefined;
  readonly muted?: boolean | undefined;
  /** Freeze the timeline clock and WebGL/RAF loop without unmounting (#1365). */
  readonly paused?: boolean | undefined;
  /** Play a timeline's movements, and the camera moves saved on pictures. Off unless asked. */
  readonly cameraMoves?: boolean | undefined;
  /** Step through the chain on its own timing (default). Off, it waits for "Step". */
  readonly autoAdvance?: boolean | undefined;
  /** Show the preview controls (mute, step, replay, mood, variant). */
  readonly controls?: boolean | undefined;
  /**
   * The size of the page, asked for each frame: bats then fly only where they fit it. A change of
   * size replays nothing.
   */
  readonly page?: (() => PageSize) | undefined;
  /** Optional runtime transparent foe composited into the active beat's `foeSlot` (#1410). */
  readonly foe?: StageFoe | undefined;
  readonly className?: string | undefined;
  readonly onBeatEnd?: ((beatId: string) => void) | undefined;
  /** A step asks for a tower cue. The player never drives the tower itself. */
  readonly onTowerCue?: ((cue: string) => void) | undefined;
  /** Every problem the player meets, with its error code. Defaults to `console.error`. */
  readonly onError?: ((message: string, code: StageErrorCode) => void) | undefined;
  /**
   * Which timeline plays now: the beat's own, then each one an ending leads to. `undefined` for a
   * beat without one. Called before the browser draws it.
   */
  readonly onTimeline?: ((now: StageTimeline | undefined) => void) | undefined;
  /** The beat's first picture is about to show: its clock runs from here. Not for a late join. */
  readonly onBeatStart?: ((beatId: string) => void) | undefined;
  /** The line of a timeline on show changed; `undefined` between lines and after its beat. */
  readonly onLine?: ((line: TimelineLine | undefined) => void) | undefined;
};

/** A timeline whose first picture comes in the way the ending before it says. */
function arriving(timeline: Timeline, into: PictureIn | undefined): Timeline {
  const first = clipsOn(timeline, "picture")[0];
  if (into === undefined || first === undefined) return timeline;
  return {
    ...timeline,
    clips: timeline.clips.map((clip) =>
      clip.id === first.id && clip.track === "picture"
        ? {
            ...clip,
            in:
              into.kind === "cut"
                ? into
                : { ...into, durationMs: Math.min(into.durationMs, clip.durationMs) },
          }
        : clip,
    ),
  };
}

type PlayerState = {
  readonly stage: StageState;
  readonly playId: number;
  /** Beat identity currently mounted in TimelinePlayer (#1410). */
  readonly beatIdentity?: string | undefined;
};

type Action =
  | {
      readonly type: "start";
      readonly beatId: string;
      readonly beatIdentity: string;
      readonly exits?: string | undefined;
      readonly steps: StageState["steps"];
      readonly timeline?: StageTimeline | undefined;
      readonly handover?: Handover | undefined;
    }
  | {
      readonly type: "go-to";
      readonly playId: number;
      readonly timeline: StageTimeline;
      readonly handover: Handover | undefined;
    }
  | { readonly type: "timeline-ended"; readonly playId: number }
  | { readonly type: "release"; readonly channel: BedChannel }
  | { readonly type: "drop-carried"; readonly key: string }
  | { readonly type: "advance" }
  | { readonly type: "voice-ended" }
  | { readonly type: "settle"; readonly part: "visual" | "audio" };

function reducer(state: PlayerState, action: Action): PlayerState {
  switch (action.type) {
    case "start":
      return {
        playId: state.playId + 1,
        beatIdentity: action.beatIdentity,
        stage: startBeat(state.stage, {
          beatId: action.beatId,
          steps: action.steps,
          exits: action.exits,
          timeline: action.timeline,
          handover: action.handover,
        }),
      };
    case "go-to":
      return action.playId === state.playId
        ? {
            ...state,
            playId: state.playId + 1,
            stage: goTo(state.stage, action.timeline, action.handover),
          }
        : state;
    case "timeline-ended":
      return action.playId === state.playId
        ? { ...state, stage: timelineEnded(state.stage) }
        : state;
    case "release":
      return { ...state, stage: releaseBeds(state.stage, action.channel) };
    case "drop-carried":
      return { ...state, stage: dropCarried(state.stage, action.key) };
    case "advance":
      return { ...state, stage: advance(state.stage) };
    case "voice-ended":
      return { ...state, stage: voiceEnded(state.stage) };
    case "settle":
      return { ...state, stage: settle(state.stage, action.part) };
  }
}

/** Keeps a callback's latest value without re-running effects that use it. */
function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** Ramps an element's volume to `target` over `ms`. */
function useRampedVolume(
  ref: RefObject<HTMLAudioElement | null>,
  target: number,
  ms: number,
): void {
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const start = el.volume;
    const goal = Math.min(1, Math.max(0, target));
    if (start === goal) return;
    const ticks = Math.max(1, Math.ceil(ms / RAMP_TICK_MS));
    let tick = 0;
    const timer = setInterval(() => {
      tick += 1;
      el.volume = tick >= ticks ? goal : start + ((goal - start) * tick) / ticks;
      if (tick >= ticks) clearInterval(timer);
    }, RAMP_TICK_MS);
    return () => clearInterval(timer);
  }, [ref, target, ms]);
}

type StageAudioProps = {
  /** Set to the element, for a host that reads its clock. */
  readonly audioRef?: RefObject<HTMLAudioElement | null> | undefined;
  readonly channel: string;
  readonly media: StageMedia;
  readonly url: string;
  readonly loop?: boolean;
  /** Volume on mount; beds start silent and ramp up. */
  readonly startVolume: number;
  /** Where in its file to start, in seconds, read as it mounts. */
  readonly startAt?: (() => number | undefined) | undefined;
  /** How long a change of `gain` takes. Defaults to `BED_FADE_MS`. */
  readonly fadeMs?: number | undefined;
  readonly gain: number;
  readonly muted: boolean;
  readonly status?: BedState["status"] | undefined;
  readonly onEnded?: (() => void) | undefined;
  /** Called once for a `play()` rejection and for every media `error` event. */
  readonly onPlayError: (message: string, code: StageErrorCode) => void;
};

function StageAudio(props: StageAudioProps) {
  const ref = useRef<HTMLAudioElement>(null);
  useImperativeHandle<HTMLAudioElement | null, HTMLAudioElement | null>(
    props.audioRef,
    () => ref.current,
    [],
  );
  const latest = useLatest(props);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const { channel, media, startVolume, muted, onPlayError } = latest.current;
    el.volume = startVolume;
    const from = latest.current.startAt?.();
    if (from !== undefined && from > 0) el.currentTime = from;
    el.muted = muted;
    let tornDown = false;
    const failed = (err: unknown) => {
      // The player took this sound off the stage before it started (unmount, another beat, a
      // StrictMode re-run). Nothing is lost, so it is a debug line (decision 0003).
      // The browser may reject before the teardown below has run, once the element is gone.
      if (isAbort(err) && (tornDown || !el.isConnected)) {
        console.debug(`stage-player: ${channel} \`${media.id}\` play() was interrupted`);
        return;
      }
      onPlayError(
        `stage-player: ${channel} \`${media.id}\` could not play (STAGE_MEDIA_PLAY): ${errorText(err)}`,
        "STAGE_MEDIA_PLAY",
      );
    };
    try {
      // Browsers block autoplay until a gesture; that rejection is a real error to show.
      el.play()?.catch(failed);
    } catch (err) {
      failed(err);
    }
    return () => {
      tornDown = true;
      el.pause();
    };
  }, [latest]);
  // A file that fails to load or decode mid-play fires `error`, never `ended`.
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const onError = () => {
      const { channel, media, onPlayError } = latest.current;
      const { code, message } = mediaErrorOf(channel, media.id, el.error);
      onPlayError(message, code);
    };
    el.addEventListener("error", onError);
    return () => el.removeEventListener("error", onError);
  }, [latest]);
  useEffect(() => {
    if (ref.current !== null) ref.current.muted = props.muted;
  }, [props.muted]);
  useRampedVolume(ref, props.gain, props.fadeMs ?? BED_FADE_MS);
  return (
    // biome-ignore lint/a11y/useMediaCaption: captions are drawn by the stage channel, not a <track>.
    <audio
      ref={ref}
      src={props.url}
      loop={props.loop}
      preload="auto"
      data-channel={props.channel}
      data-asset-id={props.media.id}
      data-status={props.status}
      onEnded={props.onEnded}
    />
  );
}

type BackdropImageProps = ComponentProps<"img"> & {
  readonly camera?: CameraMove | undefined;
  /** Changes when the beat starts again, so the move starts again. */
  readonly playId: number;
};

/** A backdrop picture, playing its camera move. Under reduced motion it holds the first frame. */
function BackdropImage({ camera, playId, ...img }: BackdropImageProps) {
  const ref = useRef<HTMLImageElement>(null);
  const first = camera?.keyframes[0];
  // biome-ignore lint/correctness/useExhaustiveDependencies: playId restarts the same move.
  useEffect(() => {
    const el = ref.current;
    if (el === null || camera === undefined || reducedMotion()) return;
    // A browser without Web Animations shows the first frame.
    const animation = el.animate?.(cameraFrames(camera), {
      duration: camera.durationMs,
      easing: "ease-in-out",
      fill: "forwards",
    });
    return () => animation?.cancel();
  }, [camera, playId]);
  return (
    <img
      ref={ref}
      {...img}
      alt=""
      style={first === undefined ? undefined : { transform: cameraTransform(first) }}
    />
  );
}

type CarriedAudioProps = {
  readonly bed: CarriedBed;
  readonly url: string;
  readonly gain: number;
  readonly muted: boolean;
  readonly onGone: () => void;
  readonly onPlayError: StageAudioProps["onPlayError"];
};

/** An ambience or music a timeline left sounding, from where it was, until a beat replaces it. */
function CarriedAudio({ bed, url, gain, muted, onGone, onPlayError }: CarriedAudioProps) {
  const { status, fadeMs } = bed;
  const gone = useLatest(onGone);
  useEffect(() => {
    if (status !== "fading-out") return;
    const timer = setTimeout(() => gone.current(), fadeMs);
    return () => clearTimeout(timer);
  }, [status, fadeMs, gone]);
  return (
    <StageAudio
      channel={bed.channel}
      media={bed.media}
      url={url}
      loop
      startVolume={muted ? 0 : bed.gain}
      startAt={() => bed.position}
      fadeMs={fadeMs}
      gain={gain}
      muted={muted}
      status={status}
      onPlayError={onPlayError}
    />
  );
}

export function StagePlayer(props: StagePlayerProps) {
  const { library, beat, seed, autoAdvance = true, controls = false } = props;
  const [{ stage, playId, beatIdentity: activeBeatIdentity }, dispatch] = useReducer(
    reducer,
    undefined,
    (): PlayerState => ({
      stage: initialStageState(),
      playId: 0,
    }),
  );
  const [muted, setMuted] = useState(props.muted ?? false);
  const [variant, setVariant] = useState(props.variant ?? 0);
  const [mood, setMood] = useState<string | undefined>(props.mood);
  /** The play whose timeline has a voice speaking. */
  const [talkingPlay, setTalkingPlay] = useState<number>();
  /** The play one of whose pictures hides the picture held under it. */
  const [coveredPlay, setCoveredPlay] = useState<number>();
  const [replay, setReplay] = useState(0);
  useEffect(() => setMuted(props.muted ?? false), [props.muted]);
  useEffect(() => setVariant(props.variant ?? 0), [props.variant]);
  useEffect(() => setMood(props.mood), [props.mood]);

  const report = useLatest((message: string, code: StageErrorCode) => {
    if (props.onError !== undefined) props.onError(message, code);
    else console.error(`[${code}] ${message}`);
  });
  const onBeatEnd = useLatest(props.onBeatEnd);
  const onTowerCue = useLatest(props.onTowerCue);
  const onLine = useLatest(props.onLine);
  const onTimeline = useLatest(props.onTimeline);
  const onBeatStart = useLatest(props.onBeatStart);

  const root = useRef<HTMLDivElement>(null);
  const timelineHandle = useRef<TimelineHandle>(null);
  /** The beat whose timeline is on, which owns the beds it hands over. */
  const playingBeat = useRef("");
  /** Where a bed of the channels has got to, so the same file carries on and does not start again. */
  const positionOf = (address: string): number | undefined =>
    [...(root.current?.querySelectorAll<HTMLAudioElement>("audio[loop]") ?? [])].find(
      (el) =>
        el.getAttribute("src") === address && !el.paused && el.closest("[data-timeline]") === null,
    )?.currentTime;

  const url = (m: StageMedia | undefined): string | undefined =>
    m?.file === undefined ? undefined : (library.resolveUrl?.(m.file) ?? m.file);

  const { assets } = library;
  const assetOf = useCallback(
    (id: string) => (Object.hasOwn(assets, id) ? assets[id] : undefined),
    [assets],
  );

  // A new beat (or a replay, or a new variant to audition) plans its asset and starts it.
  const beatId = beat?.id;
  const beatRef = beat?.ref;
  const beatExits = beat?.exits;
  const beatKey = beat?.key;
  const beatIdentity =
    beatId === undefined ? undefined : `${beatId}|${beatRef ?? ""}|${String(beatKey ?? "")}`;
  const elapsed = useLatest(beat?.elapsedMs);
  const latestFoe = useLatest(props.foe);
  // Keep the outgoing beat's foe intact during renders where `beat` and `foe` change together,
  // so `handover()` captures the outgoing beat's foe before the new beat commits (#1410).
  const lastSameBeatFoe = useRef<StageFoe | undefined>(props.foe);
  const sameBeat = beatIdentity !== undefined && beatIdentity === activeBeatIdentity;
  if (sameBeat) {
    lastSameBeatFoe.current = props.foe;
  }
  const activeTimelineFoe = sameBeat ? props.foe : lastSameBeatFoe.current;
  // biome-ignore lint/correctness/useExhaustiveDependencies: beat.key and Replay are the triggers that re-run the same beat.
  useEffect(() => {
    if (beatId === undefined || beatIdentity === undefined) return;
    const plan =
      beatRef === undefined
        ? { steps: [], issues: [] }
        : planAsset(library, beatRef, { seed, variant });
    for (const issue of plan.issues) report.current(issue, "STAGE_ASSET");
    // A page that opens late joins the beat its endings have led to by now.
    const now =
      plan.timeline === undefined || elapsed.current === undefined
        ? undefined
        : positionAt(assetOf, plan.timeline.id, elapsed.current);
    const handover = timelineHandle.current?.handover(playingBeat.current);
    lastSameBeatFoe.current = latestFoe.current;
    dispatch({
      type: "start",
      beatId,
      beatIdentity,
      exits: beatExits,
      steps: plan.steps,
      timeline:
        now === undefined
          ? plan.timeline
          : { id: now.ref, timeline: now.timeline, join: { ms: now.ms, round: now.round } },
      // Read before the timeline goes: its picture stays up and its beds play on.
      handover,
    });
    playingBeat.current = beatId;
  }, [
    library,
    beatId,
    beatRef,
    beatExits,
    beatKey,
    beatIdentity,
    seed,
    variant,
    replay,
    report,
    elapsed,
    latestFoe,
    assetOf,
  ]);

  // Before the browser draws, so nothing of one timeline shows under the words of another.
  const timelineOn = stage.timeline;
  useLayoutEffect(() => {
    if (playId > 0) onTimeline.current?.(timelineOn);
  }, [playId, timelineOn, onTimeline]);
  // A beat of steps starts at once. A timeline says so itself, when its pictures are there.
  const startedBeat = stage.beatId;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each play starts once.
  useEffect(() => {
    if (playId > 0 && startedBeat !== undefined && timelineOn === undefined) {
      onBeatStart.current?.(startedBeat);
    }
  }, [playId, onBeatStart]);

  // What the ending leads to is fetched while this beat plays, so it starts with no gap.
  const ahead = useRef<unknown[]>([]);
  useEffect(() => {
    const next = timelineOn && nextBeat(assetOf, timelineOn.timeline);
    if (next === undefined) return;
    const cast = castTimeline(next.timeline, library, { seed, variant, mood });
    const pictures = [...cast.pictures.values()].flatMap((picture) =>
      filesOf(picture).map((address) => {
        const image = new Image();
        if (picture.living) image.crossOrigin = "anonymous";
        image.src = address;
        return image;
      }),
    );
    const voices = [...cast.lines.values()].flatMap((one) => (one.voice ? [one.voice] : []));
    const sounds = [...cast.sounds.values(), ...voices].map((one) => {
      const sound = new Audio();
      sound.preload = "auto";
      sound.src = one.url;
      return sound;
    });
    // Held until the next one has them. A file that fails is told when it plays.
    ahead.current = [...pictures, ...sounds];
  }, [timelineOn, library, assetOf, seed, variant, mood]);

  /** The timeline is over: its ending plays, or the beat is done. */
  const timelineDone = (from: StageTimeline) => {
    const next = nextBeat(assetOf, from.timeline);
    if (next === undefined) {
      dispatch({ type: "timeline-ended", playId });
      return;
    }
    dispatch({
      type: "go-to",
      playId,
      timeline: { id: next.ref, timeline: arriving(next.timeline, next.in), over: true },
      handover: timelineHandle.current?.handover(playingBeat.current),
    });
  };

  const step = stage.index >= 0 ? stage.steps[stage.index] : undefined;

  // Auto-advance on the step's own timing; a voice step waits for its line to end.
  useEffect(() => {
    if (!autoAdvance || stage.finished || step === undefined) return;
    const dwell = stepDwellMs(step);
    if (dwell === "voice" && stage.voicePlaying) return;
    const timer = setTimeout(() => dispatch({ type: "advance" }), dwell === "voice" ? 0 : dwell);
    return () => clearTimeout(timer);
  }, [autoAdvance, stage.finished, stage.voicePlaying, step]);

  const endedFor = useRef(0);
  useEffect(() => {
    if (
      !stage.finished ||
      playId === 0 ||
      endedFor.current === playId ||
      stage.beatId === undefined
    )
      return;
    endedFor.current = playId;
    onBeatEnd.current?.(stage.beatId);
  }, [stage.finished, stage.beatId, playId, onBeatEnd]);

  // Fire each step's tower cue once, when the step starts.
  useEffect(() => {
    const cue = step?.towerCue?.cue;
    if (cue !== undefined) onTowerCue.current?.(cue);
  }, [step, onTowerCue]);

  // Each transition gets its full window: a newer one (a new backdrop, frame or bed object)
  // clears the older timer and starts its own, so it is never settled early.
  const backdropLayer = stage.backdrop;
  const stageLayer = stage.stage;
  useEffect(() => {
    if (
      !hasVisualTransition({ ...initialStageState(), backdrop: backdropLayer, stage: stageLayer })
    ) {
      return;
    }
    const timer = setTimeout(() => dispatch({ type: "settle", part: "visual" }), TRANSITION_MS);
    return () => clearTimeout(timer);
  }, [backdropLayer, stageLayer]);
  const ambientBed = stage.ambient;
  const musicBed = stage.music;
  useEffect(() => {
    if (!hasAudioTransition({ ...initialStageState(), ambient: ambientBed, music: musicBed }))
      return;
    const timer = setTimeout(() => dispatch({ type: "settle", part: "audio" }), BED_FADE_MS);
    return () => clearTimeout(timer);
  }, [ambientBed, musicBed]);

  // The speaker: mood-aware portrait plus the mouth set laid on its anchor.
  const frame = stage.stage;
  const authored = frame?.step.speaker;
  const resolved = useMemo(() => {
    if (authored === undefined) return undefined;
    const speakerMood = mood === undefined ? authored.mood : mood === "" ? undefined : mood;
    return resolveSpeaker(
      library,
      { character: authored.character, mood: speakerMood },
      { seed, variant },
    );
  }, [library, authored, mood, seed, variant]);
  useEffect(() => {
    for (const issue of resolved?.issues ?? []) report.current(issue, "STAGE_CHARACTER");
  }, [resolved, report]);
  const speaker = resolved?.speaker;

  const voice = frame?.step.voice;
  const voiceUrl = url(voice);

  // The line's lip-sync timing, when the host can load it.
  const timed = speaker === undefined || voice?.file === undefined ? undefined : voice;
  const voiceKey = timed && timingKey(timed);
  const [loaded, setLoaded] = useState<{ key: string; cues: readonly MouthCue[] }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the voice.
  useEffect(() => {
    setLoaded(undefined);
    if (timed === undefined || voiceKey === undefined) return;
    let live = true;
    lineTiming(library, timed).then(
      (timing) => {
        if (live && timing !== undefined) setLoaded({ key: voiceKey, cues: timing.cues });
      },
      (err: unknown) => {
        const message = `stage-player: no lip-sync timing for \`${timed.file}\`: ${errorText(err)}`;
        // Logged even when the line or the player is gone, so no error is lost (decision 0003).
        console.error(`[STAGE_VOICE_TIMING] ${message}`);
        if (live) report.current(message, "STAGE_VOICE_TIMING");
      },
    );
    return () => {
      live = false;
    };
  }, [voiceKey, library, report]);
  const cues = loaded?.key === voiceKey && loaded?.cues.length ? loaded.cues : undefined;

  const talking = stage.voicePlaying && speaker !== undefined;
  const voiceElement = useRef<HTMLAudioElement>(null);
  const [talkMs, setTalkMs] = useState(0);
  const [shape, setShape] = useState<MouthShape>("REST");
  /** Another speaker has this part of the recording. */
  const [others, setOthers] = useState(false);
  const voiceParts = voice?.parts;
  const who = speaker?.character;
  useEffect(() => {
    setTalkMs(0);
    setShape("REST");
    if (!talking) return;
    const turn = () => {
      const at = voiceElement.current?.currentTime ?? 0;
      setOthers(who !== undefined && !speaksAt(voiceParts, who, at * 1000));
      return at;
    };
    turn();
    const timer =
      cues === undefined
        ? setInterval(() => {
            turn();
            setTalkMs((ms) => ms + MOUTH_FRAME_MS);
          }, MOUTH_FRAME_MS)
        : setInterval(() => setShape(shapeAt(cues, turn())), LIPSYNC_TICK_MS);
    return () => clearInterval(timer);
  }, [talking, cues, voiceParts, who]);
  const speaking = talking && !others;
  const shownShape = cues === undefined ? undefined : speaking ? shape : "REST";
  const frames = speaker?.placed?.mouths?.frames ?? speaker?.frames ?? OLD_MOUTH_FRAMES;
  const mouth =
    shownShape === undefined ? mouthFrame(talkMs, speaking) : mouthFrameOfShape(shownShape, frames);

  // A voice with no file can never end; report it and let the chain go on.
  useEffect(() => {
    if (voice !== undefined && voiceUrl === undefined && stage.voicePlaying) {
      report.current(
        `stage-player: voice \`${voice.id}\` has no file to play.`,
        "STAGE_VOICE_NO_FILE",
      );
      dispatch({ type: "voice-ended" });
    }
  }, [voice, voiceUrl, stage.voicePlaying, report]);

  const moods =
    speaker === undefined
      ? []
      : Object.keys(library.characters?.[speaker.character]?.presentation.moods ?? {});

  const backdrop = stage.backdrop;
  const flatUrl = (media: HeldMedia | undefined) =>
    media?.poses === undefined ? url(media) : undefined;
  const backdropUrl = flatUrl(backdrop?.media);
  const previousBackdropUrl = flatUrl(backdrop?.previous);
  const standalonePortraitUrl = url(frame?.step.portrait);
  const sfx = frame?.step.sfx;
  const sfxUrl = url(sfx);

  // A timeline's voice lowers the beds that are not its own too.
  const lowered = stage.voicePlaying || talkingPlay === playId;
  const covered = coveredPlay === playId;
  const onPlayError = (message: string, code: StageErrorCode) => report.current(message, code);
  const bed = (channel: BedChannel) => {
    const state = stage[channel];
    if (state === undefined) return null;
    const current = url(state.media);
    const previous = url(state.previous);
    return (
      <>
        {current !== undefined && (
          <StageAudio
            key={`${channel}:${state.media.id}`}
            channel={channel}
            media={state.media}
            url={current}
            loop
            startVolume={0}
            startAt={() => positionOf(current)}
            gain={bedGain({ ...stage, voicePlaying: lowered }, channel, { muted })}
            muted={muted}
            status={state.status}
            onPlayError={onPlayError}
          />
        )}
        {state.previous !== undefined && previous !== undefined && (
          <StageAudio
            key={`${channel}:${state.previous.id}`}
            channel={`${channel}-leaving`}
            media={state.previous}
            url={previous}
            loop
            startVolume={0}
            gain={0}
            muted={muted}
            onPlayError={onPlayError}
          />
        )}
      </>
    );
  };

  return (
    <div
      ref={root}
      className={["stage-player", props.className].filter(Boolean).join(" ")}
      data-stage-player=""
      data-beat={stage.beatId}
      data-step={stage.index}
      data-paused={props.paused ? "true" : undefined}
    >
      <div className="stage-backdrop" data-channel="backdrop">
        {backdrop?.previous?.poses !== undefined && (
          <HeldPicture
            key={`prev:${backdrop.previous.id}`}
            media={backdrop.previous}
            library={library}
            covered={covered}
            transition={backdrop.transition}
            onError={onPlayError}
            leaving
          />
        )}
        {backdrop?.media.poses !== undefined && (
          <HeldPicture
            key={backdrop.media.id}
            media={backdrop.media}
            library={library}
            covered={covered}
            transition={backdrop.transition}
            onError={onPlayError}
          />
        )}
        {previousBackdropUrl !== undefined && (
          <img
            key={`prev:${backdrop?.previous?.id}`}
            className="stage-layer"
            src={previousBackdropUrl}
            alt=""
            data-leaving=""
            data-transition={backdrop?.transition}
          />
        )}
        {backdropUrl !== undefined && (
          <BackdropImage
            key={backdrop?.media.id}
            camera={props.cameraMoves === true ? backdrop?.media.camera : undefined}
            playId={playId}
            className="stage-layer"
            src={backdropUrl}
            data-current=""
            data-asset-id={backdrop?.media.id}
            data-transition={backdrop?.transition}
          />
        )}
      </div>
      <div className="stage-stage" data-channel="stage" data-transition={frame?.transition}>
        {speaker !== undefined && (
          <SpeakerFigure
            speaker={speaker}
            library={library}
            mouth={{
              frame: mouth,
              shape: shownShape,
              timed: cues !== undefined,
              closed: !speaking,
            }}
            onError={(broken) =>
              report.current(
                `stage-player: mouths \`${broken}\` could not be loaded.`,
                "STAGE_PICTURE",
              )
            }
          />
        )}
        {speaker === undefined && standalonePortraitUrl !== undefined && (
          <img className="stage-portrait" src={standalonePortraitUrl} alt="" data-portrait="" />
        )}
        {frame?.step.caption !== undefined && (
          <p className="stage-caption" aria-live="polite">
            {frame.step.caption}
          </p>
        )}
      </div>
      {stage.timeline !== undefined && (
        <TimelinePlayer
          key={playId}
          ref={timelineHandle}
          timeline={stage.timeline.timeline}
          library={library}
          playing={props.paused !== true}
          seed={seed}
          variant={variant}
          mood={mood}
          muted={muted}
          cameraMoves={props.cameraMoves === true}
          page={props.page}
          foe={activeTimelineFoe}
          resume={positionOf}
          onCovered={() => setCoveredPlay(playId)}
          onBed={(channel) => dispatch({ type: "release", channel })}
          loop
          atMs={stage.timeline.join?.ms}
          round={stage.timeline.join?.round}
          catchUp={stage.timeline.join !== undefined}
          over={stage.timeline.over}
          onStart={() => {
            const { timeline: started, beatId: id } = stage;
            if (id !== undefined && !started?.over && started?.join === undefined) {
              onBeatStart.current?.(id);
            }
          }}
          onEnd={() => {
            if (stage.timeline !== undefined) timelineDone(stage.timeline);
          }}
          onTowerCue={(cue) => onTowerCue.current?.(cue)}
          onLine={(line) => {
            setTalkingPlay(line?.voiced ? playId : undefined);
            onLine.current?.(line);
          }}
          onError={(message, code) => report.current(message, code)}
        />
      )}
      {bed("ambient")}
      {bed("music")}
      {stage.carried.map((one) => {
        const address = url(one.media);
        if (address === undefined) return null;
        const level = one.status === "fading-out" || muted ? 0 : lowered ? DUCK_GAIN : 1;
        return (
          <CarriedAudio
            key={one.key}
            bed={one}
            url={address}
            gain={level}
            muted={muted}
            onGone={() => dispatch({ type: "drop-carried", key: one.key })}
            onPlayError={onPlayError}
          />
        );
      })}
      {voice !== undefined && voiceUrl !== undefined && (
        <StageAudio
          key={`voice:${playId}:${stage.index}`}
          audioRef={voiceElement}
          channel="voice"
          media={voice}
          url={voiceUrl}
          startVolume={1}
          gain={1}
          muted={muted}
          onEnded={() => dispatch({ type: "voice-ended" })}
          onPlayError={(message, code) => {
            // A voice that fails ends its line: beds come back up, the mouth closes and the
            // chain moves on, the same as `ended`.
            report.current(message, code);
            dispatch({ type: "voice-ended" });
          }}
        />
      )}
      {sfx !== undefined && sfxUrl !== undefined && (
        <StageAudio
          key={`sfx:${playId}:${stage.index}`}
          channel="sfx"
          media={sfx}
          url={sfxUrl}
          startVolume={1}
          gain={1}
          muted={muted}
          onPlayError={onPlayError}
        />
      )}
      {controls && (
        <div className="stage-controls" role="toolbar" aria-label="Stage preview">
          <button type="button" aria-pressed={muted} onClick={() => setMuted((m) => !m)}>
            {muted ? "Unmute" : "Mute"}
          </button>
          <button
            type="button"
            disabled={stage.finished || stage.timeline !== undefined}
            onClick={() => dispatch({ type: "advance" })}
          >
            Step
          </button>
          <button type="button" onClick={() => setReplay((r) => r + 1)}>
            Replay
          </button>
          <button type="button" onClick={() => setVariant((v) => v + 1)}>
            Next variant
          </button>
          <label>
            Mood
            <select
              value={mood ?? "*"}
              onChange={(e) => setMood(e.target.value === "*" ? undefined : e.target.value)}
            >
              <option value="*">As authored</option>
              <option value="">Default</option>
              {moods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
