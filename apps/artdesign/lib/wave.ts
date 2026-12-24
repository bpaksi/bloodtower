// A recording's peaks laid over the time its piece plays. Pure.

/** Bars from 0 to 1. The loudest moment is full height, so a quiet recording can still be read. */
export function waveOf(
  peaks: readonly number[],
  recordingMs: number,
  pieceMs: number,
  loops: boolean,
  bars = 120,
): number[] {
  if (peaks.length === 0 || recordingMs <= 0) return [];
  const loudest = Math.max(...peaks);
  return Array.from({ length: bars }, (_, i) => {
    const at = (i / bars) * pieceMs;
    if (at >= recordingMs && !loops) return 0;
    const peak = peaks[Math.floor(((at % recordingMs) / recordingMs) * peaks.length)] ?? 0;
    return loudest === 0 ? 0 : Math.max(0.04, peak / loudest);
  });
}
