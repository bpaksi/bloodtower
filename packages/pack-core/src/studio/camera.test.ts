// A Painting's camera move: pan/zoom keyframes on an `image` asset (#1029). It is pack data, so it
// survives a studio save and is carried into the compiled runtime pack.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sourceAssetSchema } from "../assets.ts";
import { compilePack } from "../compiler/index.ts";
import { makePacks, png } from "./fixtures.ts";

let packs: ReturnType<typeof makePacks>;
beforeEach(() => {
  packs = makePacks();
});
afterEach(() => {
  rmSync(packs.root, { recursive: true, force: true });
});

const move = {
  durationMs: 12000,
  keyframes: [
    { at: 0, x: 0.5, y: 0.5, zoom: 1 },
    { at: 1, x: 0.3, y: 0.4, zoom: 1.4 },
  ],
};

const painting = { type: "atomic", kind: "image", file: "img/hall.png", camera: move };

describe("camera move", () => {
  it("is accepted on a picture, and only on a picture", () => {
    expect(sourceAssetSchema.safeParse(painting).success).toBe(true);
    const voice = { type: "atomic", kind: "voice", file: "vo/a.wav", camera: move };
    expect(sourceAssetSchema.safeParse(voice).success).toBe(false);
  });

  it("needs two or more keyframes, in time order, inside the picture and never zoomed out", () => {
    const first = move.keyframes[0];
    const last = move.keyframes[1];
    for (const keyframes of [
      [first],
      [last, first],
      [first, { ...last, x: 1.2 }],
      [first, { ...last, zoom: 0.5 }],
    ]) {
      const bad = { ...painting, camera: { ...move, keyframes } };
      expect(sourceAssetSchema.safeParse(bad).success, JSON.stringify(keyframes)).toBe(false);
    }
  });

  it("is carried into the compiled runtime pack", async () => {
    const dir = join(packs.root, "mini");
    mkdirSync(join(dir, "img"), { recursive: true });
    const pack = {
      format: "pack-v3",
      kind: "base",
      id: "base",
      version: "1.0.0",
      name: "Mini",
      assets: { hall: painting },
    };
    writeFileSync(join(dir, "pack.json"), JSON.stringify(pack));
    writeFileSync(join(dir, "img/hall.png"), png(64, 64));
    const out = join(packs.root, "out");
    const result = await compilePack({ sourceDir: dir, outDir: out });
    expect(result.errors).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(out, "base/manifest.json"), "utf8"));
    expect(manifest.assets.hall.camera).toEqual(move);
  });
});
