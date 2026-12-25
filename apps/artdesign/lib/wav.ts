// WAV recordings (#1303): read, measured and laid end to end. The voice skill makes 16-bit WAV, so the
// parts of a line can be joined without a decoder. Pure.
import { GfError } from "./errors.ts";

export type Wav = {
  rate: number;
  channels: number;
  bits: number;
  /** The samples. */
  data: Uint8Array;
  ms: number;
};

const refuse = (why: string): never => {
  throw new GfError("GF_PASTE", why);
};
const PCM = 1;
const EXTENSIBLE = 0xfffe;
/** What a program writes for a length it does not know yet. */
const UNKNOWN = 0xffffffff;

export function readWav(bytes: Uint8Array, name: string): Wav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE")
    return refuse(`${name} is not a WAV recording.`);
  let format: { code: number; channels: number; rate: number; bits: number } | undefined;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === "fmt " && body + 16 <= bytes.length) {
      const code = view.getUint16(body, true);
      format = {
        code:
          code === EXTENSIBLE && size >= 26 && body + 26 <= bytes.length
            ? view.getUint16(body + 24, true)
            : code,
        channels: view.getUint16(body + 2, true),
        rate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (tag(at) === "data") {
      if (!format || format.channels === 0 || format.rate === 0 || format.bits < 8)
        return refuse(`${name} does not say how it was recorded.`);
      const left = bytes.length - body;
      if (size !== UNKNOWN && size > left)
        return refuse(
          `${name} is cut off: ${Math.round((left / size) * 100)}% of the recording is there.`,
        );
      const { code, channels, rate, bits } = format;
      const frame = (channels * bits) / 8;
      const length = Math.floor(Math.min(size, left) / frame) * frame;
      if (length === 0) return refuse(`${name} has no sound in it.`);
      return {
        rate,
        channels,
        // Only plain samples can be read here. Any other kind has no usable bit count.
        bits: code === PCM ? bits : 0,
        data: bytes.subarray(body, body + length),
        ms: (length / frame / rate) * 1000,
      };
    }
    at = body + size + (size % 2);
  }
  return refuse(`${name} has no sound in it.`);
}

/** The samples of a 16-bit recording, or undefined for any other kind. */
const samplesOf = ({ data, bits }: Wav): ((at: number) => number) | undefined => {
  if (bits !== 16) return undefined;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return (at) => view.getInt16(at * 2, true) / 32768;
};
/** Quieter than this and nobody hears it: about -54 dB. */
const QUIET = 0.002;
const TAIL_MS = 40;
/** The loudness at the end, next to the whole, at which speech was still going on. */
const STILL_SPEAKING = 0.7;

/** What can be heard in a recording. Undefined when its kind cannot be read here. */
export function heardIn(wav: Wav): { silent: boolean; stops: boolean } | undefined {
  const sample = samplesOf(wav);
  if (!sample) return undefined;
  const count = wav.data.length / 2;
  const tail = Math.min(count, Math.round((wav.rate * wav.channels * TAIL_MS) / 1000));
  let peak = 0;
  let loud = 0;
  let loudCount = 0;
  let end = 0;
  for (let at = 0; at < count; at++) {
    const value = Math.abs(sample(at));
    peak = Math.max(peak, value);
    if (value > QUIET) {
      loud += value * value;
      loudCount++;
    }
    if (at >= count - tail) end += value * value;
  }
  const whole = loudCount === 0 ? 0 : Math.sqrt(loud / loudCount);
  return {
    silent: peak < QUIET,
    stops: whole > 0 && Math.sqrt(end / tail) > whole * STILL_SPEAKING,
  };
}

/** Faster than anybody reads aloud, in letters a second. */
const FASTEST = 30;
/** Why a recording may not be whole. It cannot be known, so it is asked and never refused. */
export function doubtOf(ms: number, words: string, stops: boolean): string | undefined {
  if (stops) return "It stops while the voice is still speaking, so it may be cut off.";
  if (([...words].length / ms) * 1000 > FASTEST)
    return `It is ${(ms / 1000).toFixed(1)} seconds, very short for these words, so it may be cut off.`;
  return undefined;
}

/** Recordings one after another as one, and when each begins and ends in it. */
export function joinWavs(parts: readonly { name: string; wav: Wav }[]): {
  bytes: Uint8Array;
  times: { startMs: number; endMs: number }[];
} {
  const first = parts[0]?.wav ?? refuse("There is no recording to join.");
  for (const { name, wav } of parts) {
    if (wav.bits !== 16)
      refuse(`${name} is not a 16-bit WAV, so it cannot be joined. Save it as 16-bit WAV.`);
    if (wav.rate !== first.rate || wav.channels !== first.channels)
      refuse(
        `${name} is ${wav.rate} Hz with ${wav.channels} channel(s), and the first part is ${first.rate} Hz with ${first.channels}. Save every part the same way.`,
      );
  }
  const length = parts.reduce((sum, { wav }) => sum + wav.data.length, 0);
  const bytes = new Uint8Array(44 + length);
  const view = new DataView(bytes.buffer);
  const write = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
  };
  const frame = first.channels * 2;
  write(0, "RIFF");
  view.setUint32(4, 36 + length, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, PCM, true);
  view.setUint16(22, first.channels, true);
  view.setUint32(24, first.rate, true);
  view.setUint32(28, first.rate * frame, true);
  view.setUint16(32, frame, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, length, true);
  const msAt = (offset: number) => Math.round((offset / frame / first.rate) * 1000);
  const times: { startMs: number; endMs: number }[] = [];
  let at = 0;
  for (const { wav } of parts) {
    bytes.set(wav.data, 44 + at);
    times.push({ startMs: msAt(at), endMs: msAt(at + wav.data.length) });
    at += wav.data.length;
  }
  return { bytes, times };
}
