"use client";

import type { DeviceView, SettingView } from "bloodtower-protocols";
import { useEffect, useRef } from "react";
import { settingAsk, settingNote, settingUnit } from "../../lib/settingCopy.ts";

type Act = (promptId: string, actionId: string, args?: Record<string, unknown>) => void;

const optionText = (setting: SettingView, label: string): string => {
  const unit = settingUnit(setting, label);
  return unit ? `${label} ${unit}` : label;
};

/**
 * Game settings on an iPad (#1095): one setting per page, a clear selected state, no Continue
 * button. Picking an option sends the choice and moves to the next setting (or finishes the last).
 * Back steps to the previous setting page so any choice can be changed.
 */
export function SettingsPicker({
  view,
  pageIndex,
  live,
  onAct,
  onAdvance,
}: {
  view: DeviceView;
  pageIndex: number;
  live: boolean;
  onAct: Act;
  onAdvance: (setting: SettingView, optionId: string) => void;
}) {
  const settings = view.settings ?? [];
  const clampedIndex = Math.max(0, Math.min(pageIndex, Math.max(0, settings.length - 1)));
  const current = settings[clampedIndex];

  const currentId = current?.id;
  const onActRef = useRef(onAct);
  onActRef.current = onAct;

  // Tell the TV which setting this iPad moved to only when this iPad changes pages,
  // never in response to another iPad's focus update (avoids multi-iPad focus ping-pong).
  useEffect(() => {
    if (!live || !currentId) return;
    onActRef.current("focus-setting", "focus", { settingId: currentId });
  }, [live, currentId]);

  if (!current) return null;
  const note = settingNote(current);

  return (
    <div
      className="bt-picks"
      data-setting-page={clampedIndex + 1}
      data-setting-pages={settings.length}
    >
      <div className="bt-pick" data-setting={current.id} data-on-tv="true">
        <fieldset>
          <p className="bt-kicker" data-setting-progress="">
            Setting {clampedIndex + 1} of {settings.length}
          </p>
          <legend>{settingAsk(current)}</legend>
          <div className="bt-choice-list">
            {current.options.map((option) => {
              const selected = option.id === current.optionId;
              return (
                <button
                  key={option.id}
                  type="button"
                  className="bt-secondary"
                  data-setting={current.id}
                  data-option={option.id}
                  data-action="set"
                  data-selected={selected ? "true" : "false"}
                  aria-pressed={selected}
                  disabled={!live}
                  onClick={() => {
                    onAct("set-setting", "set", {
                      settingId: current.id,
                      optionId: option.id,
                    });
                    onAdvance(current, option.id);
                  }}
                >
                  {optionText(current, option.label)}
                </button>
              );
            })}
          </div>
          {note ? <p className="bt-pick-note">{note}</p> : null}
        </fieldset>
      </div>
    </div>
  );
}
