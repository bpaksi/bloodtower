"use client";
// <TimelinePlayer />: plays one timeline from one clock (decision 0006). What shows is `frameAt` of
// the clock's time. React renders only when the set of things on show changes; the levels, places
// and mouth are written straight to the elements on every frame.
import { clipsOn, speaksAt, type Timeline } from "@dark-tower/pack-core";
import {
  Fragment,
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BED_CHANNEL,
  type Cast,
  type CastPicture,
  type CastSound,
  castFoe,
  castTimeline,
} from "./cast.ts";
import {
  BED_FADE_MS,
  type BedChannel,
  type CarriedBed,
  type Handover,
  type HeldFoe,
  type HeldMedia,
} from "./controller.ts";
import { errorText, isAbort, mediaErrorOf, type StageErrorCode } from "./errors.ts";
import {
  type Frame,
  type FrameSound,
  frameAt,
  resolveFoeComposite,
  type StageFoe,
  towerClipsBetween,
} from "./frame.ts";
import { lineTiming, type MouthCue, mouthFrameOfShape, shapeAt, timingKey } from "./lipsync.ts";
import type { PageSize } from "./living/bats.ts";
import { LivePicture, livingFiles } from "./living/live.ts";
import { pagePace, type Quality } from "./living/quality.ts";
import type { LivingPicture, SceneInput, SceneMouth } from "./living/scene.ts";
import { type Pose, posesAt, poseTransform, STILL } from "./motion.ts";
import {
  FoeOnPicture,
  MouthOnPicture,
  mouthPosition,
  SpeakerFigure,
  stripTransform,
  useReducedMotion,
} from "./parts.tsx";
import type { StageLibrary } from "./plan.ts";
import { mouthFrame } from "./portrait.ts";

/** How often `onTime` is called while playing. */
export const TIME_REPORT_MS = 50;
/** How far a sound may be from the clock before it is put right. */
export const SOUND_DRIFT_MS = 100;
/** The longest the first play waits for its pictures. */
export const PRELOAD_MS = 4000;
/** A picture is laid out, unseen, this long before it shows. */
const PICTURE_AHEAD_MS = 1500;
/** A sound is fetched this long before it starts, so it starts on time. */
const SOUND_AHEAD_MS = 1500;
/** A sound that was just put right is given this long before it is looked at again. */
const SETTLE_MS = 500;
/** Keeps time in a tab the browser stops drawing. */
const HIDDEN_TICK_MS = 250;

/** The line on show: its clip, and the caption it drew. */
export type TimelineLine = {
  readonly clipId: string;
  readonly captionId?: string | undefined;
  readonly caption?: string | undefined;
  /** Somebody says it. Off for a caption alone. */
  readonly voiced: boolean;
};

export type TimelineHandle = {
  /** What is on show and sounding now, for the beat that comes next. */
  readonly handover: (owner: string) => Handover;
};

export type TimelinePlayerProps = {
  readonly ref?: Ref<TimelineHandle> | undefined;
  /** An edited copy restarts nothing that did not change. */
  readonly timeline: Timeline;
  readonly library: StageLibrary;
  readonly playing: boolean;
  /**
   * Where to be. A new value is a jump, except one the player itself reported in the last second,
   * so a host may keep the time it hears from `onTime` and pass it back.
   */
  readonly atMs?: number | undefined;
  /** When given, only a change of this jumps, to `atMs`. It lets a host ask for one time twice. */
  readonly atKey?: string | number | undefined;
  /** The time, about 20 times a second while playing. */
  readonly onTime?: ((ms: number) => void) | undefined;
  /** Play began: the pictures were there and the clock runs. Once. */
  readonly onStart?: (() => void) | undefined;
  /** Play reached the end. Once for each time it gets there. */
  readonly onEnd?: (() => void) | undefined;
  /** Every problem, with its code and the clip it is about. Defaults to `console.error`. */
  readonly onError?: ((message: string, code: StageErrorCode, clipId?: string) => void) | undefined;
  /** Play passed a Tower clip. The player never drives the Tower itself. */
  readonly onTowerCue?: ((cue: string) => void) | undefined;
  /** The line on show changed; `undefined` between lines. */
  readonly onLine?: ((line: TimelineLine | undefined) => void) | undefined;
  /** An ambience or music clip of this timeline starts to sound. */
  readonly onBed?: ((channel: BedChannel) => void) | undefined;
  /** A picture of this timeline hides everything under it. Once. */
  readonly onCovered?: (() => void) | undefined;
  /** Draw the captions (default). Off for a host that draws them itself. */
  readonly captions?: boolean | undefined;
  readonly seed?: string | undefined;
  readonly variant?: number | undefined;
  readonly mood?: string | undefined;
  readonly muted?: boolean | undefined;
  /** 0 to 1, over everything. */
  readonly volume?: number | undefined;
  /** Defaults to what the browser is set to. */
  readonly reducedMotion?: boolean | undefined;
  /** Play movements, and the camera saved on a picture. On unless turned off. */
  readonly cameraMoves?: boolean | undefined;
  /** Where a bed that is sounding already has got to, in seconds, so the same file carries on. */
  readonly resume?: ((url: string) => number | undefined) | undefined;
  /** Start again at the end of a beat whose ending is a loop. Left out, every beat stops there. */
  readonly loop?: boolean | undefined;
  /** How often it has played through already, for a page that joins a loop late. */
  readonly round?: number | undefined;
  /** The clock ran while the pictures loaded, so it starts that much further on. */
  readonly catchUp?: boolean | undefined;
  /** The picture of the beat before lies under this one until its own is there. */
  readonly over?: boolean | undefined;
  /**
   * The size of the page, asked for each frame: bats then fly only where they fit it. A change of
   * size replays nothing.
   */
  readonly page?: (() => PageSize) | undefined;
  /** Draws living pictures this sharp, whatever the frames take. For tests and still pictures. */
  readonly quality?: Quality | undefined;
  /** Optional transparent foe composited dynamically into picture clips with a `foeSlot` (#1410). */
  readonly foe?: StageFoe | undefined;
  readonly className?: string | undefined;
};

/** Keeps a callback's latest value without re-running effects that use it. */
function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/** One sounding clip's element, and what the player last did to it. */
type Voice = {
  readonly el: HTMLAudioElement;
  /** `play()` was asked for since the last jump or pause. It is asked once. */
  asked: boolean;
  /** Where it was set to at the last start, for a bed that carries on another one's place. */
  shiftMs: number;
  resumed: boolean;
  settledAt: number;
  /** When it took over a bed that fades out under it. It comes in over the same time. */
  tookOverAt?: number;
};

const soundKey = (clipId: string, sound: CastSound): string => `${clipId} ${sound.url}`;

const soundOf = (cast: Cast, sound: FrameSound): CastSound | undefined =>
  sound.clip.track === "dialogue"
    ? cast.lines.get(sound.clip.id)?.voice
    : cast.sounds.get(sound.clip.id);

type Shown = {
  /** Back to front, and those about to show. */
  readonly pictures: readonly string[];
  /** Those sounding, and those about to (`soon`). */
  readonly sounds: readonly {
    readonly clipId: string;
    readonly track: string;
    readonly soon?: true;
  }[];
  readonly line?: string | undefined;
  readonly mouth?: string | undefined;
};

const NOTHING: Shown = { pictures: [], sounds: [] };

const isLoop = ({ timeline, loop }: Pick<TimelinePlayerProps, "timeline" | "loop">): boolean =>
  loop === true && timeline.ending?.kind === "loop";

function shownIn(timeline: Timeline, frame: Frame, ms: number, loop: boolean): Shown {
  // How long until a clip starts, in the next round if it is over in this one.
  const until = (startMs: number): number =>
    startMs < ms && loop ? startMs + timeline.durationMs - ms : startMs - ms;
  const pictures = frame.pictures.map(({ clip }) => clip.id);
  const next = timeline.clips.flatMap((clip) =>
    clip.track === "picture" &&
    until(clip.startMs) >= 0 &&
    until(clip.startMs) <= PICTURE_AHEAD_MS &&
    !pictures.includes(clip.id)
      ? [clip.id]
      : [],
  );
  // Through black or white, the new picture is on its way but not in the frame yet.
  const coming = timeline.clips.flatMap((clip) =>
    clip.track === "picture" &&
    clip.startMs < ms &&
    clip.startMs + clip.durationMs > ms &&
    !pictures.includes(clip.id)
      ? [clip.id]
      : [],
  );
  const sounding = frame.sounds.map(({ clip }) => ({ clipId: clip.id, track: clip.track }));
  const soon = timeline.clips.flatMap((clip) =>
    (clip.track === "dialogue" ||
      clip.track === "effects" ||
      clip.track === "ambience" ||
      clip.track === "music") &&
    until(clip.startMs) > 0 &&
    until(clip.startMs) <= SOUND_AHEAD_MS &&
    !sounding.some((one) => one.clipId === clip.id)
      ? [{ clipId: clip.id, track: clip.track, soon: true as const }]
      : [],
  );
  return {
    pictures: [...new Set([...pictures, ...coming, ...next])],
    sounds: [...sounding, ...soon],
    line: frame.line?.id,
    mouth: frame.mouth?.clip.id,
  };
}

const sameShown = (a: Shown, b: Shown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Every file a picture is drawn from. */
export const filesOf = (picture: CastPicture): string[] => [
  picture.url,
  ...(picture.living ? livingFiles(picture) : (picture.layers?.map((layer) => layer.url) ?? [])),
];

export function TimelinePlayer(props: TimelinePlayerProps) {
  const { timeline, library, playing, seed, variant, mood, captions = true } = props;
  const systemReduced = useReducedMotion();
  const reducedMotion = props.reducedMotion ?? systemReduced;
  const latest = useLatest({ ...props, reducedMotion });

  const cast = useMemo(
    () => castTimeline(timeline, library, { seed, variant, mood }),
    [timeline, library, seed, variant, mood],
  );
  const castRef = useLatest(cast);

  const foeCast = useMemo(
    () => castFoe(props.foe, library, { seed, variant }),
    [props.foe, library, seed, variant],
  );
  const foeRef = useLatest(foeCast.foe);

  // An edit makes a new cast. A problem that was already told is not told again.
  const told = useRef(new Set<string>());
  const report = useCallback(
    (message: string, code: StageErrorCode, clipId?: string) => {
      const { onError } = latest.current;
      if (onError !== undefined) onError(message, code, clipId);
      else console.error(`[${code}] ${message}${clipId === undefined ? "" : ` (clip ${clipId})`}`);
    },
    [latest],
  );
  const reportOnce = useCallback(
    (message: string, code: StageErrorCode, clipId?: string) => {
      const key = `${code} ${clipId} ${message}`;
      if (told.current.has(key)) return;
      told.current.add(key);
      report(message, code, clipId);
    },
    [report],
  );
  useEffect(() => {
    for (const { message, code, clipId } of cast.issues) reportOnce(message, code, clipId);
  }, [cast, reportOnce]);
  useEffect(() => {
    for (const { message, code, clipId } of foeCast.issues) reportOnce(message, code, clipId);
  }, [foeCast, reportOnce]);

  // Pictures that did not load, by address.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const brokenRef = useLatest(broken);
  const brokenPicture = useCallback(
    (url: string, clipId: string, why: string) => {
      reportOnce(`stage-player: picture \`${url}\` ${why}.`, "STAGE_PICTURE", clipId);
      setBroken((old) => (old.has(url) ? old : new Set([...old, url])));
    },
    [reportOnce],
  );

  // The shape of each picture, for a mouth's place on it.
  const [ratios, setRatios] = useState<ReadonlyMap<string, number>>(new Map());

  // Those that were not there after the wait. A stack plays as its flat painting for this beat; a flat
  // picture shows as soon as it arrives.
  const [late, setLate] = useState<ReadonlySet<string>>(new Set());
  const lateRef = useLatest(late);

  // The first play waits for the pictures, so none pops in late. A later edit does not wait.
  const [ready, setReady] = useState(false);
  // A beat that starts by playing shows nothing of itself during that wait: what was there stays. A
  // paused one, as in an editor, shows its moment at once.
  const startedPlaying = useRef(playing);
  const holding = useLatest(startedPlaying.current && playing && !ready);

  // The clock: `ms` was the time at `at`. While it stands still, `ms` is the time.
  const clock = useRef({ ms: props.atMs ?? 0, at: 0, running: false });
  const read = useCallback((): number => {
    const { ms, at, running } = clock.current;
    return running ? ms + (performance.now() - at) : ms;
  }, []);
  const ended = useRef(false);
  /** How often a loop has come round. */
  const round = useRef(props.round ?? 0);
  /** Tower clips up to here have been told. */
  const towerFrom = useRef((props.atMs ?? 0) - 0.5);
  /** Times given to `onTime`, with when, so one passed back is not taken for a jump. */
  const reported = useRef<{ ms: number; at: number }[]>([]);

  const silent = useRef(new Set<string>());
  const voices = useRef(new Map<string, Voice>());
  const elements = useRef(new Map<string, HTMLElement>());
  const cues = useRef(new Map<string, readonly MouthCue[]>());

  const frameNow = useCallback(
    (ms: number): Frame => {
      const frame = frameAt(latest.current.timeline, ms, {
        reducedMotion: latest.current.reducedMotion,
        silent: silent.current,
        loop: isLoop(latest.current),
        round: round.current,
        over: latest.current.over,
      });
      return holding.current ? { pictures: [], sounds: frame.sounds } : frame;
    },
    [latest, holding],
  );
  const [shown, setShown] = useState<Shown>(NOTHING);
  const shownRef = useRef<Shown>(NOTHING);

  /** An image of the stack is missing, so the whole painting is shown in its place. */
  const isWhole = useCallback(
    (picture: CastPicture): boolean =>
      picture.layers === undefined ||
      picture.layers.some(({ url }) => brokenRef.current.has(url) || lateRef.current.has(url)),
    [brokenRef, lateRef],
  );

  /** Where each image of a picture is. With `mouthAt`, where a mouth at that height on one of them is. */
  const posesOf = useCallback(
    (clipId: string, ms: number, mouthAt?: { image: number; y: number }): Pose[] | undefined => {
      const now = latest.current;
      const picture = castRef.current.pictures.get(clipId);
      const clip = now.timeline.clips.find((one) => one.id === clipId);
      if (picture === undefined || clip?.track !== "picture") return undefined;
      if (now.cameraMoves === false) return undefined;
      // A living picture keeps the whole painting under its canvas, for when there is none.
      const flat = picture.living || isWhole(picture);
      return posesAt(
        {
          timeline: now.timeline,
          clip,
          layers: flat
            ? undefined
            : picture.layers?.map((layer, index) =>
                index === mouthAt?.image ? { ...layer, at: mouthAt.y } : layer,
              ),
          camera: picture.camera,
          reducedMotion: now.reducedMotion,
        },
        // Before the clock reaches it, it stands where it will start.
        ms,
      );
    },
    [latest, castRef, isWhole],
  );

  // The living pictures laid out now, each with its canvas.
  const lives = useRef(new Map<string, LivePicture>());
  /** What a living picture shows `ms` into the beat. */
  const sceneOf = useCallback(
    (clipId: string, ms: number, effectMs: number): SceneInput | undefined => {
      const now = latest.current;
      const picture = castRef.current.pictures.get(clipId);
      const clip = now.timeline.clips.find((one) => one.id === clipId);
      if (picture?.living !== true || clip?.track !== "picture") return undefined;
      const shows: LivingPicture = isWhole(picture) ? { ...picture, layers: undefined } : picture;
      const resolvedFoe = foeRef.current;
      const usableFoe =
        resolvedFoe !== undefined && !brokenRef.current.has(resolvedFoe.url)
          ? resolvedFoe
          : undefined;
      return {
        timeline: now.timeline,
        clip,
        picture: shows,
        ms,
        effectMs,
        cameraMoves: now.cameraMoves,
        reducedMotion: now.reducedMotion,
        page: now.page?.(),
        foe: usableFoe,
      };
    },
    [latest, castRef, isWhole, foeRef, brokenRef],
  );
  /** The time a picture on show is at: past the end for one that stays from the last round. */
  const pictureMs = useCallback(
    (clipId: string, ms: number): number => {
      const { clips, durationMs } = latest.current.timeline;
      const clip = clips.find((one) => one.id === clipId);
      const early = clip?.track === "picture" && clip.startMs > ms;
      const last = clip !== undefined && clipsOn({ clips }, "picture").at(-1)?.id === clipId;
      // The last picture leaves while the first one of this round comes in.
      const leaving = last && clipsOn({ clips }, "picture")[0]?.id !== clipId;
      return round.current > 0 && early && leaving ? ms + durationMs : ms;
    },
    [latest],
  );
  /** A living picture on show changes by itself, so the drawing goes on after the end. */
  const alive = useRef(false);
  const coveredRef = useRef(false);
  /** The drawing loop draws this one, not a page that changed. */
  const looping = useRef(false);
  const drawLiving = useCallback(
    (
      on: ReadonlyMap<string, unknown>,
      ms: number,
      mouthsOf: (clipId: string) => readonly SceneMouth[],
    ) => {
      alive.current = false;
      for (const [clipId, live] of lives.current) {
        // One laid out for later is drawn once, so that it is ready.
        if (!on.has(clipId) && live.drawn) continue;
        const at = on.has(clipId) ? pictureMs(clipId, ms) : ms;
        const input = sceneOf(clipId, at, round.current * latest.current.timeline.durationMs + ms);
        if (input === undefined) continue;
        const moves = live.draw(
          { ...input, mouths: mouthsOf(clipId) },
          {
            quality: latest.current.quality,
            measure: on.has(clipId) && looping.current && !document.hidden,
          },
        );
        if (moves && on.has(clipId)) alive.current = true;
      }
    },
    [latest, sceneOf, pictureMs],
  );

  /** Puts every element where it belongs `ms` into the beat. */
  const paint = useCallback(
    (frame: Frame, ms: number) => {
      const { durationMs } = latest.current.timeline;
      const on = new Map(frame.pictures.map((one, index) => [one.clip.id, { ...one, index }]));
      if (
        !coveredRef.current &&
        frame.pictures.some((one) => one.opacity >= 1 && one.uncovered >= 1)
      ) {
        coveredRef.current = true;
        latest.current.onCovered?.();
      }
      for (const clipId of shownRef.current.pictures) {
        const el = elements.current.get(`picture ${clipId}`);
        if (el === undefined) continue;
        const one = on.get(clipId);
        el.style.opacity = String(one?.opacity ?? 0);
        el.style.zIndex = String(one?.index ?? 0);
        el.style.clipPath =
          one === undefined || one.uncovered >= 1
            ? ""
            : `inset(0 ${Math.round((1 - one.uncovered) * 10_000) / 100}% 0 0)`;
        const at = Math.min(one ? pictureMs(clipId, ms) : ms, durationMs);
        const poses = posesOf(clipId, at);
        const images = [...el.children].filter((child) => child instanceof HTMLImageElement);
        poses?.forEach((pose, index) => {
          const image = images[index];
          if (image !== undefined) image.style.transform = poseTransform(pose);
        });
        for (const [who, { talk }] of castRef.current.faces.get(clipId) ?? []) {
          const carrier = elements.current.get(`carrier ${clipId} ${who}`);
          if (carrier === undefined) continue;
          // A stack that plays as its flat painting has one image, and the mouth is on that.
          const image = images.length > 1 ? (talk.image ?? 0) : 0;
          const pose = posesOf(clipId, at, { image, y: talk.y })?.[image];
          if (pose !== undefined) carrier.style.transform = poseTransform(pose);
        }
        const foeCarrier = elements.current.get(`foe-carrier ${clipId}`);
        const foeSlot = castRef.current.pictures.get(clipId)?.foeSlot;
        if (foeCarrier !== undefined && foeSlot !== undefined) {
          if (images.length <= 1) {
            // Whole-painting fallback uses the single rendered image's pose (not groundTravelAt).
            const fallbackPose = poses?.[0];
            foeCarrier.style.transform =
              fallbackPose === undefined ? "" : poseTransform(fallbackPose);
          } else {
            const foeImage = Math.min(foeSlot.over ?? images.length - 1, images.length - 1);
            const foePose = posesOf(clipId, at, { image: foeImage, y: foeSlot.anchor.y })?.[
              foeImage
            ];
            if (foePose !== undefined) foeCarrier.style.transform = poseTransform(foePose);
          }
        }
      }
      const veil = elements.current.get("veil");
      if (veil !== undefined) {
        veil.style.opacity = String(frame.veil?.opacity ?? 0);
        veil.style.backgroundColor = frame.veil?.color ?? "transparent";
      }
      const moving = frame.mouth;
      const line = moving && castRef.current.lines.get(moving.line.id);
      const voice = line?.voice;
      const el = moving && voice && voices.current.get(soundKey(moving.line.id, voice))?.el;
      const timing = voice && cues.current.get(timingKey(voice.media));
      // The mouth goes by the voice itself where it can be heard, and by the clock otherwise.
      const at = el !== undefined && !el.paused ? el.currentTime * 1000 : (moving?.lineMs ?? 0);
      const speaking =
        moving?.speaking === true &&
        el?.ended !== true &&
        speaksAt(voice?.media.parts, moving.clip.character, at);
      const shape = timing?.length ? (speaking ? shapeAt(timing, at / 1000) : "REST") : undefined;
      const mark = (mouth: HTMLElement, show: number) => {
        mouth.dataset.mouthFrame = String(show);
        mouth.dataset.lipsync = shape === undefined ? "cycle" : "timed";
        if (shape !== undefined) mouth.dataset.mouthShape = shape;
      };
      /** The mouth to show, in a set of this many. */
      const showing = (open: boolean, frames: number): number =>
        !open ? 0 : shape === undefined ? mouthFrame(at, open) : mouthFrameOfShape(shape, frames);
      // In a scene a mouth follows its map, or stays closed. A guess would show.
      const talksNow = (who: string): boolean =>
        speaking && shape !== undefined && who === moving?.clip.character;
      /** Puts one mouth of a strip in its window, or takes it off the painting. */
      const place = (mouth: HTMLElement, open: boolean) => {
        const frames = Number(mouth.dataset.frames);
        const show = showing(open, frames);
        mouth.style.opacity = open ? "1" : "0";
        const strip = mouth.firstElementChild;
        if (strip instanceof HTMLElement) {
          strip.style.transform = stripTransform(show, frames);
        }
        mark(mouth, show);
      };
      const portrait = elements.current.get("mouth");
      if (portrait !== undefined && moving !== undefined) {
        const speaker = castRef.current.speakers.get(moving.clip.id);
        if (speaker?.placed !== undefined) place(portrait, speaking);
        else if (speaker !== undefined) {
          const show =
            shape === undefined
              ? mouthFrame(at, speaking)
              : mouthFrameOfShape(shape, speaker.frames);
          portrait.style.backgroundPosition = mouthPosition(show, speaker.frames);
          mark(portrait, show);
        }
      }
      for (const clipId of shownRef.current.pictures) {
        for (const who of castRef.current.faces.get(clipId)?.keys() ?? []) {
          const mouth = elements.current.get(`face ${clipId} ${who}`);
          if (mouth !== undefined) place(mouth, talksNow(who));
        }
      }
      // On the graphics card a mouth is part of the image it is on.
      drawLiving(on, ms, (clipId) =>
        [...(castRef.current.faces.get(clipId) ?? [])].flatMap(([who, { talk, mouths }]) => {
          const file = mouths?.media.file;
          if (mouths === undefined || file === undefined) return [];
          const { frames } = mouths;
          const open = talksNow(who);
          return [
            {
              id: who,
              strip: latest.current.library.resolveUrl?.(file) ?? file,
              talk,
              frames,
              ...(open ? { frame: showing(open, frames) } : {}),
            },
          ];
        }),
      );
    },
    [latest, posesOf, castRef, drawLiving, pictureMs],
  );

  /** Levels every sound, starts and stops them with the clock, and puts right any that strayed. */
  const sound = useCallback(
    (frame: Frame) => {
      const { muted = false, volume = 1, resume } = latest.current;
      const now = new Set<Voice>();
      for (const one of frame.sounds) {
        const media = soundOf(castRef.current, one);
        const voice = media && voices.current.get(soundKey(one.clip.id, media));
        if (media === undefined || voice === undefined) continue;
        now.add(voice);
        const { el } = voice;
        const came =
          voice.tookOverAt === undefined
            ? 1
            : Math.min(1, (performance.now() - voice.tookOverAt) / BED_FADE_MS);
        el.muted = muted;
        el.volume = Math.min(1, Math.max(0, one.gain * volume * came));
        if (!clock.current.running) {
          if (!el.paused) el.pause();
          voice.asked = false;
          continue;
        }
        const length = Number.isFinite(el.duration) ? el.duration * 1000 : undefined;
        const wrap = (ms: number): number =>
          one.loop && length !== undefined && length > 0 ? ms % length : ms;
        const want = wrap(one.offsetMs + voice.shiftMs);
        if (!voice.asked) {
          voice.asked = true;
          if (!one.loop && length !== undefined && want >= length) continue;
          let start = want;
          const from = one.loop && !voice.resumed ? resume?.(media.url) : undefined;
          if (from !== undefined) {
            start = from * 1000;
            voice.shiftMs = start - one.offsetMs;
            voice.tookOverAt = performance.now();
            el.volume = 0;
          }
          voice.resumed = true;
          // Set only when it is not there already: a seek costs a moment of silence.
          if (Math.abs(el.currentTime * 1000 - start) > 20) el.currentTime = start / 1000;
          voice.settledAt = performance.now();
          const failed = (err: unknown) => {
            if (isAbort(err)) {
              console.debug(`stage-player: \`${media.id}\` play() was interrupted`);
              return;
            }
            if (one.clip.track === "dialogue") silent.current.add(one.clip.id);
            report(
              `stage-player: ${one.clip.track} \`${media.id}\` could not play (STAGE_MEDIA_PLAY): ${errorText(err)}`,
              "STAGE_MEDIA_PLAY",
              one.clip.id,
            );
          };
          try {
            el.play()?.catch(failed);
          } catch (err) {
            failed(err);
          }
          continue;
        }
        if (one.carried || el.paused || el.ended || el.seeking) continue;
        if (performance.now() - voice.settledAt < SETTLE_MS) continue;
        const off = Math.abs(el.currentTime * 1000 - want);
        const strayed = one.loop && length !== undefined ? Math.min(off, length - off) : off;
        if (strayed > SOUND_DRIFT_MS && (length === undefined || want < length)) {
          el.currentTime = want / 1000;
          voice.settledAt = performance.now();
        }
      }
      // Laid out for later, or moved later by an edit.
      for (const voice of voices.current.values()) {
        if (now.has(voice)) continue;
        if (!voice.el.paused) voice.el.pause();
        voice.asked = false;
      }
    },
    [latest, castRef, report],
  );

  /** Shows the moment the clock is at. */
  const show = useCallback(() => {
    const now = latest.current;
    const ms = read();
    const frame = frameNow(ms);
    const next = shownIn(now.timeline, frame, ms, isLoop(now));
    if (!sameShown(next, shownRef.current)) {
      shownRef.current = next;
      setShown(next);
    }
    paint(frame, ms);
    sound(frame);
  }, [latest, read, frameNow, paint, sound]);

  const setClock = useCallback((ms: number, running: boolean) => {
    clock.current = { ms, at: performance.now(), running };
  }, []);

  /** Tells the host everything play passed since the last time, then shows it. */
  const lastReport = useRef(Number.NEGATIVE_INFINITY);
  const tick = useCallback(() => {
    const now = latest.current;
    const { durationMs } = now.timeline;
    let ms = read();
    const at = performance.now();
    const passTower = (reach: number) => {
      // The Tower speaks once in a beat, however often its loop comes round.
      if (round.current > 0) return;
      for (const clip of towerClipsBetween(now.timeline, towerFrom.current, reach)) {
        const cue = castRef.current.cues.get(clip.id);
        if (cue !== undefined) now.onTowerCue?.(cue);
      }
      towerFrom.current = Math.max(towerFrom.current, reach);
    };
    if (clock.current.running && isLoop(now) && ms >= durationMs) {
      passTower(durationMs);
      round.current += Math.floor(ms / durationMs);
      ms %= durationMs;
      setClock(ms, true);
      // A line or a sound as long as the beat plays again. The beds go straight on.
      for (const voice of voices.current.values()) if (!voice.el.loop) voice.asked = false;
    }
    if (clock.current.running && !ended.current) {
      const reach = Math.min(ms, durationMs);
      passTower(reach);
      const done = ms >= durationMs;
      if (done || at - lastReport.current >= TIME_REPORT_MS) {
        lastReport.current = at;
        reported.current = [
          ...reported.current.filter((one) => at - one.at < 1000),
          { ms: reach, at },
        ];
        now.onTime?.(reach);
      }
      if (done) {
        ended.current = true;
        now.onEnd?.();
      }
    }
    show();
    // The beds come back up after the last line, then nothing changes any more, unless the picture
    // that stays has effects.
    if (
      ended.current &&
      clock.current.running &&
      ms >= durationMs + BED_FADE_MS &&
      !alive.current
    ) {
      return false;
    }
    return clock.current.running;
  }, [latest, read, show, castRef, setClock]);

  // One drawing loop, which rests once nothing changes any more. A jump or an edit wakes it.
  const raf = useRef(0);
  const wake = useCallback(() => {
    if (raf.current !== 0 || !clock.current.running) return;
    const step = () => {
      looping.current = true;
      const again = tick();
      looping.current = false;
      raf.current = again ? requestAnimationFrame(step) : 0;
    };
    pagePace.rest();
    raf.current = requestAnimationFrame(step);
  }, [tick]);

  const began = playing || ready;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the first play preloads.
  useEffect(() => {
    if (!began || ready) return;
    let live = true;
    const waiting = new Map<string, string>();
    const needsFoe = [...castRef.current.pictures.values()].some((p) => p.foeSlot !== undefined);
    const images = [
      ...[...castRef.current.pictures].flatMap(([clipId, picture]) =>
        filesOf(picture).map((url) => ({ clipId, url, living: picture.living })),
      ),
      ...(needsFoe && foeRef.current !== undefined
        ? [{ clipId: foeRef.current.id, url: foeRef.current.url, living: true }]
        : []),
    ];
    const done = () => {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      for (const [url, clipId] of waiting) {
        reportOnce(
          `stage-player: picture \`${url}\` did not arrive within ${PRELOAD_MS / 1000} seconds.`,
          "STAGE_PICTURE",
          clipId,
        );
      }
      setLate(new Set(waiting.keys()));
      setReady(true);
    };
    const timer = setTimeout(done, PRELOAD_MS);
    for (const { clipId, url, living } of images) {
      if (waiting.has(url)) continue;
      waiting.set(url, clipId);
      const image = new Image();
      // Asked for the same way as the canvas will, so that it is fetched once.
      if (living) image.crossOrigin = "anonymous";
      const settle = (why?: string) => {
        if (!live) return;
        waiting.delete(url);
        if (why !== undefined) brokenPicture(url, clipId, why);
        if (waiting.size === 0) done();
      };
      image.onload = () => {
        // Decoded now, so it does not hold up the frame it first shows in.
        if (typeof image.decode !== "function") settle();
        else
          image.decode().then(
            () => settle(),
            () => settle("cannot be decoded"),
          );
      };
      image.onerror = () => settle("could not be loaded");
      image.src = url;
    }
    if (waiting.size === 0) done();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [began]);

  const stopSounds = useCallback(() => {
    for (const voice of voices.current.values()) {
      if (!voice.el.paused) voice.el.pause();
      voice.asked = false;
      voice.shiftMs = 0;
    }
  }, []);

  // Jumps.
  const { atMs, atKey } = props;
  const lastJump = useRef({ atMs, atKey });
  useLayoutEffect(() => {
    const before = lastJump.current;
    lastJump.current = { atMs, atKey };
    if (atMs === undefined) return;
    const at = performance.now();
    const echoed = reported.current.some(
      (one) => at - one.at < 1000 && Math.abs(one.ms - atMs) <= 1,
    );
    const jumps = atKey === undefined ? before.atMs !== atMs && !echoed : before.atKey !== atKey;
    if (!jumps) return;
    const { durationMs } = latest.current.timeline;
    const to = Math.min(Math.max(0, atMs), durationMs);
    setClock(to, clock.current.running);
    round.current = 0;
    ended.current = to >= durationMs;
    towerFrom.current = to - 0.5;
    // What failed is asked for again, and told again if it fails again.
    silent.current.clear();
    for (const voice of voices.current.values()) voice.resumed = true;
    stopSounds();
    show();
    wake();
  }, [atMs, atKey, latest, setClock, show, stopSounds, wake]);

  // An edit: the clock goes on, unless the beat now ends before it.
  const lastLength = useRef(timeline.durationMs);
  // biome-ignore lint/correctness/useExhaustiveDependencies: any edit is shown at once.
  useLayoutEffect(() => {
    const old = lastLength.current;
    lastLength.current = timeline.durationMs;
    if (ended.current && timeline.durationMs > old) {
      // It stood at its end, and there is more to play now.
      ended.current = false;
      setClock(old, clock.current.running);
    } else if (!ended.current && read() > timeline.durationMs) {
      setClock(timeline.durationMs, clock.current.running);
      ended.current = true;
      latest.current.onTime?.(timeline.durationMs);
      latest.current.onEnd?.();
    }
    show();
    wake();
  }, [timeline, cast, reducedMotion, read, setClock, latest, show, wake]);

  // The drawing loop rests after the end, and what still sounds then has to follow these too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of either is the trigger.
  useLayoutEffect(() => {
    sound(frameNow(read()));
  }, [props.muted, props.volume, sound, frameNow, read]);

  // Shows a moment that stands still once more, when a file of it has arrived.
  const again = useCallback(() => {
    const ms = read();
    paint(frameNow(ms), ms);
  }, [read, paint, frameNow]);

  // Mid-beat foe swap: preload/repaint and wake the loop without touching clock or audio beds.
  const swappedFoe = foeCast.foe;
  // biome-ignore lint/correctness/useExhaustiveDependencies: swapping the foe updates only the foe layer.
  useLayoutEffect(() => {
    show();
    wake();
  }, [swappedFoe, show, wake]);
  useEffect(() => {
    if (!ready || swappedFoe === undefined || brokenRef.current.has(swappedFoe.url)) return;
    let live = true;
    const image = new Image();
    image.crossOrigin = "anonymous";
    const done = () => {
      if (!live) return;
      again();
      wake();
    };
    image.onload = () => {
      if (typeof image.decode !== "function") done();
      else
        image
          .decode()
          .then(done, () => brokenPicture(swappedFoe.url, swappedFoe.id, "cannot be decoded"));
    };
    image.onerror = () => {
      if (live) brokenPicture(swappedFoe.url, swappedFoe.id, "could not be loaded");
    };
    image.src = swappedFoe.url;
    return () => {
      live = false;
    };
  }, [ready, swappedFoe, again, wake, brokenPicture, brokenRef]);

  // A page that was slow in the last beat tries one step sharper in this one.
  useEffect(() => pagePace.nextBeat(), []);

  const running = playing && ready;
  const mountedAt = useRef<number | undefined>(performance.now());
  useEffect(() => {
    // The other pages did not wait for this one to load.
    const waited =
      running && latest.current.catchUp && mountedAt.current !== undefined
        ? performance.now() - mountedAt.current
        : 0;
    const begins = running && mountedAt.current !== undefined;
    if (running) mountedAt.current = undefined;
    setClock(read() + waited, running);
    if (begins) latest.current.onStart?.();
    if (running) wake();
    else show();
    const hidden = setInterval(() => {
      if (document.hidden && clock.current.running) tick();
    }, HIDDEN_TICK_MS);
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
      clearInterval(hidden);
      setClock(read(), false);
    };
  }, [running, wake, tick, show, read, setClock, latest]);

  // What was just laid out gets its place before the browser draws it.
  useLayoutEffect(() => {
    const ms = read();
    paint(frameNow(ms), ms);
  });

  const line = shown.line === undefined ? undefined : cast.lines.get(shown.line);
  const lineId = line === undefined ? undefined : shown.line;
  const { captionId, caption } = line ?? {};
  const voiced = line?.voice !== undefined;
  useEffect(() => {
    latest.current.onLine?.(
      lineId === undefined ? undefined : { clipId: lineId, captionId, caption, voiced },
    );
  }, [lineId, captionId, caption, voiced, latest]);

  const beds = shown.sounds
    .flatMap(({ clipId, track, soon }) =>
      !soon && (track === "ambience" || track === "music")
        ? [`${BED_CHANNEL[track]} ${clipId}`]
        : [],
    )
    .join("|");
  const bedsBefore = useRef("");
  useEffect(() => {
    // Laid out is not sounding: a bed counts from when the clock runs.
    if (!running) return;
    const before = bedsBefore.current.split("|");
    bedsBefore.current = beds;
    for (const bed of beds.split("|")) {
      if (bed !== "" && !before.includes(bed)) {
        latest.current.onBed?.(bed.startsWith("music") ? "music" : "ambient");
      }
    }
  }, [beds, running, latest]);

  // Each line's lip-sync timing, once for a recording and its map.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new library asks again for what is missing.
  useEffect(() => {
    for (const clip of timeline.clips) {
      if (clip.track !== "mouth") continue;
      const media = cast.lines.get(clip.follows)?.voice?.media;
      if (media === undefined) continue;
      const key = timingKey(media);
      if (cues.current.has(key)) continue;
      cues.current.set(key, []);
      lineTiming(library, media).then(
        (timing) => {
          if (timing === undefined || timing.cues.length === 0) cues.current.delete(key);
          else {
            cues.current.set(key, timing.cues);
            show();
          }
        },
        (err: unknown) => {
          cues.current.delete(key);
          reportOnce(
            `stage-player: no lip-sync timing for \`${media.file}\`: ${errorText(err)}`,
            "STAGE_VOICE_TIMING",
            clip.id,
          );
        },
      );
    }
  }, [timeline, cast, library.loadLineTiming, reportOnce]);

  useImperativeHandle(
    props.ref,
    () => ({
      handover: (owner) => {
        const now = latest.current;
        const ms = read();
        const frame = frameNow(ms);
        const { durationMs } = now.timeline;
        // During a transition, the picture coming in is the one that stays. One that never showed
        // does not.
        const all = clipsOn(now.timeline, "picture");
        const last = holding.current
          ? undefined
          : (all.filter((clip) => clip.startMs <= ms).at(-1) ??
            (round.current > 0 ? all.at(-1) : undefined));
        const shownMs = last === undefined ? ms : pictureMs(last.id, ms);
        const picture = last && castRef.current.pictures.get(last.id);
        let held: HeldMedia | undefined;
        const living = last && lives.current.get(last.id);
        const resolvedFoe = foeRef.current;
        const activeHeldFoe =
          resolvedFoe !== undefined && !brokenRef.current.has(resolvedFoe.url)
            ? resolvedFoe
            : undefined;
        const makeHeldFoe = (
          clipId: string,
          pic: CastPicture,
          imageCount: number,
        ): HeldFoe | undefined => {
          if (activeHeldFoe === undefined || pic.foeSlot === undefined) return undefined;
          const clamped = Math.min(pic.foeSlot.over ?? imageCount - 1, Math.max(0, imageCount - 1));
          const pose =
            imageCount <= 1
              ? (posesOf(clipId, Math.min(shownMs, durationMs))?.[0] ?? STILL)
              : (posesOf(clipId, Math.min(shownMs, durationMs), {
                  image: clamped,
                  y: pic.foeSlot.anchor.y,
                })?.[clamped] ?? STILL);
          return {
            foe: activeHeldFoe,
            slot: pic.foeSlot,
            pose,
            ratio: ratios.get(clipId),
            reducedMotion: now.reducedMotion,
          };
        };
        if (last !== undefined && picture !== undefined && living !== undefined) {
          const at = performance.now();
          const input = sceneOf(last.id, shownMs, round.current * durationMs + ms);
          const heldFoe = makeHeldFoe(last.id, picture, 1);
          held = {
            id: picture.id,
            file: picture.media.file,
            poses: posesOf(last.id, Math.min(shownMs, durationMs)) ?? [STILL],
            ...(heldFoe === undefined ? {} : { foe: heldFoe }),
            living: input && {
              picture: living,
              quality: now.quality,
              // The camera stops where it was. The effects go on.
              now: () => {
                const more = performance.now() - at;
                return {
                  ...input,
                  ms: shownMs + more,
                  effectMs: input.effectMs + more,
                  cameraMs: Math.min(shownMs, durationMs),
                };
              },
            },
          };
        } else if (last !== undefined && picture !== undefined) {
          const whole = isWhole(picture);
          const imageCount = whole ? 1 : (picture.layers?.length ?? 1);
          const rawPoses = posesOf(last.id, Math.min(shownMs, durationMs));
          const heldFoe = makeHeldFoe(last.id, picture, imageCount);
          const poses =
            rawPoses ??
            (heldFoe === undefined ? undefined : Array.from({ length: imageCount }, () => STILL));
          const media =
            poses !== undefined && poses.length > 1
              ? picture.media
              : { id: picture.id, file: picture.media.file };
          held =
            poses === undefined
              ? media
              : { ...media, poses, ...(heldFoe === undefined ? {} : { foe: heldFoe }) };
        }
        const beds: CarriedBed[] = frame.sounds.flatMap((one): CarriedBed[] => {
          const { clip } = one;
          if (clip.track !== "ambience" && clip.track !== "music") return [];
          const media = castRef.current.sounds.get(clip.id);
          const voice = media && voices.current.get(soundKey(clip.id, media));
          if (media === undefined || voice === undefined || voice.el.paused) return [];
          const left = clip.startMs + clip.durationMs - ms;
          const fading = clip.fadeOutMs !== undefined && left < clip.fadeOutMs;
          return [
            {
              key: `${owner} ${clip.id} ${performance.now()}`,
              channel: BED_CHANNEL[clip.track],
              media: media.media,
              owner,
              status: fading ? "fading-out" : "playing",
              fadeMs: fading ? Math.max(0, left) : BED_FADE_MS,
              gain: one.gain,
              position: voice.el.currentTime,
            },
          ];
        });
        return { picture: held, beds };
      },
    }),
    [
      latest,
      castRef,
      read,
      frameNow,
      posesOf,
      sceneOf,
      pictureMs,
      holding,
      foeRef,
      brokenRef,
      ratios,
      isWhole,
    ],
  );

  // One function for each key: React lets go of an element when its ref function changes, and for a
  // sound that would be a stop and a start.
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const stable = (key: string, make: () => (el: HTMLElement | null) => void) => {
    const known = refs.current.get(key) ?? make();
    refs.current.set(key, known);
    return known;
  };
  const keep = (key: string) =>
    stable(key, () => (el) => {
      if (el === null) elements.current.delete(key);
      else elements.current.set(key, el);
    });
  const keepVoice = (key: string) =>
    stable(`sound ${key}`, () => (el) => {
      if (el instanceof HTMLAudioElement) {
        voices.current.set(key, { el, asked: false, shiftMs: 0, resumed: false, settledAt: 0 });
      } else {
        voices.current.get(key)?.el.pause();
        voices.current.delete(key);
      }
    });

  const keepLive = (clipId: string) =>
    stable(`living ${clipId}`, () => (el) => {
      const old = lives.current.get(clipId);
      if (el === null) {
        old?.detach();
        return;
      }
      const options = {
        report: (message: string, code: StageErrorCode, url?: string) => {
          if (url === undefined) reportOnce(message, code, clipId);
          else brokenPicture(url, clipId, message);
        },
        onChange: () => {
          // Repaint and wake whenever the draw loop is idle (paused or resting after beat end).
          if (raf.current === 0) {
            again();
            wake();
          }
        },
        batsUrl: latest.current.library.batsUrl,
      };
      const live = old?.alive ? old : new LivePicture(options);
      live.take(options);
      lives.current.set(clipId, live);
      live.attach(el);
    });

  const speaker = shown.mouth === undefined ? undefined : cast.speakers.get(shown.mouth);
  const activeFoe =
    foeCast.foe !== undefined && !broken.has(foeCast.foe.url) ? foeCast.foe : undefined;
  return (
    <div
      className={["stage-timeline", props.className].filter(Boolean).join(" ")}
      data-timeline=""
      data-playing={String(running)}
    >
      <div className="stage-pictures" data-channel="picture">
        {shown.pictures.map((clipId) => {
          const picture = cast.pictures.get(clipId);
          if (picture === undefined) return null;
          const whole = picture.living || isWhole(picture);
          const urls = whole ? [picture.url] : (picture.layers?.map((layer) => layer.url) ?? []);
          const foeComposite = resolveFoeComposite(picture.foeSlot, activeFoe, {
            imageCount: urls.length,
            reducedMotion,
          });
          return (
            <div
              key={`${clipId} ${urls.join(" ")}`}
              ref={keep(`picture ${clipId}`)}
              className="stage-picture"
              data-clip={clipId}
              data-asset-id={picture.id}
              data-images={urls.length}
              data-living={picture.living ? "" : undefined}
            >
              {urls.map((url, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the images of a stack have an order, and two may share a file.
                <Fragment key={index}>
                  <img
                    src={url}
                    alt=""
                    decoding="sync"
                    crossOrigin={picture.living ? "anonymous" : undefined}
                    hidden={broken.has(url)}
                    onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                      if (index > 0 || naturalHeight === 0) return;
                      const ratio = naturalWidth / naturalHeight;
                      setRatios((old) =>
                        old.get(clipId) === ratio ? old : new Map([...old, [clipId, ratio]]),
                      );
                    }}
                    onError={() => brokenPicture(url, clipId, "could not be loaded")}
                  />
                  {activeFoe !== undefined &&
                    foeComposite !== undefined &&
                    index === foeComposite.slotOver && (
                      <div
                        ref={keep(`foe-carrier ${clipId}`)}
                        className="stage-carrier stage-foe-carrier"
                        data-composite-layer="foe-stack"
                      >
                        <FoeOnPicture
                          foe={activeFoe}
                          composite={foeComposite}
                          ratio={ratios.get(clipId)}
                          onError={(failedUrl) =>
                            brokenPicture(failedUrl, activeFoe.id, "could not be loaded")
                          }
                        />
                      </div>
                    )}
                  {[...(cast.faces.get(clipId) ?? [])].flatMap(([who, placed]) =>
                    // Between the images, so a nearer one covers the mouth.
                    index !== (whole ? 0 : placed.talk.image)
                      ? []
                      : [
                          <div
                            key={who}
                            ref={keep(`carrier ${clipId} ${who}`)}
                            className="stage-carrier"
                            data-character={who}
                          >
                            <MouthOnPicture
                              placed={placed}
                              library={library}
                              ratio={ratios.get(clipId)}
                              fit="cover"
                              mouthRef={keep(`face ${clipId} ${who}`)}
                              onError={(file) => brokenPicture(file, clipId, "could not be loaded")}
                            />
                          </div>,
                        ],
                  )}
                </Fragment>
              ))}
              {picture.living && <div className="stage-living" ref={keepLive(clipId)} />}
            </div>
          );
        })}
        <div ref={keep("veil")} className="stage-veil" />
      </div>
      {speaker !== undefined && (
        <div className="stage-stage" data-channel="stage">
          <SpeakerFigure
            key={shown.mouth}
            speaker={speaker}
            library={library}
            mouthRef={keep("mouth")}
            onError={(file) => brokenPicture(file, shown.mouth ?? "", "could not be loaded")}
          />
        </div>
      )}
      {captions && caption !== undefined && (
        <p className="stage-caption" aria-live="polite" data-clip={lineId}>
          {caption}
        </p>
      )}
      {shown.sounds.map(({ clipId, track }) => {
        const media =
          track === "dialogue" ? cast.lines.get(clipId)?.voice : cast.sounds.get(clipId);
        if (media === undefined) return null;
        const key = soundKey(clipId, media);
        return (
          // biome-ignore lint/a11y/useMediaCaption: the captions are drawn above, not as a <track>.
          <audio
            key={key}
            ref={keepVoice(key)}
            src={media.url}
            loop={track === "ambience" || track === "music"}
            preload="auto"
            data-channel={track}
            data-clip={clipId}
            data-asset-id={media.id}
            onError={(event) => {
              const { code, message } = mediaErrorOf(track, media.id, event.currentTarget.error);
              if (track === "dialogue") silent.current.add(clipId);
              reportOnce(message, code, clipId);
            }}
          />
        );
      })}
    </div>
  );
}
