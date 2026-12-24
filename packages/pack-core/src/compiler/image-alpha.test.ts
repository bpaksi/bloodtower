import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { hasTransparency } from "./image-alpha.ts";
import { type PngOptions, pngOf } from "./png-fixture.ts";

const picture = (options: PngOptions) => hasTransparency(pngOf(options));

describe("hasTransparency on a PNG", () => {
  it("reads alpha at 8 and 16 bits, with and without colour", () => {
    for (const colour of [4, 6] as const) {
      for (const depth of [8, 16] as const) {
        const size = { width: 5, height: 4, colour, depth };
        expect(picture({ ...size, alpha: () => 255 })).toBe(false);
        expect(picture({ ...size, alpha: (x, y) => (x === 4 && y === 3 ? 254 : 255) })).toBe(true);
      }
    }
  });

  it.each([0, 1, 2, 3, 4])("undoes row filter %i", (filter) => {
    const size = { width: 7, height: 6, colour: 6, depth: 8, filter } as const;
    expect(picture({ ...size, alpha: () => 255 })).toBe(false);
    expect(picture({ ...size, alpha: (x, y) => (x === 3 && y === 5 ? 0 : 255) })).toBe(true);
  });

  it("has none when the colour type has no alpha and names no clear colour", () => {
    for (const colour of [0, 2, 3] as const) {
      expect(picture({ width: 3, height: 3, colour, depth: 8 })).toBe(false);
    }
  });

  it("reads a clear palette entry only when a pixel uses it, down to 1 bit", () => {
    for (const depth of [1, 2, 4, 8] as const) {
      const size = { width: 9, height: 2, colour: 3, depth } as const;
      const used = (x: number, y: number) => (x === 8 && y === 1 ? 1 : 0);
      expect(picture({ ...size, sample: used, clear: [255, 0] })).toBe(true);
      expect(picture({ ...size, sample: () => 0, clear: [255, 0] })).toBe(false);
    }
  });

  it("reads a clear grey or colour only when a pixel is exactly it", () => {
    const grey = { width: 4, height: 1, colour: 0, depth: 8, sample: () => 7 } as const;
    expect(picture({ ...grey, clear: [0, 7] })).toBe(true);
    expect(picture({ ...grey, clear: [0, 8] })).toBe(false);
    const colour = { ...grey, colour: 2 } as const;
    expect(picture({ ...colour, clear: [0, 7, 0, 7, 0, 7] })).toBe(true);
    expect(picture({ ...colour, clear: [0, 7, 0, 7, 0, 9] })).toBe(false);
  });

  it("goes by the declared alpha when the PNG is interlaced", () => {
    const size = { width: 4, height: 4, depth: 8, interlaced: true, alpha: () => 255 } as const;
    expect(picture({ ...size, colour: 6 })).toBe(true);
    expect(picture({ ...size, colour: 2 })).toBe(false);
  });

  it("throws on a file that is cut short, too small inside, or not a picture", () => {
    const whole = pngOf({ width: 8, height: 8, colour: 6, depth: 8 });
    expect(() => hasTransparency(whole.subarray(0, whole.length - 20))).toThrow("cut short");
    const thin = pngOf({ width: 8, height: 8, colour: 6, depth: 8, data: deflateSync("ab") });
    expect(() => hasTransparency(thin)).toThrow("cut short");
    expect(() => hasTransparency(Buffer.from("hello"))).toThrow("not a readable");
  });

  it("does not unpack more than the picture's size allows", () => {
    const bomb = pngOf({
      width: 2,
      height: 2,
      colour: 6,
      depth: 8,
      data: deflateSync(Buffer.alloc(5_000_000)),
    });
    expect(() => hasTransparency(bomb)).toThrow();
  });
});

describe("hasTransparency on JPEG and WebP", () => {
  const webp = (chunk: string, at: Record<number, number>) => {
    const bytes = Buffer.alloc(40);
    bytes.write("RIFF", 0, "latin1");
    bytes.write("WEBP", 8, "latin1");
    bytes.write(chunk, 12, "latin1");
    for (const [index, value] of Object.entries(at)) bytes[Number(index)] = value;
    return bytes;
  };

  it("goes by what a WebP declares", () => {
    expect(hasTransparency(webp("VP8 ", {}))).toBe(false);
    expect(hasTransparency(webp("VP8L", { 24: 0x10 }))).toBe(true);
    expect(hasTransparency(webp("VP8L", { 24: 0x0f }))).toBe(false);
    expect(hasTransparency(webp("VP8X", { 20: 0x10 }))).toBe(true);
    expect(hasTransparency(webp("VP8X", { 20: 0x0c }))).toBe(false);
  });

  it("counts a JPEG as solid", () => {
    const jpeg = Buffer.alloc(30);
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4]).copy(jpeg);
    expect(hasTransparency(jpeg)).toBe(false);
  });
});
