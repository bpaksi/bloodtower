import { describe, expect, it } from "vitest";
import { imageSize } from "./image-size.ts";

const bytes = (...parts: Array<number[] | string>): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string" ? [...part].map((c) => c.charCodeAt(0)) : part,
    ),
  );

describe("imageSize", () => {
  it("reads a JPEG size from its start-of-frame, past other segments", () => {
    const jpeg = bytes(
      [0xff, 0xd8],
      [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], // APP0, 2 bytes of payload
      [0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80], // SOF0: 480 high, 640 wide
      new Array(12).fill(0),
    );
    expect(imageSize(jpeg)).toEqual({ width: 640, height: 480 });
  });

  it("reads lossy, lossless and extended WebP sizes", () => {
    const head = (chunk: string) => bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [0, 0, 0, 0]);
    const vp8 = bytes([...head("VP8 ")], [0, 0, 0, 0x9d, 0x01, 0x2a], [0x80, 0x02, 0xe0, 0x01]);
    expect(imageSize(vp8)).toEqual({ width: 640, height: 480 });

    // 640x480 lossless: width-1 = 639, height-1 = 479 packed in 14-bit fields.
    const w = 639;
    const h = 479;
    const vp8l = bytes(
      [...head("VP8L")],
      [
        0x2f,
        w & 0xff,
        ((w >> 8) & 0x3f) | ((h & 0x03) << 6),
        (h >> 2) & 0xff,
        (h >> 10) & 0x0f,
        0,
        0,
        0,
        0,
        0,
      ],
    );
    expect(imageSize(vp8l)).toEqual({ width: 640, height: 480 });

    const vp8x = bytes([...head("VP8X")], [0, 0, 0, 0], [0x7f, 0x02, 0x00], [0xdf, 0x01, 0x00]);
    expect(imageSize(vp8x)).toEqual({ width: 640, height: 480 });
  });

  it("returns undefined for anything else", () => {
    expect(imageSize(bytes("not an image at all, just text bytes"))).toBeUndefined();
    expect(imageSize(new Uint8Array())).toBeUndefined();
  });
});
