import { captionText } from "@dark-tower/stage-player/caption";

/** Only `[pause N]` with a numeric N. Words like `[paused]` stay on screen. */
const PAUSE_TAG = /\[pause\s+\d+(?:\.\d+)?\]/gi;

const stripPauseTags = (text: string): string =>
  text.replace(PAUSE_TAG, " ").replace(/\s+/g, " ").trim();

/** Stage directions like `(whisper)` never reach the board or a device caption. */
const stripStyleDirections = (text: string): string =>
  text
    .replace(/\s*\([^)]*\)\s*/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();

/**
 * Copy shown on the Story board or a device.
 * `[pause N]` pacing tags stay in the pack and the avatar source; they never reach the screen.
 * Uses `captionText` from `stage-player`, so board, device and the Keeper's face share one parser.
 */
export const displayCaption = (text: string): string => {
  try {
    return stripStyleDirections(captionText(text));
  } catch {
    return stripStyleDirections(stripPauseTags(text));
  }
};
