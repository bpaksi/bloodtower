"use client";
// The Keeper's talking face (#1336): a portrait, a whole picture for each mouth, and Rhubarb's timing.
// It was asset-studio's `TalkingAvatar`, and does the same with the same files.
// MIT License. Copyright (c) 2026 asset-studio contributors. The notice is in ./talking-face.LICENSE.

import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type AvatarManifest, avatarUrl, mouthFiles, rhubarbSchema } from "./avatar.ts";
import { faceCaption } from "./caption.ts";
import { type MouthCue, type MouthShape, shapeAt } from "./lipsync.ts";

/** Rhubarb's closed mouth. */
const REST = "X" satisfies MouthShape;

// Inside the click that changed the line, so that a browser which wants a tap for sound allows play().
const useGestureEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

type Cues = readonly MouthCue[];
// Shared by every face on the page, so a line that makes a new one reads nothing again. A failure is
// not kept: the next face tries again.
const loaded = new Map<string, Cues>();
const loading = new Map<string, Promise<Cues>>();

function loadTiming(url: string): Promise<Cues> {
  const under = loading.get(url);
  if (under) return under;
  const read = async (): Promise<Cues> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { mouthCues } = rhubarbSchema.parse(await response.json());
    const cues = mouthCues.map(({ start, end, value }) => ({ time: start, end, shape: value }));
    loaded.set(url, cues);
    return cues;
  };
  const pending = read().finally(() => loading.delete(url));
  loading.set(url, pending);
  return pending;
}

const ready = (manifest: AvatarManifest, baseUrl: string): Map<string, Cues | Error> =>
  new Map(
    manifest.lines.flatMap(({ line_id, timing }) => {
      const cues = loaded.get(avatarUrl(baseUrl, timing));
      return cues ? [[line_id, cues] as const] : [];
    }),
  );

/** Every line's timing, loaded up front, so that playing waits for the sound alone. */
function useTimings(manifest: AvatarManifest, baseUrl: string) {
  const [timings, setTimings] = useState(() => ready(manifest, baseUrl));
  useEffect(() => {
    let gone = false;
    setTimings(ready(manifest, baseUrl));
    for (const { line_id, timing } of manifest.lines) {
      const url = avatarUrl(baseUrl, timing);
      if (loaded.has(url)) continue;
      const keep = (found: Cues | Error) => {
        if (!gone) setTimings((before) => new Map(before).set(line_id, found));
      };
      loadTiming(url).then(keep, (error: unknown) => {
        const why = error instanceof Error ? error.message : String(error);
        keep(new Error(`timing for ${line_id} could not be loaded: ${why}`));
      });
    }
    return () => {
      gone = true;
    };
  }, [manifest, baseUrl]);
  return timings;
}

const FILL: CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%" };

export type TalkingFaceProps = {
  readonly manifest: AvatarManifest;
  /** The line to play. Another one plays on the same audio element. */
  readonly lineId: string;
  /** The face's folder, such as `/avatars/keeper/`. */
  readonly baseUrl: string;
  readonly onEnd?: (() => void) | undefined;
  /** The line, its timing or its sound cannot be used. The caption still shows. */
  readonly onError?: ((error: Error) => void) | undefined;
  readonly className?: string | undefined;
};

export function TalkingFace(props: TalkingFaceProps) {
  const { manifest, lineId, baseUrl, className } = props;
  const audioRef = useRef<HTMLAudioElement>(null);
  const [shape, setShape] = useState<MouthShape>(REST);
  const [needsTap, setNeedsTap] = useState(false);
  const line = manifest.lines.find(({ line_id }) => line_id === lineId);
  const timing = useTimings(manifest, baseUrl).get(lineId);
  const frames = useMemo(() => mouthFiles(manifest.mouths), [manifest.mouths]);
  const latest = useRef({ props, timing });
  latest.current = { props, timing };

  useEffect(() => {
    if (line === undefined) {
      const why = `line_id "${lineId}" is not in manifest "${manifest.id}"`;
      latest.current.props.onError?.(new Error(why));
    } else if (timing instanceof Error) latest.current.props.onError?.(timing);
  }, [line, lineId, manifest.id, timing]);

  // The sound is the clock: a pause, a jump or a wait for the network all move its time.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio === null) return;
    let frame = 0;
    const look = () => {
      const { timing } = latest.current;
      const cues = timing === undefined || timing instanceof Error ? [] : timing;
      setShape(audio.ended ? REST : shapeAt(cues, audio.currentTime, REST));
    };
    const step = () => {
      look();
      frame = audio.paused || audio.ended ? 0 : requestAnimationFrame(step);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };
    const start = () => {
      if (frame === 0) step();
    };
    const ended = () => {
      stop();
      look();
      latest.current.props.onEnd?.();
    };
    const failed = () => {
      stop();
      setShape(REST);
      const why = `audio could not be played: ${audio.currentSrc}`;
      latest.current.props.onError?.(new Error(why));
    };
    const heard = { playing: start, pause: look, seeked: look, ended, error: failed };
    for (const [name, listener] of Object.entries(heard)) audio.addEventListener(name, listener);
    return () => {
      stop();
      for (const [name, listener] of Object.entries(heard))
        audio.removeEventListener(name, listener);
    };
  }, []);

  const play = useCallback(() => {
    setNeedsTap(false);
    audioRef.current?.play().catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : undefined;
      if (name === "NotAllowedError") setNeedsTap(true);
      // A new line, or a face that goes, stops the one before. Nothing is wrong then.
      else if (name !== "AbortError")
        latest.current.props.onError?.(error instanceof Error ? error : new Error(String(error)));
    });
  }, []);
  const audioPath = line?.audio;
  useGestureEffect(() => {
    setShape(REST);
    if (audioPath !== undefined) play();
  }, [audioPath, play]);
  useEffect(() => {
    const audio = audioRef.current;
    return () => audio?.pause();
  }, []);

  const shown = (manifest.mouths as Record<string, string>)[shape];
  return (
    <figure
      className={className}
      style={{ margin: 0 }}
      data-talking-avatar={manifest.id}
      data-letter={shape}
    >
      <div style={{ position: "relative" }}>
        <img
          src={avatarUrl(baseUrl, manifest.portrait)}
          alt={manifest.name}
          style={{ display: "block", width: "100%", height: "auto" }}
        />
        {frames.map((path) => (
          <img
            key={path}
            src={avatarUrl(baseUrl, path)}
            alt=""
            aria-hidden="true"
            draggable={false}
            style={{ ...FILL, visibility: path === shown ? "visible" : "hidden" }}
          />
        ))}
        {needsTap && (
          <button
            type="button"
            onClick={play}
            aria-label={`Play ${manifest.name}`}
            style={{
              ...FILL,
              border: 0,
              background: "rgba(0, 0, 0, 0.35)",
              color: "white",
              font: "inherit",
              fontSize: "1.25em",
              cursor: "pointer",
            }}
          >
            ▶ Tap to play
          </button>
        )}
      </div>
      {line !== undefined && <figcaption aria-live="polite">{faceCaption(line.text)}</figcaption>}
      {/* biome-ignore lint/a11y/useMediaCaption: the caption stands beside it. */}
      <audio
        ref={audioRef}
        src={audioPath === undefined ? undefined : avatarUrl(baseUrl, audioPath)}
        preload="auto"
      />
    </figure>
  );
}
