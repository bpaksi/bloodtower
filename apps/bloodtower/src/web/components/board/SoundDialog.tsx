import type { CSSProperties } from "react";
import { CHANNELS, type Channel, type Levels } from "../../lib/audio/levels.ts";
import { PREVIEW_NAMES, type PreviewStatus } from "../../lib/audio/preview.ts";
import { DialogFrame } from "./DialogFrame";

export { levelToGain } from "../../lib/audio/levels.ts";

/**
 * The Sound dialog on the Mac, shown after the first click on the landing screen (R3-UI-03).
 * Board-local: it is not a device control. Each slider has a test clip (see BoardAudio.test).
 * The frame is DialogFrame's (compact); this component adds no dialog chrome.
 */
export function SoundDialog({
  levels,
  muted = false,
  preview = null,
  onLevelChange,
  onTest,
  onRestoreDefaults,
  onContinue,
}: {
  levels: Levels;
  muted?: boolean;
  /** What the last Test press did, or null before one. */
  preview?: PreviewStatus | null;
  onLevelChange: (channel: Channel, level: number) => void;
  onTest: (channel: Channel) => void;
  onRestoreDefaults: () => void;
  onContinue: () => void;
}) {
  return (
    <div className="bt-sound-backdrop">
      <DialogFrame
        size="compact"
        className="bt-ink-in bt-sound-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bt-sound-title"
        data-sound-dialog=""
      >
        <h2 id="bt-sound-title">TV levels</h2>
        <p className="bt-sound-note" data-volume-scope="tv">
          Sets TV Music, Ambient, and Voice levels on this Mac. Tower speaker volume is set on an
          iPad after connecting the Tower.
        </p>
        {muted ? (
          <p className="bt-sound-note" role="status" data-sound-muted-note="">
            TV sound is muted. Turn Sound on to hear changes.
          </p>
        ) : null}
        {CHANNELS.map((channel) => {
          const percent = Math.round(levels[channel] * 100);
          return (
            <div className="bt-sound-row" key={channel}>
              <label htmlFor={`bt-sound-${channel}`}>
                {PREVIEW_NAMES[channel]} <span data-level-percent={channel}>{percent}%</span>
              </label>
              <input
                id={`bt-sound-${channel}`}
                type="range"
                min={0}
                max={100}
                step={1}
                value={percent}
                style={{ "--bt-fill": `${percent}%` } as CSSProperties}
                onChange={(event) => onLevelChange(channel, Number(event.target.value) / 100)}
              />
              <button type="button" onClick={() => onTest(channel)}>
                Test
              </button>
            </div>
          );
        })}
        {preview ? (
          <p
            className="bt-sound-note"
            role={preview.failed ? "alert" : "status"}
            data-preview-status={preview.failed ? "failed" : "playing"}
          >
            {preview.text}
          </p>
        ) : null}
        <div className="bt-sound-actions">
          <button type="button" data-restore-levels="" onClick={onRestoreDefaults}>
            Restore defaults
          </button>
          <button type="button" className="bt-sound-continue" onClick={onContinue}>
            Continue
          </button>
        </div>
      </DialogFrame>
    </div>
  );
}
