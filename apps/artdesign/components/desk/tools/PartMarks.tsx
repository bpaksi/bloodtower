"use client";

// One recording of several voices (#1303): the author plays it and says where each part ends. The
// mouths need it, so the take cannot be used before.
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../../lib/errors.ts";
import type { Candidate } from "../../../lib/server/candidates.ts";
import { asNotice, call } from "../../api.ts";
import { refusal } from "../../MediaProblem.tsx";
import { canDecode, decodeBytes, Unopened } from "../../takes/decode.ts";

export function PartMarks(props: {
  take: Candidate;
  url: string;
  nameOf: (who: string) => string;
  busy: boolean;
  onMarked: () => Promise<void>;
}) {
  const { take, url } = props;
  const parts = take.parts ?? [];
  const [shape, setShape] = useState<{ peaks: number[]; ms: number; file: string } | null>(null);
  const [failed, setFailed] = useState("");
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  /** Where each part but the last ends. */
  const [ends, setEnds] = useState<number[]>(() =>
    parts.slice(0, -1).flatMap(({ endMs }) => (endMs === undefined ? [] : [endMs])),
  );
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (!canDecode()) {
      setFailed("This browser cannot open recordings.");
      return;
    }
    let live = true;
    let file: string | undefined;
    const read = async () => {
      const response = await fetch(url);
      if (!response.ok)
        throw new Unopened("GF_MEDIA_LOAD", "cannot load recording", await refusal(response));
      const blob = await response.blob();
      const { peaks, seconds } = await decodeBytes(await blob.arrayBuffer(), 300);
      if (!live) return;
      // Held by the page, so the browser can go to any moment of it.
      file = URL.createObjectURL(blob);
      setShape({ peaks, ms: Math.round(seconds * 1000), file });
    };
    read().catch((error) => {
      const code = error instanceof Unopened ? error.code : "GF_INTERNAL";
      console.error(`[${code}] the parts of ${url}: ${errorText(error)}`);
      if (live) setFailed(`This recording cannot be opened. (${code})`);
    });
    return () => {
      live = false;
      if (file) URL.revokeObjectURL(file);
    };
  }, [url]);
  if (failed)
    return (
      <p className="desk-note refused" role="alert">
        {failed}
      </p>
    );
  if (!shape) return <p role="status">Opening the recording…</p>;
  const wanted = parts.length - 1;
  const next = parts[ends.length];
  const room = at > (ends.at(-1) ?? 0) && at < shape.ms;
  const go = (ms: number) => {
    const to = Math.max(0, Math.min(shape.ms, ms));
    if (audio.current) audio.current.currentTime = to / 1000;
    setAt(Math.round(to));
  };
  const play = () => {
    const element = audio.current;
    if (!element) return;
    if (playing) element.pause();
    else
      element.play().catch((error) => {
        console.error(`[GF_MEDIA_PLAY] ${url}: ${errorText(error)}`);
        setFailed("It could not be played. (GF_MEDIA_PLAY)");
      });
  };
  const save = async () => {
    try {
      await call("/api/making", "POST", {
        action: "mark",
        pack: take.pack,
        row: take.row,
        id: take.id,
        ends: [...ends, shape.ms],
      });
      await props.onMarked();
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] mark the parts: ${notice.message}`);
      setFailed(`${notice.message} (${notice.code})`);
    }
  };
  const loudest = Math.max(...shape.peaks, 0.001);
  return (
    <fieldset className="part-marks" aria-label="Where each part ends">
      {/* biome-ignore lint/a11y/useMediaCaption: the words of each part are beside it. */}
      <audio
        ref={audio}
        src={shape.file}
        preload="auto"
        hidden
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setAt(Math.round(event.currentTarget.currentTime * 1000))}
        onError={() => setFailed("It could not be played. (GF_MEDIA_LOAD)")}
      />
      <div className="part-wave">
        <svg aria-hidden="true" preserveAspectRatio="none" viewBox={`0 0 ${shape.peaks.length} 40`}>
          <path
            d={shape.peaks
              .map(
                (peak, i) => `M${i} ${20 - (peak / loudest) * 19}h.6v${(peak / loudest) * 38}h-.6z`,
              )
              .join("")}
          />
        </svg>
        {ends.map((end, i) => (
          <i key={end} style={{ left: `${(end / shape.ms) * 100}%` }}>
            {String.fromCharCode(65 + i)}
          </i>
        ))}
        <input
          type="range"
          aria-label="Moment in the recording"
          min={0}
          max={shape.ms}
          step={10}
          value={at}
          onChange={(event) => go(event.target.valueAsNumber)}
        />
      </div>
      <p className="beat-saves">
        <button type="button" className="pill-button" onClick={play}>
          {playing ? "Stop" : "Play"}
        </button>
        <span className="meta">{(at / 1000).toFixed(2)} s</span>
      </p>
      {next && ends.length < wanted ? (
        <button
          type="button"
          className="pill-button strong"
          disabled={!room || props.busy}
          onClick={() => setEnds([...ends, at])}
        >
          {props.nameOf(next.who)} ends here: “{next.words}”
        </button>
      ) : (
        <button
          type="button"
          className="pill-button strong"
          disabled={props.busy}
          onClick={() => void save()}
        >
          Keep these
        </button>
      )}{" "}
      {ends.length > 0 && (
        <button type="button" className="pill-button" onClick={() => setEnds(ends.slice(0, -1))}>
          Take back the last
        </button>
      )}
    </fieldset>
  );
}
