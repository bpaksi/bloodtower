"use client";

import type { BoardView, SettingView } from "bloodtower-protocols";
import { useEffect, useRef, useState } from "react";
import {
  chosenIndex,
  chosenLabel,
  settingAsk,
  settingKind,
  settingNote,
  settingUnit,
} from "../../lib/settingCopy.ts";
import { DialFace } from "../DialFace.tsx";

/** Formats one chosen setting for the TV's progressive subtitle (#1095). */
export const settingSummaryPart = (setting: SettingView): string => {
  const label = chosenLabel(setting);
  if (setting.id === "party-size") {
    return `${label} ${label === "1" ? "player" : "players"}`;
  }
  if (setting.id === "hints") {
    return `Hints ${setting.optionId === "on" ? "on" : "off"}`;
  }
  return `${setting.label}: ${label}`;
};

/** The values of the row in hand, all of them, with the chosen one marked. */
function Values({ setting }: { setting: SettingView }) {
  const kind = settingKind(setting);
  if (kind === "dial") {
    return (
      <DialFace
        labels={setting.options.map((option) => option.label)}
        index={chosenIndex(setting)}
        numerals
      />
    );
  }
  return (
    <ul className="bt-stage-values" data-kind={kind}>
      {setting.options.map((option) => (
        <li
          key={option.id}
          data-stage-option={option.id}
          data-chosen={option.id === setting.optionId ? "true" : "false"}
        >
          {option.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * Game settings on the TV (#1095, #1180). The header shows the story title and a subtitle that
 * fills in as choices are made (never showing a value not yet chosen). Display only: the iPads
 * pick one setting per page.
 */
export function SettingsStage({ view }: { view: BoardView }) {
  const settings = view.settings ?? [];
  const focusedIndex = Math.max(
    0,
    settings.findIndex((row) => row.id === view.settingFocus),
  );
  const focused = settings[focusedIndex] ?? settings[0];
  const [chosenIds, setChosenIds] = useState<string[]>([]);
  const prevStoryRef = useRef<string | undefined>(view.storyTitle);
  const prevValuesRef = useRef<Record<string, string>>({});
  const seenFocusRef = useRef<string | undefined>(undefined);
  const prevHelpRef = useRef<boolean>(Boolean(view.help));
  const prevGearOpensRef = useRef<number>(view.gear?.opens ?? 0);

  useEffect(() => {
    const helpOpen = Boolean(view.help);
    const gearOpens = view.gear?.opens ?? 0;
    const overlayChanged =
      helpOpen !== prevHelpRef.current || gearOpens !== prevGearOpensRef.current;
    prevHelpRef.current = helpOpen;
    prevGearOpensRef.current = gearOpens;

    if (prevStoryRef.current !== view.storyTitle) {
      prevStoryRef.current = view.storyTitle;
      prevValuesRef.current = Object.fromEntries(settings.map((row) => [row.id, row.optionId]));
      seenFocusRef.current = view.settingFocus;
      setChosenIds([]);
      return;
    }
    const newlyChosen: string[] = [];
    for (let i = 0; i < settings.length; i += 1) {
      const row = settings[i];
      if (!row) continue;
      const prev = prevValuesRef.current[row.id];
      if (prev !== undefined && prev !== row.optionId) {
        newlyChosen.push(row.id);
      }
      if (i < focusedIndex) {
        newlyChosen.push(row.id);
      }
      prevValuesRef.current[row.id] = row.optionId;
    }
    // On the last setting (e.g. Hints), a non-overlay repeat broadcast at the same focus means the
    // player picked an option (including the default value like Hints On): show it in the subtitle.
    const lastRow = settings.at(-1);
    if (
      !overlayChanged &&
      lastRow &&
      focusedIndex === settings.length - 1 &&
      seenFocusRef.current === lastRow.id
    ) {
      newlyChosen.push(lastRow.id);
    }
    seenFocusRef.current = view.settingFocus ?? focused?.id;
    if (newlyChosen.length > 0) {
      setChosenIds((current) => {
        const next = new Set(current);
        let changed = false;
        for (const id of newlyChosen) {
          if (!next.has(id)) {
            next.add(id);
            changed = true;
          }
        }
        return changed ? [...next] : current;
      });
    }
  }, [
    view.storyTitle,
    view.settingFocus,
    view.help,
    view.gear?.opens,
    settings,
    focusedIndex,
    focused?.id,
  ]);

  if (!focused) {
    return (
      <div data-startup-panel="game-settings">
        <h1 className="bt-startup-title" data-settings-story="">
          {view.storyTitle ?? "Tonight’s story"}
        </h1>
        <p className="bt-startup-cue">This story has nothing to set. Go on from an iPad.</p>
      </div>
    );
  }
  const chosenSet = new Set(chosenIds);
  const subtitle = settings
    .filter((row) => chosenSet.has(row.id))
    .map(settingSummaryPart)
    .join(" · ");
  const label = chosenLabel(focused);
  const kind = settingKind(focused);
  const unit = settingUnit(focused, label);
  const note = settingNote(focused);
  return (
    <div data-startup-panel="game-settings">
      <header className="bt-settings-header">
        <h1 className="bt-startup-title" data-settings-story="">
          {view.storyTitle ?? "Tonight’s story"}
        </h1>
        {subtitle ? (
          <p className="bt-startup-cue" data-settings-subtitle="" role="status">
            {subtitle}
          </p>
        ) : null}
      </header>
      {/* The key replays the ink-in when another row takes the stage, not when its value changes. */}
      <section
        key={focused.id}
        className="bt-setting-stage"
        data-setting={focused.id}
        data-setting-focus=""
        data-kind={kind}
      >
        <h2 className="bt-settings-ask">{settingAsk(focused)}</h2>
        <Values setting={focused} />
        <p className={kind === "dial" ? "bt-stage-chosen" : "bt-visually-hidden"} role="status">
          <b data-setting-value="">{label}</b>
          {unit ? ` ${unit}` : null}
        </p>
        {note ? <p className="bt-stage-note">{note}</p> : null}
      </section>
    </div>
  );
}
