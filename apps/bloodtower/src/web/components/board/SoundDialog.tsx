import type { CSSProperties } from "react";
import { CHANNELS, type Channel, type Levels } from "../../lib/audio/levels.ts";
import { DialogFrame } from "./DialogFrame";

export { levelToGain } from "../../lib/audio/levels.ts";

const LABELS: Record<Channel, string> = {
  music: "Music",
  ambient: "Ambient",
  voice: "Voice",
};

/**
 * The Sound dialog on the Mac, shown after the first click on the landing screen (R3-UI-03).
 * Board-local: it is not a device control. Each slider has a test clip (see BoardAudio.test).
 * The frame is DialogFrame's (compact); this component adds no dialog chrome.
 */
export function SoundDialog({
  levels,
  muted = false,
  onLevelChange,
  onTest,
  onContinue,
}: {
  levels: Levels;
  muted?: boolean;
  onLevelChange: (channel: Channel, level: number) => void;
  onTest: (channel: Channel) => void;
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
                {LABELS[channel]} <span data-level-percent={channel}>{percent}%</span>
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
        <button type="button" className="bt-sound-continue" onClick={onContinue}>
          Continue
        </button>
      </DialogFrame>
    </div>
  );
}
