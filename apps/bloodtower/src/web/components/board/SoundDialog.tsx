import type { GearView, OfferedAction } from "bloodtower-protocols";
import { type CSSProperties, useState } from "react";
import { VOLUME_NAMES } from "../../../protocols/v2/views.ts";
import { CHANNELS, type Channel, type Levels } from "../../lib/audio/levels.ts";
import { VOLUME_LINE } from "../../lib/volumeTest.ts";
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

export function TowerVolumeStatus({ gear }: { gear: GearView | undefined }) {
  const preview = gear?.previewVolume;
  const kept = gear?.keptVolume;
  return (
    <p className="mt-2 text-base text-[var(--bt-muted)]" data-volume-state="" role="status">
      {kept === undefined
        ? "Recommended default is Quiet. No level kept yet."
        : `Kept level is ${VOLUME_NAMES[kept]}.`}{" "}
      Tower speaker reading unavailable. TV levels are separate.
      {gear?.volumeBusy
        ? preview === undefined
          ? " Waiting for the Tower to respond."
          : ` Playing ${VOLUME_NAMES[preview]}…`
        : preview === undefined
          ? ""
          : ` Previewed ${VOLUME_NAMES[preview]}. Tap Keep or try another level.`}
    </p>
  );
}

/** The iPad only asks the host to play a sample. No audio starts on this device. */
export function TowerVolumeSelector({
  gear,
  live,
  actions,
  settings,
  onAct,
}: {
  gear: GearView | undefined;
  live: boolean;
  settings?: boolean;
  actions?: OfferedAction[];
  onAct: (promptId: string, actionId: string, args?: Record<string, unknown>) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const enabled = live && gear?.towerConnected === true && !gear.volumeBusy;
  const preview = gear?.previewVolume;
  const canKeep = settings
    ? preview !== undefined
    : actions?.some((a) => a.actionId === "volume-keep" && a.open);
  return (
    <>
      <p className="bt-kicker" data-volume-scope="tower">
        Tower volume
      </p>
      <p className="mt-2 text-lg" data-step-instruction="">
        {VOLUME_LINE}
      </p>
      <TowerVolumeStatus gear={gear} />
      <div className="mt-6 flex flex-col gap-3">
        {VOLUME_NAMES.map((name, level) => {
          const prompt = `volume-${level}`;
          const picked = preview === level;
          const offered = settings || actions?.some((a) => a.promptId === prompt && a.open);
          return (
            <button
              key={name}
              type="button"
              className="bt-secondary"
              data-prompt-id={prompt}
              data-action-id="volume-play"
              data-action="volume-play"
              aria-pressed={picked}
              data-selected={picked ? "true" : "false"}
              disabled={!enabled || !offered}
              onClick={() => {
                setConfirm(false);
                if (settings) onAct("gear", "pick", { volume: level, pick: name });
                else onAct(prompt, "volume-play");
              }}
            >
              {name}
            </button>
          );
        })}
        <button
          type="button"
          className="bt-primary"
          disabled={!enabled || !canKeep}
          data-prompt-id="volume-keep"
          data-action-id="volume-keep"
          data-action="volume-keep"
          onClick={() =>
            settings
              ? onAct("gear", "keep-volume", { volume: preview })
              : onAct("volume-keep", "volume-keep")
          }
        >
          Keep
        </button>
        {!settings && gear?.volumeFailed ? (
          confirm ? (
            <>
              <p>Go on without the Tower for everyone?</p>
              <button
                type="button"
                className="bt-secondary"
                disabled={!live}
                onClick={() => onAct("volume-without", "go-on-without")}
              >
                Yes, go on without the Tower
              </button>
              <button type="button" className="bt-secondary" onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="bt-secondary"
              disabled={!live}
              onClick={() => setConfirm(true)}
            >
              Go on without the Tower
            </button>
          )
        ) : null}
      </div>
    </>
  );
}
