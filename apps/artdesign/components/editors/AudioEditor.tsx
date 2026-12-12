"use client";

// Atomic voice / sfx / ambient / music editor: waveform, LUFS readout, spoken text and delivery
// direction, inline audition, takes, prompt and seed history, and the live stage preview.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatLufs, integratedLufs, peaks } from "../../lib/audio.ts";
import { moodsOf, speakersByLine } from "../../lib/character.ts";
import { ownerOf, PREVIEW_ID, packMediaUrl, stageLibraryOf } from "../../lib/stage.ts";
import type { Notice } from "../api.ts";
import { GameArtSearch, poolsWith } from "./BeatEditor.tsx";
import { type EditorContext, PromptHistory, StatusField, TakeStrip } from "./parts.tsx";
import { LineTimingNote, StagePreview, useAnchors } from "./StagePreview.tsx";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;

const MEDIA_ERRORS: Record<number, string> = {
  1: "MEDIA_ERR_ABORTED",
  2: "MEDIA_ERR_NETWORK",
  3: "MEDIA_ERR_DECODE",
  4: "MEDIA_ERR_SRC_NOT_SUPPORTED",
};

type Analysis =
  | { state: "loading" }
  | { state: "unavailable"; reason: string }
  | { state: "error"; code: string; message: string }
  | { state: "ready"; peaks: number[]; lufs: number | undefined; seconds: number };

type AudioContextClass = new () => {
  decodeAudioData: (data: ArrayBuffer) => Promise<{
    numberOfChannels: number;
    sampleRate: number;
    duration: number;
    getChannelData: (channel: number) => Float32Array;
  }>;
  close: () => Promise<void>;
};

/** Fetch and decode a file for its waveform and loudness. Failures carry their error code. */
function useAnalysis(url: string, onError: (notice: Notice) => void): Analysis {
  const [analysis, setAnalysis] = useState<Analysis>({ state: "loading" });
  const report = useRef(onError);
  report.current = onError;
  useEffect(() => {
    let live = true;
    const Ctx = (globalThis as { AudioContext?: AudioContextClass }).AudioContext;
    if (Ctx === undefined) {
      setAnalysis({ state: "unavailable", reason: "this browser has no Web Audio" });
      return;
    }
    const fail = (code: string, message: string) => {
      console.error(`[${code}] ${message}`);
      if (!live) return;
      setAnalysis({ state: "error", code, message });
      report.current({ code, message });
    };
    (async () => {
      let data: ArrayBuffer;
      try {
        const response = await fetch(url);
        if (!response.ok) {
          fail("GF_MEDIA_LOAD", `cannot load ${url}: HTTP ${response.status}.`);
          return;
        }
        data = await response.arrayBuffer();
      } catch (error) {
        fail("GF_MEDIA_LOAD", `cannot load ${url}: ${String(error)}`);
        return;
      }
      const ctx = new Ctx();
      try {
        const buffer = await ctx.decodeAudioData(data);
        const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
          buffer.getChannelData(i),
        );
        if (live) {
          setAnalysis({
            state: "ready",
            peaks: peaks(channels, 160),
            lufs: integratedLufs(channels, buffer.sampleRate),
            seconds: buffer.duration,
          });
        }
      } catch (error) {
        fail("GF_MEDIA_DECODE", `cannot decode ${url}: ${String(error)}`);
      } finally {
        await ctx.close().catch((error: unknown) => {
          console.error(`[GF_MEDIA_DECODE] cannot close the audio context: ${String(error)}`);
        });
      }
    })().catch((error: unknown) => fail("GF_INTERNAL", `audio analysis: ${String(error)}`));
    return () => {
      live = false;
    };
  }, [url]);
  return analysis;
}

function Waveform({ analysis }: { analysis: Analysis }) {
  switch (analysis.state) {
    case "loading":
      return <p className="muted small">Measuring…</p>;
    case "unavailable":
      return <p className="muted small">Waveform and LUFS unavailable: {analysis.reason}.</p>;
    case "error":
      return (
        <p className="media-error" role="alert">
          <span className="code">{analysis.code}</span> {analysis.message}
        </p>
      );
    case "ready": {
      const w = analysis.peaks.length;
      return (
        <figure className="waveform">
          <svg
            viewBox={`0 0 ${Math.max(w, 1)} 40`}
            preserveAspectRatio="none"
            role="img"
            aria-label="Waveform"
          >
            {analysis.peaks.map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: peaks are positional.
              <rect key={i} x={i} y={20 - p * 20} width={0.8} height={Math.max(p * 40, 0.5)} />
            ))}
          </svg>
          <figcaption className="mono small">
            LUFS {formatLufs(analysis.lufs)} · {analysis.seconds.toFixed(2)} s
          </figcaption>
        </figure>
      );
    }
  }
}

/** An inline audition player. Load and play failures are reported with their codes. */
export function Audition(props: { src: string; label: string; onError: (notice: Notice) => void }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [failed, setFailed] = useState<string | undefined>(undefined);
  const report = (code: string, message: string) => {
    console.error(`[${code}] ${message}`);
    setFailed(code);
    props.onError({ code, message });
  };
  return (
    <span className="audition">
      <button
        type="button"
        onClick={() => {
          const el = audio.current;
          if (el === null) return;
          el.currentTime = 0;
          el.play().catch((error: unknown) =>
            report("GF_MEDIA_PLAY", `cannot play ${props.label}: ${String(error)}`),
          );
        }}
      >
        Audition
      </button>
      {/* biome-ignore lint/a11y/useMediaCaption: a raw voice or sound file being auditioned. */}
      <audio
        ref={audio}
        controls
        preload="none"
        src={props.src}
        onError={(event) => {
          const code = event.currentTarget.error?.code;
          report(
            "GF_MEDIA_LOAD",
            `cannot load ${props.label} (${code === undefined ? "unknown" : (MEDIA_ERRORS[code] ?? code)}).`,
          );
        }}
      />
      {failed && <span className="code">{failed}</span>}
    </span>
  );
}

export function AudioEditor({ ctx, asset }: { ctx: EditorContext; asset: Atomic }) {
  const [draft, setDraft] = useState<Atomic>(asset);
  const [text, setText] = useState(asset.text ?? "");
  // A voice line auditions as its speaker's talking avatar: the one a composite names, or the
  // author's pick.
  const authored = useMemo(
    () => speakersByLine(stageLibraryOf(ctx.rows, ctx.packId).assets).get(ctx.row.id)?.[0],
    [ctx.rows, ctx.packId, ctx.row.id],
  );
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const speaker = picked ?? authored?.character ?? "";
  const mood = speaker === authored?.character ? authored?.mood : undefined;
  const characters = ctx.rows.filter((row) => row.section === "characters" && !row.suppressed);
  const voiced = draft.kind === "voice" && speaker !== "";
  const library = useMemo(
    () =>
      stageLibraryOf(ctx.rows, ctx.packId, {
        assets: {
          [ctx.row.id]: draft,
          ...(voiced
            ? {
                [PREVIEW_ID]: {
                  type: "composite" as const,
                  layers: {
                    speaker: { character: speaker, ...(mood === undefined ? {} : { mood }) },
                    voice: ctx.row.id,
                  },
                },
              }
            : {}),
        },
      }),
    [ctx.rows, ctx.packId, ctx.row.id, draft, voiced, speaker, mood],
  );
  const anchors = useAnchors(ctx);
  const shown = characters.find((row) => row.id === speaker);
  const url = (file: string) => packMediaUrl(ownerOf(ctx.rows, ctx.packId, file), file);
  const saveDraft = (next: Atomic) => {
    setDraft(next);
    void ctx.save(next);
  };
  return (
    <div className="editor audio-editor">
      {draft.file === undefined ? (
        <p className="muted">No file yet (missing). Waveform and LUFS unavailable.</p>
      ) : (
        <>
          <AnalysisView key={draft.file} url={url(draft.file)} onError={ctx.notify} />
          <Audition src={url(draft.file)} label={draft.file} onError={ctx.notify} />
        </>
      )}
      <StatusField
        status={draft.status}
        disabled={!ctx.editable || ctx.busy}
        onApprove={() => saveDraft({ ...draft, status: "final" })}
      />
      {draft.kind === "voice" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const next = { ...draft };
            if (text === "") delete next.text;
            else next.text = text;
            saveDraft(next);
          }}
        >
          <label className="field">
            <span>Spoken text</span>
            <textarea
              rows={3}
              value={text}
              disabled={!ctx.editable}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button type="submit" disabled={!ctx.editable || ctx.busy}>
            Save text
          </button>
        </form>
      )}
      <PromptHistory
        ctx={ctx}
        label={draft.kind === "voice" ? "TTS delivery style & seed" : "Prompt & seed"}
        prompt={asset.prompt}
      />
      <TakeStrip
        file={draft.file}
        rejects={draft.rejects ?? []}
        disabled={!ctx.editable || ctx.busy}
        render={(file) => <Audition src={url(file)} label={file} onError={ctx.notify} />}
        onChange={({ file, rejects, draft: isDraft }) => {
          const next: Atomic = { ...draft, status: isDraft ? "draft" : draft.status };
          if (file === undefined) delete next.file;
          else next.file = file;
          if (rejects.length > 0) next.rejects = rejects;
          else delete next.rejects;
          saveDraft(next);
        }}
      />
      <GameArtSearch
        ctx={ctx}
        modalities={["audio"]}
        kind={draft.kind}
        pools={poolsWith(ctx.rows, ctx.row.id)}
      />
      {draft.kind === "voice" && (
        <section aria-label="Talking avatar">
          <h3>Talking avatar</h3>
          <label className="field inline">
            <span>Speaker</span>
            <select value={speaker} onChange={(event) => setPicked(event.target.value)}>
              <option value="">none</option>
              {characters.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          <LineTimingNote library={library} file={draft.file} onError={ctx.notify} />
        </section>
      )}
      <StagePreview
        library={library}
        refFor={() => (voiced ? PREVIEW_ID : ctx.row.id)}
        moods={voiced && shown ? moodsOf(shown.value as SourceCharacter) : []}
        anchors={anchors}
        onError={ctx.notify}
      />
    </div>
  );
}

function AnalysisView({ url, onError }: { url: string; onError: (notice: Notice) => void }) {
  return <Waveform analysis={useAnalysis(url, onError)} />;
}
