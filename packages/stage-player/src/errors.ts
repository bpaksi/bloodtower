// The problems a player reports, each with a stable code (decision 0003).

/** Error codes `onError` reports. */
export type StageErrorCode =
  /** An asset ref the plan could not play (missing, a cycle, wrong kind). */
  | "STAGE_ASSET"
  /** A speaker's character or presentation slot could not be resolved. */
  | "STAGE_CHARACTER"
  /** A timeline's picture, or an image of its stack, did not load. */
  | "STAGE_PICTURE"
  /** The graphics card cannot draw living pictures. The plain paintings show. */
  | "STAGE_GPU"
  /** Living pictures are drawn less sharp, or without effects, to keep up. A warning. */
  | "STAGE_SLOW"
  /** A voice step has no file, so it can never end. */
  | "STAGE_VOICE_NO_FILE"
  /** A voice line's lip-sync timing could not be loaded. The mouth runs the talking cycle. */
  | "STAGE_VOICE_TIMING"
  /** `play()` was rejected (for example a blocked autoplay). */
  | "STAGE_MEDIA_PLAY"
  | "STAGE_MEDIA_ABORTED"
  | "STAGE_MEDIA_NETWORK"
  | "STAGE_MEDIA_DECODE"
  | "STAGE_MEDIA_SRC"
  | "STAGE_MEDIA_UNKNOWN";

export const errorText = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** The rejection a `pause()`, a removal or a new load gives a `play()` still pending. */
export const isAbort = (err: unknown): boolean =>
  (err as { name?: unknown } | null)?.name === "AbortError";

/** The `MediaError.code` values, by name (1 aborted, 2 network, 3 decode, 4 source). */
const MEDIA_ERROR_CODES: Readonly<Record<number, StageErrorCode>> = {
  1: "STAGE_MEDIA_ABORTED",
  2: "STAGE_MEDIA_NETWORK",
  3: "STAGE_MEDIA_DECODE",
  4: "STAGE_MEDIA_SRC",
};

/** The code and message for a media element's `error` event. */
export function mediaErrorOf(
  channel: string,
  id: string,
  error: { readonly code: number; readonly message?: string } | null | undefined,
): { code: StageErrorCode; message: string } {
  const code = (error != null ? MEDIA_ERROR_CODES[error.code] : undefined) ?? "STAGE_MEDIA_UNKNOWN";
  const detail = error?.message ? `: ${error.message}` : "";
  return { code, message: `stage-player: ${channel} \`${id}\` failed (${code})${detail}` };
}
