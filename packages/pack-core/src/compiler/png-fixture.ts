// A whole small PNG for tests: real chunks, filters and compressed rows.
import { crc32, deflateSync } from "node:zlib";

export interface PngOptions {
  width: number;
  height: number;
  /** 0 grey, 2 colour, 3 palette, 4 grey and alpha, 6 colour and alpha. */
  colour: 0 | 2 | 3 | 4 | 6;
  depth: 1 | 2 | 4 | 8 | 16;
  /** The colour value (or palette index) of a pixel. */
  sample?: (x: number, y: number) => number;
  /** The alpha of a pixel, 0 to 255. */
  alpha?: (x: number, y: number) => number;
  /** The row filter, 0 to 4. */
  filter?: number;
  /** The `tRNS` chunk. */
  clear?: number[];
  interlaced?: boolean;
  /** Compressed rows to use as they are. */
  data?: Buffer;
}

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as const;

function chunk(kind: string, body: Uint8Array): Buffer {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0);
  out.write(kind, 4, "latin1");
  out.set(body, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

function filtered(kind: number, row: Buffer, above: Buffer, step: number): Buffer {
  const out = Buffer.alloc(row.length + 1);
  out[0] = kind;
  for (let i = 0; i < row.length; i++) {
    const left = i >= step ? (row[i - step] ?? 0) : 0;
    const up = above[i] ?? 0;
    const corner = i >= step ? (above[i - step] ?? 0) : 0;
    const near = [left, up, corner];
    const guess = left + up - corner;
    near.sort((a, b) => Math.abs(guess - a) - Math.abs(guess - b));
    const paeth = near[0] ?? 0;
    const less = [0, left, up, (left + up) >> 1, paeth][kind] ?? 0;
    out[i + 1] = ((row[i] ?? 0) - less) & 255;
  }
  return out;
}

export function pngOf(options: PngOptions): Buffer {
  const { width, height, colour, depth, filter = 0 } = options;
  const channels = CHANNELS[colour];
  const alphaAt = colour === 4 || colour === 6 ? channels - 1 : -1;
  const stride = Math.ceil((width * channels * depth) / 8);
  const step = Math.max(1, (channels * depth) >> 3);
  const rows: Buffer[] = [];
  let above = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < width; x++) {
      for (let channel = 0; channel < channels; channel++) {
        const value =
          channel === alphaAt
            ? (options.alpha?.(x, y) ?? 255)
            : (options.sample?.(x, y) ?? (colour === 3 ? 0 : (x * 37 + y * 11) & 255));
        const index = x * channels + channel;
        if (depth === 16) row.writeUInt16BE(channel === alphaAt ? value * 257 : value, index * 2);
        else {
          const bit = index * depth;
          row[bit >> 3] = (row[bit >> 3] ?? 0) | (value << (8 - depth - (bit & 7)));
        }
      }
    }
    rows.push(filtered(filter, row, above, step));
    above = row;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, colour, 0, 0, options.interlaced ? 1 : 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    ...(colour === 3 ? [chunk("PLTE", Buffer.alloc(3 * 2 ** Math.min(depth, 8)))] : []),
    ...(options.clear === undefined ? [] : [chunk("tRNS", Buffer.from(options.clear))]),
    chunk("IDAT", options.data ?? deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
