import { inflateSync } from "node:zlib";
import { imageSize } from "./image-size.ts";

/** The most pixel data one PNG may unpack to: past an 8K picture at 16 bits a channel. */
const UNPACKED_MAX = 512 * 1024 * 1024;

const ascii = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/** Channels per pixel for each PNG colour type. */
const CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const paeth = (left: number, up: number, corner: number): number => {
  const guess = left + up - corner;
  const toLeft = Math.abs(guess - left);
  const toUp = Math.abs(guess - up);
  const toCorner = Math.abs(guess - corner);
  if (toLeft <= toUp && toLeft <= toCorner) return left;
  return toUp <= toCorner ? up : corner;
};

/** Undo one row's filter in place. `step` is the bytes per pixel, at least 1. */
function unfilter(kind: number, row: Uint8Array, above: Uint8Array, step: number): void {
  if (kind === 0) return;
  if (kind > 4) throw new Error(`the PNG uses an unknown filter ${kind}`);
  for (let i = 0; i < row.length; i++) {
    const left = i >= step ? (row[i - step] as number) : 0;
    const up = above[i] as number;
    const corner = i >= step ? (above[i - step] as number) : 0;
    const add =
      kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : paeth(left, up, corner);
    row[i] = (row[i] as number) + add;
  }
}

function pngTransparent(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const depth = bytes[24] as number;
  const colour = bytes[25] as number;
  const interlaced = bytes[28] !== 0;
  const channels = CHANNELS[colour];
  if (channels === undefined) throw new Error(`the PNG has an unknown colour type ${colour}`);
  let clear: Uint8Array | undefined;
  const data: Uint8Array[] = [];
  let ended = false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = view.getUint32(at);
    const kind = ascii(bytes, at + 4, 4);
    if (at + 12 + length > bytes.length) throw new Error("the PNG is cut short");
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (kind === "tRNS") clear = body;
    if (kind === "IDAT") data.push(body);
    if (kind === "IEND") {
      ended = true;
      break;
    }
    at += 12 + length;
  }
  if (!ended || data.length === 0) throw new Error("the PNG is cut short");

  const hasAlpha = colour === 4 || colour === 6;
  if (!hasAlpha && clear === undefined) return false;
  // Interlaced rows come in seven passes. No tool in use writes them, so trust what it declares.
  if (interlaced) return true;

  const bits = channels * depth;
  const stride = Math.ceil((width * bits) / 8);
  const expected = (stride + 1) * height;
  if (expected > UNPACKED_MAX) throw new Error("the PNG is too large to check");
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: expected });
  if (raw.length < expected) throw new Error("the PNG is cut short");

  const step = Math.max(1, bits >> 3);
  const sample = depth === 16 ? 2 : 1;
  let above: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const row = raw.subarray(start + 1, start + 1 + stride);
    unfilter(raw[start] as number, row, above, step);
    above = row;
    if (hasAlpha) {
      // Alpha is the last channel; a 16-bit sample is opaque only when both its bytes are 255.
      for (let at = step - sample; at < stride; at += step) {
        if (row[at] !== 255 || (sample === 2 && row[at + 1] !== 255)) return true;
      }
    } else if (clear !== undefined && rowHasClear(row, width, depth, channels, colour, clear)) {
      return true;
    }
  }
  return false;
}

/** Whether a row without an alpha channel uses a colour its `tRNS` chunk makes see-through. */
function rowHasClear(
  row: Uint8Array,
  width: number,
  depth: number,
  channels: number,
  colour: number,
  clear: Uint8Array,
): boolean {
  const mask = 2 ** depth - 1;
  const at = (x: number, channel: number): number => {
    const index = x * channels + channel;
    if (depth === 16) return ((row[index * 2] as number) << 8) | (row[index * 2 + 1] as number);
    if (depth === 8) return row[index] as number;
    const bit = index * depth;
    return ((row[bit >> 3] as number) >> (8 - depth - (bit & 7))) & mask;
  };
  for (let x = 0; x < width; x++) {
    if (colour === 3) {
      if ((clear[at(x, 0)] ?? 255) !== 255) return true;
      continue;
    }
    let same = true;
    for (let channel = 0; channel < channels && same; channel++) {
      const want = ((clear[channel * 2] ?? 0) << 8) | (clear[channel * 2 + 1] ?? 0);
      same = at(x, channel) === (want & mask);
    }
    if (same) return true;
  }
  return false;
}

function webpTransparent(bytes: Uint8Array): boolean {
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8L") return (((bytes[24] ?? 0) >> 4) & 1) === 1;
  // A plain `VP8 ` has no alpha. An extended file says so in its flags.
  return chunk === "VP8X" && ((bytes[20] ?? 0) & 0x10) !== 0;
}

/**
 * Whether any part of a picture is see-through. A PNG's pixels are read; a WebP goes by the alpha
 * it declares; a JPEG never is. Throws when the file is not a readable PNG, JPEG or WebP.
 */
export function hasTransparency(bytes: Uint8Array): boolean {
  if (imageSize(bytes) === undefined) throw new Error("it is not a readable PNG, JPEG or WebP");
  if (bytes[0] === 0x89) return pngTransparent(bytes);
  if (bytes[0] === 0xff) return false;
  return webpTransparent(bytes);
}
