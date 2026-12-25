"use client";

// A bed shorter than its clip starts again. This plays the end and then the beginning, so the join can
// be heard on its own before the sound is kept (#1304).
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../../lib/errors.ts";

const SIDE_S = 2;

export function BedJoin({ url, clipMs }: { url: string; clipMs: number }) {
  const [length, setLength] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => {
    clearTimeout(timer.current);
    audio.current?.pause();
    setPlaying(false);
  };
  useEffect(() => {
    const element = audio.current;
    return () => {
      clearTimeout(timer.current);
      element?.pause();
    };
  }, []);
  const hear = async () => {
    const element = audio.current;
    if (!element || length === null) return;
    const side = Math.min(SIDE_S, length / 2);
    element.currentTime = length - side;
    setPlaying(true);
    setFailed(false);
    try {
      await element.play();
      timer.current = setTimeout(stop, side * 2000);
    } catch (error) {
      console.error(`[GF_MEDIA_PLAY] the join of ${url}: ${errorText(error)}`);
      stop();
      setFailed(true);
    }
  };
  const loops = length !== null && length * 1000 < clipMs;
  return (
    <>
      {/* biome-ignore lint/a11y/useMediaCaption: a bed of sound with no words. */}
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        loop
        hidden
        onLoadedMetadata={(event) =>
          setLength(
            Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : null,
          )
        }
        onError={() => console.error(`[GF_MEDIA_LOAD] cannot read how long ${url} is`)}
      />
      {loops && (
        <p className="meta bed-join">
          It lasts {length.toFixed(1)} s, so it starts again to fill {(clipMs / 1000).toFixed(1)} s.{" "}
          <button
            type="button"
            className="pill-button"
            aria-pressed={playing}
            onClick={() => (playing ? stop() : void hear())}
          >
            {playing ? "Stop" : "Hear the join"}
          </button>
          {failed && <span role="alert"> It could not be played.</span>}
        </p>
      )}
    </>
  );
}
