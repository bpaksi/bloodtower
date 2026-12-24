"use client";

// The takes of a sound (#1252): the chosen one with its waveform and loudness. Changing takes keeps the
// moment and, while they are matched, the loudness, so only the performance changes.
import { useEffect, useRef, useState } from "react";
import { formatLufs } from "../../lib/audio.ts";
import { freshUrl, MediaProblem, useMediaProblem } from "../MediaProblem.tsx";
import { canDecode, decode, type Recording, Unopened } from "./decode.ts";
import { clock, levels } from "./levels.ts";
import type { Take } from "./takes.ts";
import { usePlayer } from "./usePlayer.ts";
import "./sound.css";

/** Open every take, the chosen one first. The others only have to be measured and ready. */
function useRecordings(takes: readonly Take[], chosen: string | null, urlOf: (t: Take) => string) {
  const [opened, setOpened] = useState<Record<string, Recording | "failed">>({});
  const trouble = useMediaProblem(chosen ?? "");
  const { fail, tries } = trouble;
  const pending = useRef(new Set<string>());
  const have = useRef(opened);
  have.current = opened;
  const ready = chosen === null || opened[chosen] !== undefined;
  useEffect(() => {
    if (!chosen || !canDecode()) return;
    // Opening it again would start it again.
    const kept = have.current[chosen];
    if (kept && kept !== "failed") return;
    let live = true;
    decode(freshUrl(chosen, tries)).then(
      (recording) => setOpened((all) => ({ ...all, [chosen]: recording })),
      (error: unknown) => {
        if (!live) return;
        setOpened((all) => ({ ...all, [chosen]: "failed" }));
        if (error instanceof Unopened) fail(error.code, error.message, error.known);
        else fail("GF_INTERNAL", "open recording", { cause: "unknown", detail: String(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [chosen, tries, fail]);
  const rest = takes.filter((take) => !take.missing).map(urlOf);
  const list = rest.join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the list stands for the takes
  useEffect(() => {
    if (!ready || !canDecode()) return;
    void (async () => {
      for (const url of rest) {
        if (url === chosen || pending.current.has(url) || have.current[url]) continue;
        pending.current.add(url);
        try {
          const recording = await decode(url);
          setOpened((all) => ({ ...all, [url]: recording }));
        } catch (error) {
          // It says why when the author chooses it.
          console.error(`[GF_MEDIA_LOAD] cannot measure ${url}: ${String(error)}`);
        } finally {
          pending.current.delete(url);
        }
      }
    })();
  }, [ready, list]);
  return { opened, trouble };
}

export function SoundPlayer(props: {
  takes: readonly Take[];
  take: Take;
  /** The address of exactly the bytes in use, for an approval. */
  exact: string | null;
  onOpened: (url: string) => void;
}) {
  const { takes, take, exact, onOpened } = props;
  const [match, setMatch] = useState(false);
  const [error, setError] = useState("");
  const urlOf = (item: Take) => (item.now && exact ? exact : item.url);
  const url = urlOf(take);
  const { opened, trouble } = useRecordings(takes, url, urlOf);
  const found = opened[url];
  const recording = found && found !== "failed" ? found : null;
  useEffect(() => {
    if (recording) onOpened(url);
  }, [recording, url, onOpened]);

  const measured = levels(
    takes.map((item) => {
      const one = opened[urlOf(item)];
      return { id: item.id, lufs: one && one !== "failed" ? one.lufs : undefined };
    }),
  );
  const turned = (match && measured[take.id]) || 0;
  const player = usePlayer(recording, turned, (detail) => {
    console.error(`[GF_MEDIA_PLAY] ${detail} (${url})`);
    setError("The browser did not start this recording. Press play again. (GF_MEDIA_PLAY)");
  });
  const { toggle, stop } = player;
  // A take that did not open says why. Nothing is playing then, so the button must not say so.
  useEffect(() => {
    if (found === "failed") stop();
  }, [found, stop]);

  if (trouble.problem) return <MediaProblem trouble={trouble} what="recording" />;
  if (!canDecode())
    return (
      // biome-ignore lint/a11y/useMediaCaption: a raw recording, before it is part of a beat.
      <audio
        key={url}
        className="audio"
        controls
        preload="auto"
        src={url}
        onCanPlay={() => onOpened(url)}
        onError={() => {
          console.error(`[GF_MEDIA_LOAD] cannot play ${url}`);
          setError("This recording does not play. (GF_MEDIA_LOAD)");
        }}
      />
    );
  const at = recording ? Math.min(player.at, recording.seconds) : 0;
  const say = !recording
    ? ""
    : recording.lufs === undefined
      ? "Too short or too quiet to measure, so it plays as it is."
      : turned < -0.05
        ? `Played ${(-turned).toFixed(1)} dB quieter, to match the quietest take.`
        : "";
  return (
    <div className="sound-player" aria-busy={!recording}>
      <div className="sound-wave">
        {recording && (
          <>
            <Bars peaks={recording.peaks} share={at / recording.seconds} />
            <input
              type="range"
              min={0}
              max={recording.seconds}
              step={0.01}
              value={at}
              aria-label="Position"
              aria-valuetext={`${clock(at)} of ${clock(recording.seconds)}`}
              onChange={(event) => player.seek(Number(event.target.value))}
            />
          </>
        )}
      </div>
      <div className="sound-row">
        <button
          type="button"
          className="pill-button"
          disabled={!recording}
          onClick={() => {
            setError("");
            toggle();
          }}
        >
          {player.playing ? "Pause" : "Play"}
        </button>
        <span className="meta">
          {recording ? `${clock(at)} of ${clock(recording.seconds)}` : "Opening…"}
        </span>
        {recording && (
          <span className="meta">
            Loudness {recording.lufs === undefined ? "not measured" : formatLufs(recording.lufs)}
          </span>
        )}
      </div>
      {takes.length > 1 && (
        <label className="sound-match">
          <input
            type="checkbox"
            checked={match}
            onChange={(event) => setMatch(event.target.checked)}
          />
          <span>Play every take equally loud</span>
        </label>
      )}
      {say && (
        <p role="status" className="meta">
          {say}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** The waveform, brighter where it has played. */
function Bars({ peaks, share }: { peaks: readonly number[]; share: number }) {
  return (
    <svg viewBox={`0 0 ${Math.max(peaks.length, 1)} 100`} preserveAspectRatio="none" aria-hidden>
      {peaks.map((peak, at) => (
        <rect
          // biome-ignore lint/suspicious/noArrayIndexKey: peaks are positional
          key={at}
          x={at + 0.15}
          y={50 - Math.max(peak * 50, 0.6)}
          width={0.7}
          height={Math.max(peak * 100, 1.2)}
          opacity={at / peaks.length < share ? 1 : 0.42}
        />
      ))}
    </svg>
  );
}
