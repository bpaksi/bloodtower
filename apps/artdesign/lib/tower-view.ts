// What every window is told about the Tower (#1339). Shared by the server and the browser.

/** A TV shows its picture a little late. The Tower waits for it by this much. */
export const DELAY_MAX_MS = 500;
export const DELAY_STEP_MS = 10;
/** The Tower's own levels, by number. */
export const VOLUMES = ["Loud", "Medium", "Quiet", "Off"] as const;

export type TowerSettings = { delayMs: number; volume: number };
/** The volume the game starts a day with, so a beat sounds the same in both. */
export const TOWER_SETTINGS: TowerSettings = { delayMs: 0, volume: 2 };

export const isDelay = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 0 && Number(value) <= DELAY_MAX_MS;
export const isVolume = (value: unknown): value is number =>
  Number.isInteger(value) && VOLUMES[Number(value)] !== undefined;

export type TowerStep =
  | "off"
  | "connecting"
  | "calibrating"
  | "ready"
  /** Connected, but calibrating did not end well. */
  | "uncalibrated"
  | "disconnecting";

/** What has the Tower: a beat or the delay test, or one light or sound that is tried. */
export type TowerPlaying = {
  readonly window: string;
  readonly run: number;
  readonly kind: "beat" | "try";
};

export type TowerView = {
  step: TowerStep;
  /** When this step began, by this computer's clock. */
  since: number;
  settings: TowerSettings;
  /** Not the real Tower: the one the tests use. */
  practice: boolean;
  problem?: { code: string; message: string; fix?: string };
  /** The window that has the Tower, and which press of Play or Try it was. */
  playing: TowerPlaying | null;
  /** What last went wrong with a beat's clip. The next Play takes it away. */
  trouble?: { code: string; message: string };
  /** What went wrong in the full-screen window, for the desk to show. */
  stage?: { at: number; window: string; code: string; message: string };
};

/** The state in words, for the button. `now` counts the seconds of a wait. */
export function towerWords(view: TowerView, now: number): string {
  const seconds = Math.max(0, Math.floor((now - view.since) / 1000));
  switch (view.step) {
    case "off":
      if (!view.problem) return "Not connected";
      return view.problem.code === "unexpected-disconnect"
        ? "Connection lost"
        : "Could not connect";
    case "connecting":
      return `Connecting, ${seconds} s`;
    case "calibrating":
      return `Calibrating, ${seconds} s`;
    case "ready":
      return view.practice ? "Practice Tower" : "Connected";
    case "uncalibrated":
      return "Not calibrated";
    case "disconnecting":
      return "Disconnecting";
  }
}
