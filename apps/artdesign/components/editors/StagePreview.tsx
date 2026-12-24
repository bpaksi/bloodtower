"use client";

// The live preview inside every focus editor: the shared <StagePlayer /> with a "Cycle variant /
// Test mood" bar. A speaking character lip-syncs to the line's `line.json` when the take has one
// (#1031). Errors from the player are reported with their stage code (decision 0003).
import {
  type LineTiming,
  type StageErrorCode,
  type StageLibrary,
  StagePlayer,
} from "@dark-tower/stage-player";
import { useEffect, useMemo, useState } from "react";
import { type Anchor, own } from "../../lib/authoring.ts";
import { asNotice, call, type Notice } from "../api.ts";

export type StagePreviewProps = {
  library: StageLibrary;
  /** The asset to play for a variant draw; `undefined` plays a beat that resolved to nothing. */
  refFor: (variant: number) => string | undefined;
  beatId?: string | undefined;
  /** Moods offered by "Test mood". */
  moods: readonly string[];
  /** Calibrated mouth points by portrait asset id. */
  anchors?: Readonly<Record<string, Anchor>> | undefined;
  onError: (notice: Notice) => void;
};

/** The calibrated mouth points the open pack sees: its own over the base's. */
export function useAnchors(layers: {
  authoring: { anchors?: Record<string, Anchor> | undefined };
  baseAuthoring: { anchors?: Record<string, Anchor> | undefined };
}): Record<string, Anchor> {
  const { anchors } = layers.authoring;
  const base = layers.baseAuthoring.anchors;
  return useMemo(() => ({ ...base, ...anchors }), [base, anchors]);
}

/** The pack that serves `file`, read from the media URL the library gives it. */
const packOf = (library: StageLibrary, file: string): string =>
  new URL(library.resolveUrl?.(file) ?? file, "http://artdesign").searchParams.get("pack") ?? "";

/** The timing beside a voice take, `undefined` when it has none. */
export async function loadLineTiming(
  library: StageLibrary,
  file: string,
): Promise<LineTiming | undefined> {
  try {
    const { timing } = await call<{ timing: LineTiming | null }>("/api/studio", "POST", {
      pack: packOf(library, file),
      action: "timing",
      file,
    });
    return timing ?? undefined;
  } catch (error) {
    const notice = asNotice(error);
    throw new Error(`${notice.code}: ${notice.message}`);
  }
}

/** Says whether a voice take has lip-sync timing. */
export function LineTimingNote(props: {
  library: StageLibrary;
  file: string | undefined;
  onError: (notice: Notice) => void;
}) {
  const { library, file, onError } = props;
  const [state, setState] = useState<{ cues: number } | { error: string }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the take's file is what changes it.
  useEffect(() => {
    setState(undefined);
    if (file === undefined) return;
    let live = true;
    loadLineTiming(library, file).then(
      (timing) => {
        if (live) setState({ cues: timing?.cues.length ?? 0 });
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[GF_STUDIO] lip-sync timing of ${file}: ${message}`);
        if (!live) return;
        setState({ error: message });
        onError({ code: "GF_STUDIO", message });
      },
    );
    return () => {
      live = false;
    };
  }, [file]);
  if (file === undefined) {
    return <p className="muted small">Lip-sync timing unavailable: the line has no take.</p>;
  }
  if (state === undefined) return <p className="muted small">Reading lip-sync timing…</p>;
  if ("error" in state) {
    return (
      <p className="small error" role="alert">
        <span className="code">GF_STUDIO</span> {state.error}
      </p>
    );
  }
  return (
    <p className="small">
      {state.cues > 0
        ? `Lip-sync timing: ${state.cues} cues.`
        : "Lip-sync timing: none for this take, so the mouth runs a talking cycle."}
    </p>
  );
}

export function StagePreview(props: StagePreviewProps) {
  const [variant, setVariant] = useState(0);
  const [mood, setMood] = useState<string | undefined>(undefined);
  const [replay, setReplay] = useState(0);
  const ref = props.refFor(variant);
  const library = useMemo<StageLibrary>(
    () => ({
      ...props.library,
      loadLineTiming: (file) => loadLineTiming(props.library, file),
      mouthAnchor: (id) => (props.anchors === undefined ? undefined : own(props.anchors, id)),
    }),
    [props.library, props.anchors],
  );
  const report = (message: string, code: StageErrorCode) => {
    console.error(`[GF_STAGE] ${code}: ${message}`);
    props.onError({ code: "GF_STAGE", message: `${code}: ${message}` });
  };
  return (
    <section className="stage-preview" aria-label="Live preview">
      <div className="preview-bar" role="toolbar" aria-label="Preview controls">
        <button type="button" onClick={() => setVariant((v) => v + 1)}>
          Cycle variant
        </button>
        <span className="muted small">draw {variant}</span>
        <label className="field inline">
          <span>Test mood</span>
          <select
            aria-label="Test mood"
            value={mood ?? "(authored)"}
            onChange={(event) =>
              setMood(event.target.value === "(authored)" ? undefined : event.target.value)
            }
          >
            <option value="(authored)">authored</option>
            <option value="">default</option>
            {props.moods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setReplay((r) => r + 1)}>
          Replay
        </button>
        <span className="muted small mono">{ref ?? "nothing bound"}</span>
      </div>
      <StagePlayer
        className="stage"
        library={library}
        beat={{ id: props.beatId ?? "artdesign.preview", ref, key: `${replay}:${variant}` }}
        variant={variant}
        mood={mood}
        cameraMoves
        onError={report}
      />
    </section>
  );
}
