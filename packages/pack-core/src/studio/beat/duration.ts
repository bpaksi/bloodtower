// How long a sound file plays, read from its own headers: no ffmpeg, no decoding.
const text = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function wavMs(bytes: Uint8Array): number | undefined {
  const view = viewOf(bytes);
  let rate = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true);
    const kind = text(bytes, at, 4);
    if (kind === "fmt " && at + 20 <= bytes.length) rate = view.getUint32(at + 16, true);
    if (kind === "data") {
      // A streamed file writes 0 or the largest number for its size.
      const length = Math.min(size === 0 ? Number.POSITIVE_INFINITY : size, bytes.length - at - 8);
      return rate > 0 ? (length / rate) * 1000 : undefined;
    }
    at += 8 + size + (size % 2);
  }
  return undefined;
}

/** The first box of a kind between two places, as the start and end of what it holds. */
function box(
  bytes: Uint8Array,
  kind: string,
  from: number,
  to: number,
): [start: number, end: number] | undefined {
  const view = viewOf(bytes);
  for (let at = from; at + 8 <= to; ) {
    let size = view.getUint32(at);
    let head = 8;
    if (size === 1 && at + 16 <= to) {
      size = Number(view.getBigUint64(at + 8));
      head = 16;
    }
    if (size === 0) size = to - at;
    if (size < head) return undefined;
    if (text(bytes, at + 4, 4) === kind) return [at + head, Math.min(to, at + size)];
    at += size;
  }
  return undefined;
}

function mp4Ms(bytes: Uint8Array): number | undefined {
  const moov = box(bytes, "moov", 0, bytes.length);
  const header = moov && box(bytes, "mvhd", ...moov);
  if (header === undefined) return undefined;
  const view = viewOf(bytes);
  const [at, end] = header;
  const long = bytes[at] === 1;
  if (end - at < (long ? 32 : 20)) return undefined;
  const scale = view.getUint32(at + (long ? 20 : 12));
  const length = long ? Number(view.getBigUint64(at + 24)) : view.getUint32(at + 16);
  return scale > 0 ? (length / scale) * 1000 : undefined;
}

function oggMs(bytes: Uint8Array): number | undefined {
  const view = viewOf(bytes);
  const first = 27 + (bytes[26] ?? 0);
  const opus = text(bytes, first, 8) === "OpusHead";
  if (!opus && text(bytes, first + 1, 6) !== "vorbis") return undefined;
  const rate = opus ? 48_000 : view.getUint32(first + 12, true);
  const skip = opus ? view.getUint16(first + 10, true) : 0;
  for (let at = bytes.length - 27; at >= 0; at--) {
    if (bytes[at] !== 0x4f || text(bytes, at, 4) !== "OggS") continue;
    const samples = view.getBigInt64(at + 6, true);
    // -1 is a page on which no packet ends.
    if (samples >= 0n) {
      return rate > 0 ? (Math.max(0, Number(samples) - skip) / rate) * 1000 : undefined;
    }
  }
  return undefined;
}

const MP3_KBPS = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
} as const;
const MP3_RATE = [44_100, 48_000, 32_000] as const;

/** One MPEG layer III frame header: its size in bytes, its samples and its rate. */
function mp3Frame(bytes: Uint8Array, at: number) {
  const [a = 0, b = 0, c = 0] = bytes.subarray(at, at + 3);
  const version = (b >> 3) & 3;
  if (a !== 0xff || (b & 0xe0) !== 0xe0 || version === 1 || ((b >> 1) & 3) !== 1) return undefined;
  const first = version === 3;
  const kbps = MP3_KBPS[first ? 1 : 2][c >> 4];
  const base = MP3_RATE[((c >> 2) & 3) as 0 | 1 | 2];
  if (!kbps || base === undefined) return undefined;
  const rate = base / (first ? 1 : version === 2 ? 2 : 4);
  const samples = first ? 1152 : 576;
  const size = Math.floor((samples / 8) * ((kbps * 1000) / rate)) + ((c >> 1) & 1);
  return { size, samples, rate };
}

function mp3Ms(bytes: Uint8Array): number | undefined {
  let at = 0;
  if (text(bytes, 0, 3) === "ID3") {
    const [a = 0, b = 0, c = 0, d = 0] = bytes.subarray(6, 10);
    at = 10 + ((a << 21) | (b << 14) | (c << 7) | d);
  }
  while (at < bytes.length && mp3Frame(bytes, at) === undefined) at++;
  const first = mp3Frame(bytes, at);
  if (first === undefined) return undefined;
  const head = text(bytes, at, Math.min(first.size, 64));
  const info = Math.max(head.indexOf("Xing"), head.indexOf("Info"));
  if (info !== -1 && ((bytes[at + info + 7] ?? 0) & 1) === 1) {
    const frames = viewOf(bytes).getUint32(at + info + 8);
    return ((frames * first.samples) / first.rate) * 1000;
  }
  let ms = 0;
  for (let frame = mp3Frame(bytes, at); frame !== undefined; frame = mp3Frame(bytes, at)) {
    ms += (frame.samples / frame.rate) * 1000;
    at += frame.size;
  }
  return ms;
}

/** The length of a WAV, MP3, M4A, Ogg Vorbis or Opus file, or `undefined` when it cannot be read. */
export function soundMs(bytes: Uint8Array): number | undefined {
  try {
    const ms =
      text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 4) === "WAVE"
        ? wavMs(bytes)
        : text(bytes, 0, 4) === "OggS"
          ? oggMs(bytes)
          : text(bytes, 4, 4) === "ftyp"
            ? mp4Ms(bytes)
            : mp3Ms(bytes);
    return ms !== undefined && Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined;
  } catch (error) {
    // A header that points past the end of the file: it is cut short, not a sound with a length.
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
