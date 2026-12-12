"use client";
// <StagePlayer />: renders the four presentation channels for the beat it is given. The same
// component dresses Bloodtower's Story board and auditions beats in Artdesign's previewer.
import type { CameraMove } from "@dark-tower/pack-core";
import {
  type ComponentProps,
  type CSSProperties,
  type RefObject,
  useEffect,
  useImperativeHandle,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { cameraFrames, cameraTransform } from "./camera.ts";
import {
  advance,
  type BedChannel,
  type BedState,
  bedGain,
  hasAudioTransition,
  hasVisualTransition,
  initialStageState,
  type StageState,
  settle,
  startBeat,
  stepDwellMs,
  voiceEnded,
} from "./controller.ts";
import {
  LIPSYNC_TICK_MS,
  type MouthCue,
  type MouthShape,
  mouthFrameOfShape,
  mouthPointMask,
  shapeAt,
} from "./lipsync.ts";
import { planAsset, type StageLibrary, type StageMedia } from "./plan.ts";
import { MOUTH_FRAME_MS, MOUTH_FRAMES, mouthFrame, resolveSpeaker } from "./portrait.ts";

/** How long a visual crossfade or fade runs before the outgoing layer is dropped. */
export const TRANSITION_MS = 400;
/** How long a bed takes to fade in, duck, restore or fade out. */
export const BED_FADE_MS = 600;
const RAMP_TICK_MS = 50;

export type StagePlayerBeat = {
  readonly id: string;
  /** The asset the beat resolved to; leave it out for a beat that resolved to nothing. */
  readonly ref?: string | undefined;
  /** The beat this one closes (its beds fade out). Defaults to the `x.leave` → `x.enter` pairing. */
  readonly exits?: string | undefined;
  /** Change it to replay the same beat and ref. */
  readonly key?: string | number | undefined;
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
  /** Play pictures' camera moves. Off unless the host asks: the board does not yet (DEC-898). */
  readonly cameraMoves?: boolean | undefined;
  /** Step through the chain on its own timing (default). Off, it waits for "Step". */
  readonly autoAdvance?: boolean | undefined;
  /** Show the preview controls (mute, step, replay, mood, variant). */
  readonly controls?: boolean | undefined;
  readonly className?: string | undefined;
  readonly onBeatEnd?: ((beatId: string) => void) | undefined;
  /** A step asks for a tower cue. The player never drives the tower itself. */
  readonly onTowerCue?: ((cue: string) => void) | undefined;
  /** Every problem the player meets, with its error code. Defaults to `console.error`. */
  readonly onError?: ((message: string, code: StageErrorCode) => void) | undefined;
};

/** Error codes `onError` reports. */
export type StageErrorCode =
  /** An asset ref the plan could not play (missing, a cycle, wrong kind). */
  | "STAGE_ASSET"
  /** A speaker's character or presentation slot could not be resolved. */
  | "STAGE_CHARACTER"
  /** A voice step has no file, so it can never end. */
  | "STAGE_VOICE_NO_FILE"
  /** A voice line's lip-sync timing could not be loaded. The mouth runs the talking cycle. */
  | "STAGE_VOICE_TIMING"
  /** `play()` was rejected (for example a blocked autoplay). */
  | "STAGE_MEDIA_PLAY"
  | "STAGE_MEDIA_ABORTED"
  | "STAGE_MEDIA_NETWORK"
  | "STAGE_MEDIA_DECODE"
  | "STAGE_MEDIA_SRC"
  | "STAGE_MEDIA_UNKNOWN";

type PlayerState = { readonly stage: StageState; readonly playId: number };

type Action =
  | {
      readonly type: "start";
      readonly beatId: string;
      readonly exits?: string | undefined;
      readonly steps: StageState["steps"];
    }
  | { readonly type: "advance" }
  | { readonly type: "voice-ended" }
  | { readonly type: "settle"; readonly part: "visual" | "audio" };

function reducer(state: PlayerState, action: Action): PlayerState {
  switch (action.type) {
    case "start":
      return {
        playId: state.playId + 1,
        stage: startBeat(state.stage, {
          beatId: action.beatId,
          steps: action.steps,
          exits: action.exits,
        }),
      };
    case "advance":
      return { ...state, stage: advance(state.stage) };
    case "voice-ended":
      return { ...state, stage: voiceEnded(state.stage) };
    case "settle":
      return { ...state, stage: settle(state.stage, action.part) };
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** The rejection a `pause()`, a removal or a new load gives a `play()` still pending. */
const isAbort = (err: unknown): boolean =>
  (err as { name?: unknown } | null)?.name === "AbortError";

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
  readonly gain: number;
  readonly muted: boolean;
  readonly status?: BedState["status"] | undefined;
  readonly onEnded?: (() => void) | undefined;
  /** Called once for a `play()` rejection and for every media `error` event. */
  readonly onPlayError: (message: string, code: StageErrorCode) => void;
};

/** The `MediaError.code` values, by name (1 aborted, 2 network, 3 decode, 4 source). */
const MEDIA_ERROR_CODES: Readonly<Record<number, StageErrorCode>> = {
  1: "STAGE_MEDIA_ABORTED",
  2: "STAGE_MEDIA_NETWORK",
  3: "STAGE_MEDIA_DECODE",
  4: "STAGE_MEDIA_SRC",
};

/** The code and message for a media element's `error` event. */
export function mediaErrorOf(
  channel: string,
  id: string,
  error: { readonly code: number; readonly message?: string } | null | undefined,
): { code: StageErrorCode; message: string } {
  const code = (error != null ? MEDIA_ERROR_CODES[error.code] : undefined) ?? "STAGE_MEDIA_UNKNOWN";
  const detail = error?.message ? `: ${error.message}` : "";
  return { code, message: `stage-player: ${channel} \`${id}\` failed (${code})${detail}` };
}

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
  useRampedVolume(ref, props.gain, BED_FADE_MS);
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

const cssUrl = (url: string): string => `url(${JSON.stringify(url)})`;

const reducedMotion = (): boolean =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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

export function StagePlayer(props: StagePlayerProps) {
  const { library, beat, seed, autoAdvance = true, controls = false } = props;
  const [{ stage, playId }, dispatch] = useReducer(reducer, undefined, () => ({
    stage: initialStageState(),
    playId: 0,
  }));
  const [muted, setMuted] = useState(props.muted ?? false);
  const [variant, setVariant] = useState(props.variant ?? 0);
  const [mood, setMood] = useState<string | undefined>(props.mood);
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

  const url = (m: StageMedia | undefined): string | undefined =>
    m?.file === undefined ? undefined : (library.resolveUrl?.(m.file) ?? m.file);

  // A new beat (or a replay, or a new variant to audition) plans its asset and starts it.
  const beatId = beat?.id;
  const beatRef = beat?.ref;
  const beatExits = beat?.exits;
  const beatKey = beat?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: beat.key and Replay are the triggers that re-run the same beat.
  useEffect(() => {
    if (beatId === undefined) return;
    const plan =
      beatRef === undefined
        ? { steps: [], issues: [] }
        : planAsset(library, beatRef, { seed, variant });
    for (const issue of plan.issues) report.current(issue, "STAGE_ASSET");
    dispatch({ type: "start", beatId, exits: beatExits, steps: plan.steps });
  }, [library, beatId, beatRef, beatExits, beatKey, seed, variant, replay, report]);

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
  const voiceFile = speaker === undefined ? undefined : voice?.file;
  const loadLineTiming = library.loadLineTiming;
  const [loaded, setLoaded] = useState<{ file: string; cues: readonly MouthCue[] }>();
  useEffect(() => {
    setLoaded(undefined);
    if (voiceFile === undefined || loadLineTiming === undefined) return;
    let live = true;
    loadLineTiming(voiceFile).then(
      (timing) => {
        if (live && timing !== undefined) setLoaded({ file: voiceFile, cues: timing.cues });
      },
      (err: unknown) => {
        const message = `stage-player: no lip-sync timing for \`${voiceFile}\`: ${errorText(err)}`;
        // Logged even when the line or the player is gone, so no error is lost (decision 0003).
        console.error(`[STAGE_VOICE_TIMING] ${message}`);
        if (live) report.current(message, "STAGE_VOICE_TIMING");
      },
    );
    return () => {
      live = false;
    };
  }, [voiceFile, loadLineTiming, report]);
  const cues = loaded?.file === voiceFile && loaded?.cues.length ? loaded.cues : undefined;

  const talking = stage.voicePlaying && speaker !== undefined;
  const voiceElement = useRef<HTMLAudioElement>(null);
  const [talkMs, setTalkMs] = useState(0);
  const [shape, setShape] = useState<MouthShape>("REST");
  useEffect(() => {
    setTalkMs(0);
    setShape("REST");
    if (!talking) return;
    const timer =
      cues === undefined
        ? setInterval(() => setTalkMs((ms) => ms + MOUTH_FRAME_MS), MOUTH_FRAME_MS)
        : setInterval(
            () => setShape(shapeAt(cues, voiceElement.current?.currentTime ?? 0)),
            LIPSYNC_TICK_MS,
          );
    return () => clearInterval(timer);
  }, [talking, cues]);
  const shownShape = cues === undefined ? undefined : talking ? shape : "REST";
  const mouth =
    shownShape === undefined ? mouthFrame(talkMs, talking) : mouthFrameOfShape(shownShape);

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
  const backdropUrl = url(backdrop?.media);
  const previousBackdropUrl = url(backdrop?.previous);
  const portraitUrl = url(speaker?.portrait);
  const mouthsUrl = url(speaker?.mouths);
  const anchorUrl = url(speaker?.anchor);
  const standalonePortraitUrl = url(frame?.step.portrait);
  const sfx = frame?.step.sfx;
  const sfxUrl = url(sfx);

  // The anchor mask wins; without one, the portrait's calibrated point anchors the mouth.
  const portraitId = speaker?.portrait?.id;
  const anchorPoint =
    anchorUrl !== undefined || portraitId === undefined
      ? undefined
      : library.mouthAnchor?.(portraitId);
  const mask =
    anchorUrl !== undefined
      ? cssUrl(anchorUrl)
      : anchorPoint === undefined
        ? undefined
        : mouthPointMask(anchorPoint);

  const mouthStyle: CSSProperties | undefined =
    mouthsUrl === undefined
      ? undefined
      : {
          backgroundImage: cssUrl(mouthsUrl),
          backgroundSize: `${MOUTH_FRAMES * 100}% 100%`,
          backgroundPosition: `${(mouth / (MOUTH_FRAMES - 1)) * 100}% 0`,
          ...(mask === undefined ? {} : { maskImage: mask, WebkitMaskImage: mask }),
        };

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
            gain={bedGain(stage, channel, { muted })}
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
      className={["stage-player", props.className].filter(Boolean).join(" ")}
      data-stage-player=""
      data-beat={stage.beatId}
      data-step={stage.index}
    >
      <div className="stage-backdrop" data-channel="backdrop">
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
          <figure
            className="stage-speaker"
            data-character={speaker.character}
            data-mood={speaker.mood ?? ""}
            data-mood-fallback={String(speaker.moodFellBack)}
          >
            {portraitUrl !== undefined && (
              <img
                className="stage-portrait"
                src={portraitUrl}
                alt={speaker.character}
                data-portrait=""
                data-asset-id={speaker.portrait?.id}
              />
            )}
            {mouthStyle !== undefined && (
              <div
                className="stage-mouth"
                style={mouthStyle}
                data-mouth-frame={mouth}
                data-mouth-shape={shownShape}
                data-lipsync={cues === undefined ? "cycle" : "timed"}
                data-anchor={speaker.anchor?.id}
                data-anchor-point={anchorPoint && `${anchorPoint.x},${anchorPoint.y}`}
              />
            )}
          </figure>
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
      {bed("ambient")}
      {bed("music")}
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
            disabled={stage.finished}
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
