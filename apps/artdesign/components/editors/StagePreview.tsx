"use client";

// The live preview inside every focus editor: the shared <StagePlayer /> with a "Cycle variant /
// Test mood" bar. Errors from the player are reported with their stage code (decision 0003).
import { type StageErrorCode, type StageLibrary, StagePlayer } from "@dark-tower/stage-player";
import { useState } from "react";
import type { Notice } from "../api.ts";

export type StagePreviewProps = {
  library: StageLibrary;
  /** The asset to play for a variant draw; `undefined` plays a beat that resolved to nothing. */
  refFor: (variant: number) => string | undefined;
  beatId?: string | undefined;
  /** Moods offered by "Test mood". */
  moods: readonly string[];
  onError: (notice: Notice) => void;
};

export function StagePreview(props: StagePreviewProps) {
  const [variant, setVariant] = useState(0);
  const [mood, setMood] = useState<string | undefined>(undefined);
  const [replay, setReplay] = useState(0);
  const ref = props.refFor(variant);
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
        library={props.library}
        beat={{ id: props.beatId ?? "artdesign.preview", ref, key: `${replay}:${variant}` }}
        variant={variant}
        mood={mood}
        cameraMoves
        onError={report}
      />
    </section>
  );
}
