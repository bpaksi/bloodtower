// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  compositeShadow,
  MOODS,
  type Mood,
  movePoint,
  type Shadow,
  startShadow,
  VIEWS,
} from "../shadow.ts";
import { applyAuthoring, parseOp } from "./authoring.ts";
import {
  exportedImage,
  exportShadows,
  lastExport,
  paintingPixels,
  shadowMask,
} from "./shadow-export.ts";
import { openShadows } from "./shadows.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const ROW = "assets:hall-bg";
const W = 320;
const H = 180;
const CAMERA = {
  durationMs: 4000,
  keyframes: [
    { at: 0, zoom: 1, x: 0.5, y: 0.5 },
    { at: 1, zoom: 1.2, x: 0.5, y: 0.5 },
  ],
};

/** Every pixel unlike its neighbours, so a crop, a shift or a resize would show. */
async function painting(width = W, height = H, shift = 0): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  for (let at = 0; at < width * height; at += 1) {
    pixels.set([(at + shift) % 251, (at >> 3) % 241, (at * 7) % 239], at * 3);
  }
  return getSharp(undefined, undefined)(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

let packs: TestPacks;
let root: string;
beforeEach(async () => {
  packs = makeTestPacks();
  root = join(packs.root, "work");
  const file = join(packs.baseDir, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  pack.assets["hall-bg"] = {
    type: "atomic",
    kind: "image",
    file: "img/hall.png",
    status: "draft",
    camera: CAMERA,
  };
  packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(pack));
  packs.write("src/bloodtower-pack-base/img/hall.png", await painting());
});
afterEach(() => packs.cleanup());

const read = (name: string) => readFileSync(join(packs.baseDir, name));
const revisionNow = async () => (await openShadows(packs.config, "base", ROW)).painting;
const save = (mood: Mood, shadow: Shadow, opened: Shadow | null = null) =>
  applyAuthoring(
    packs.config,
    "base",
    parseOp({ op: "shadow", row: ROW, mood, painting: shadow.painting, shadow }),
    { opened },
  );
/** Both shapes away from the right of the frame, hard enough that most of it is untouched. */
async function saveBoth() {
  const base = await revisionNow();
  for (const mood of MOODS) await save(mood, startShadow(mood, base));
}
const run = () => exportShadows(root, packs.config, "base", ROW);
const image = (view: (typeof VIEWS)[number]) => exportedImage(root, "base", ROW, view);

describe("compositing a shadow", () => {
  it("leaves every pixel outside the mask, and alpha, as they were", async () => {
    const { pixels, width, height } = await paintingPixels(await painting());
    const before = Buffer.from(pixels);
    for (const mood of MOODS) {
      const shadow = startShadow(mood, "0".repeat(64));
      const mask = await shadowMask(shadow, width, height);
      const out = compositeShadow(pixels, mask, shadow.opacity);
      let outside = 0;
      let darkened = 0;
      for (let at = 0; at < mask.length; at += 1) {
        expect(out[at * 4 + 3]).toBe(pixels[at * 4 + 3]);
        const same = [0, 1, 2].every((c) => out[at * 4 + c] === pixels[at * 4 + c]);
        if (mask[at] === 0) {
          outside += 1;
          expect(same).toBe(true);
        } else if (!same) darkened += 1;
      }
      expect(outside).toBeGreaterThan(mask.length / 5);
      expect(darkened).toBeGreaterThan(mask.length / 10);
    }
    expect(pixels).toEqual(before);
  });

  // Review A on #1138: the renderer clipped the outline to the frame before it blurred it.
  it("keeps a soft shadow solid where it runs off the frame", async () => {
    for (const softness of [0.25, 1]) {
      const shadow = { ...startShadow("hungry", "0".repeat(64)), softness };
      const mask = await shadowMask(shadow, 960, 540);
      const cover = (x: number, y: number) => mask[y * 960 + x];
      // The left edge, the bottom edge and the corner between them.
      for (const [x, y] of [
        [0, 400],
        [60, 539],
        [0, 539],
      ] as const) {
        expect(cover(x, y)).toBeGreaterThan(250);
      }
    }
  });

  it("draws a hard edge when the softness is nothing", async () => {
    const shadow = { ...startShadow("hungry", "0".repeat(64)), softness: 0 };
    const mask = await shadowMask(shadow, W, H);
    expect(mask[(H - 2) * W + 2]).toBe(255);
    expect(mask[2 * W + W - 2]).toBe(0);
  });
});

describe("exporting the three backdrops", () => {
  it("frames all three alike, with Watching pixel for pixel the painting", async () => {
    await saveBoth();
    const set = await run();
    const source = await paintingPixels(read("img/hall.png"));
    for (const view of VIEWS) {
      expect(set.views[view]).toMatchObject({ width: W, height: H, camera: CAMERA });
      const meta = await getSharp(undefined, undefined)(await image(view)).metadata();
      expect([meta.width, meta.height, meta.orientation]).toEqual([W, H, undefined]);
    }
    expect((await paintingPixels(await image("watching"))).pixels).toEqual(source.pixels);
    for (const mood of MOODS) {
      const mask = await shadowMask(set.shadows[mood], W, H);
      const out = (await paintingPixels(await image(mood))).pixels;
      expect(Buffer.from(out)).toEqual(
        Buffer.from(compositeShadow(source.pixels, mask, set.shadows[mood].opacity)),
      );
    }
  });

  it("repeats without building up, and writes nothing to the pack", async () => {
    await saveBoth();
    const files = ["pack.json", "img/hall.png", "gamefoundry.json"];
    const before = files.map(read);
    await run();
    const first = await Promise.all(VIEWS.map(image));
    await run();
    await run();
    expect(await Promise.all(VIEWS.map(image))).toEqual(first);
    expect(files.map(read)).toEqual(before);
    expect(existsSync(join(packs.baseDir, "media"))).toBe(false);
  });

  it("says when the last export no longer shows what is saved", async () => {
    expect(await lastExport(root, packs.config, "base", ROW)).toBeNull();
    await saveBoth();
    await run();
    expect((await lastExport(root, packs.config, "base", ROW))?.current).toBe(true);
    const old = startShadow("hungry", await revisionNow());
    await save("hungry", movePoint(old, 0, { x: 0.2, y: 0.2 }), old);
    expect((await lastExport(root, packs.config, "base", ROW))?.current).toBe(false);
    await run();
    packs.write("src/bloodtower-pack-base/img/hall.png", await painting(W, H, 9));
    expect((await lastExport(root, packs.config, "base", ROW))?.current).toBe(false);
  });

  it("refuses a missing or stale shadow, and keeps the last export", async () => {
    await expect(run()).rejects.toThrow("Save the Hungry shadow first.");
    await save("hungry", startShadow("hungry", await revisionNow()));
    await expect(run()).rejects.toThrow("Save the Furious shadow first.");
    await save("furious", startShadow("furious", await revisionNow()));
    await run();
    const kept = await image("furious");
    packs.write("src/bloodtower-pack-base/img/hall.png", await painting(W, H, 9));
    await expect(run()).rejects.toMatchObject({ code: "GF_SHADOW_STALE" });
    expect(await image("furious")).toEqual(kept);
  });

  it("does not hand over a newer export for the one that was shown", async () => {
    await saveBoth();
    const first = (await run()).views.hungry.sha256;
    const old = startShadow("hungry", await revisionNow());
    await save("hungry", { ...old, opacity: 0.2 }, old);
    await run();
    await expect(exportedImage(root, "base", ROW, "hungry", first)).rejects.toMatchObject({
      code: "GF_MEDIA_READ",
    });
  });

  it("refuses a painting that is not 16:9 rather than crop it", async () => {
    packs.write("src/bloodtower-pack-base/img/hall.png", await painting(200, 200));
    await saveBoth();
    await expect(run()).rejects.toThrow("200 × 200");
    await expect(image("watching")).rejects.toMatchObject({ code: "GF_MEDIA_MISSING" });
  });
});
