import type { Channel } from "./levels.ts";

/*
 * What the TV levels dialog says about a Test press (#1517): that the sample is playing, or why it
 * is not, with a code. A press is never silent without a word.
 */

export const PREVIEW_NAMES: Record<Channel, string> = {
  music: "Music",
  ambient: "Ambient",
  voice: "Voice",
};

/** A preview that started, with the moment it stops; or why it did not start. */
export type PreviewResult =
  | { readonly ok: true; readonly ended: Promise<void> }
  | { readonly ok: false; readonly code: PreviewCode };

export type PreviewCode =
  | "BT-PREVIEW-HOST"
  | "BT-PREVIEW-MUTED"
  | "BT-PREVIEW-ZERO"
  | "BT-PREVIEW-NO-AUDIO"
  | "BT-PREVIEW-BLOCKED"
  | "BT-PREVIEW-LOAD"
  | "BT-PREVIEW-FAILED";

/** Presses that stay silent because the table set it so; the rest are faults. */
const EXPECTED: readonly PreviewCode[] = ["BT-PREVIEW-HOST", "BT-PREVIEW-MUTED", "BT-PREVIEW-ZERO"];

/** The host log line for a refused press, under the code the dialog shows (decision 0003). */
export const previewLog = (
  channel: Channel,
  code: PreviewCode,
): { level: "debug" | "error"; code: string; message: string } => ({
  level: EXPECTED.includes(code) ? "debug" : "error",
  code: code.toLowerCase(),
  message: previewRefused(channel, code).text,
});

const REASONS: Record<PreviewCode, string> = {
  "BT-PREVIEW-HOST":
    "Only the TV's Mac plays it. This browser has touch or no mouse; turn off device emulation.",
  "BT-PREVIEW-MUTED": "TV sound is muted. Turn Sound on, then press Test.",
  "BT-PREVIEW-ZERO": "This level is 0%. Raise it to hear the sample.",
  "BT-PREVIEW-NO-AUDIO": "This browser cannot play sound.",
  "BT-PREVIEW-BLOCKED": "The browser refused to start sound. Press Test again.",
  "BT-PREVIEW-LOAD": "The sample could not be loaded from the host.",
  "BT-PREVIEW-FAILED": "The sample could not be played.",
};

export interface PreviewStatus {
  readonly failed: boolean;
  readonly text: string;
}

export const previewPlaying = (channel: Channel, level: number): PreviewStatus => ({
  failed: false,
  text: `Playing the ${PREVIEW_NAMES[channel]} sample at ${Math.round(level * 100)}%.`,
});

export const previewRefused = (channel: Channel, code: PreviewCode): PreviewStatus => ({
  failed: true,
  text: `${PREVIEW_NAMES[channel]}: ${REASONS[code]} (${code})`,
});
