"use client";

import type { NightSave } from "bloodtower-protocols";
import type { ReactNode } from "react";
import { type Shell, useShellBackdrop } from "../board/ShellBackdrop.tsx";

/**
 * The iPad when there is nothing to do on it (#1195, #1189): the base pack's shell painting and a
 * few words, so the iPad and the TV show the same hill before the night, after it, and when lost.
 */
export type StandbyKind = "joining" | "waiting-tv" | "lost" | "farewell";

const COPY: Record<StandbyKind, { kicker: string; title: string; line: string }> = {
  joining: {
    kicker: "Blood Tower",
    title: "Finding the table",
    line: "One moment.",
  },
  "waiting-tv": {
    kicker: "This iPad is ready",
    title: "Waiting for the TV",
    line: "Open the Story board on the TV. The night begins there.",
  },
  lost: {
    kicker: "Hold on",
    title: "Out of reach",
    line: "This iPad lost the server. It keeps looking, and comes back by itself.",
  },
  farewell: {
    kicker: "Done for tonight",
    title: "The night is over",
    line: "To play again, open the Story board on the TV and scan its code.",
  },
};

/** What happened to the game, in words. A save that failed is never called saved (#1189). */
export const nightSaveLine = (save: NightSave | undefined): string | null => {
  if (!save) return null;
  const story = save.story ?? "Your game";
  if (save.status === "saved") {
    return save.day
      ? `${story} is saved on day ${save.day}. Continue it next time.`
      : `${story} is saved. Continue it next time.`;
  }
  if (save.status === "failed") {
    return `The last save of ${save.story ?? "your game"} did not work. Next time it may be further back, or gone.`;
  }
  return "No game is left unfinished.";
};

export function Standby({
  kind,
  save,
  shell: shellProp,
  children,
}: {
  kind: StandbyKind;
  save?: NightSave | undefined;
  /** Optional shell override for unit tests; defaults to the base pack's `shell.waiting` beat. */
  shell?: Shell | undefined;
  children?: ReactNode;
}) {
  const copy = COPY[kind];
  const saved = nightSaveLine(save);
  const loadedShell = useShellBackdrop("shell.waiting");
  const shell = shellProp ?? loadedShell;
  return (
    <div className="bt-standby" data-standby={kind}>
      <div className="bt-standby-art" aria-hidden="true">
        {shell.kind === "beat" ? (
          // biome-ignore lint/performance/noImgElement: base-pack painting served from the session host
          <img
            className="bt-standby-art-img"
            src={shell.painting}
            alt=""
            onError={shell.onPaintingError}
          />
        ) : null}
      </div>
      <div className="bt-standby-words" role={kind === "lost" ? "alert" : "status"}>
        <p className="bt-kicker">{copy.kicker}</p>
        <h1>{copy.title}</h1>
        {/* @bt-visual-ignore: the save line belongs to the farewell only; its words are the state */}
        {saved ? (
          <p className="bt-standby-save" data-night-save={save?.status}>
            {saved}
          </p>
        ) : null}
        <p>{copy.line}</p>
        {shell.kind === "missing" ? (
          <p
            className="bt-standby-warning"
            role={shell.failed ? "alert" : "status"}
            data-standby-missing={shell.failed ? "failed" : "unbound"}
          >
            Base pack artwork unavailable ({shell.failed ? "BT-SHELL-LOAD" : "BT-SHELL-NONE"}).
          </p>
        ) : null}
        {children}
      </div>
    </div>
  );
}
