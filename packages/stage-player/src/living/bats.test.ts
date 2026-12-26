// @vitest-environment jsdom
// The shipped flight paths: what `bats.json` may hold, which paths a page has room for, and that a
// page that changes size never moves a bat to another path (#877, #1330).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BatPath,
  batAt,
  batFrame,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  flattenPath,
  GLIDE_FRAME,
  HERO_HEIGHT,
  HERO_WIDTH,
  interpolate,
  parseBatsConfig,
  pathFits,
  pointAt,
} from "./bats.ts";
import { fakeCard } from "./gl.fixture.ts";
import { LivePicture } from "./live.ts";

const BATS_DIR = resolve(import.meta.dirname, "../../../../packs/fixture/base/assets/bats");
const raw: unknown = JSON.parse(readFileSync(resolve(BATS_DIR, "bats.json"), "utf8"));
const config = parseBatsConfig(raw);
const { uiKeepOut } = raw as {
  uiKeepOut: { rectsHeroNormalized: Record<string, [number, number, number, number]> };
};
const path = (id: string): BatPath => {
  const found = config.paths.find((one) => one.id === id);
  if (!found) throw new Error(`no path ${id}`);
  return found;
};
/** "16:9 1920x1080" as a size. */
const sizeOf = (name: string) => {
  const [, width, height] = /(\d+)x(\d+)$/u.exec(name) ?? [];
  return { width: Number(width), height: Number(height) };
};
const flown = (page: { width: number; height: number }) =>
  config.paths.filter((one) => pathFits(config, one, page)).map((one) => one.id);

describe("bats.json", () => {
  it("names three paths whose sheets are in the base pack", () => {
    expect(config.paths.map((one) => one.id)).toEqual(["emerge", "return", "turn"]);
    for (const { sprite } of config.paths) {
      const sheet = config.sprites[sprite]?.webp ?? "";
      expect(readFileSync(resolve(BATS_DIR, sheet)).toString("latin1", 0, 4)).toBe("RIFF");
    }
  });

  it("is refused with a part missing or misshapen", () => {
    const edit = (change: (copy: { schedule: object; paths: object[] }) => void) => {
      const copy = structuredClone(raw) as { schedule: object; paths: object[] };
      change(copy);
      return () => parseBatsConfig(copy);
    };
    const first = (fields: object) =>
      edit((copy) => {
        copy.paths[0] = { ...copy.paths[0], ...fields };
      });
    expect(() => parseBatsConfig(null)).toThrow(/not an object/u);
    expect(edit((copy) => copy.paths.splice(0))).toThrow(/no paths/u);
    expect(edit((copy) => Object.assign(copy.schedule, { gapS: [120, 45] }))).toThrow(/gapS/u);
    expect(first({ bezierNormalized: [[1, 2, 3]] })).toThrow(/bezierNormalized/u);
    for (const spans of [[0.5], [[0.5]], [[0.1, "0.2"]]]) {
      expect(first({ behindTowerU: spans })).toThrow(/behindTowerU/u);
      expect(first({ flap: { startFrameOffset: 0, glideU: spans } })).toThrow(/flap\.glideU/u);
    }
  });
});

describe("a flight", () => {
  it("goes from the first point to the last at an even speed, in the right-hand sky", () => {
    for (const one of config.paths) {
      const flat = flattenPath(one);
      const [start, end] = [one.bezierNormalized[0], one.bezierNormalized.at(-1)];
      expect(pointAt(flat, 0).x).toBeCloseTo((start?.[0] ?? 0) * HERO_WIDTH, 3);
      expect(pointAt(flat, 1).x).toBeCloseTo((end?.[6] ?? 0) * HERO_WIDTH, 3);
      const total = flat.lengths.at(-1) ?? 0;
      let before = pointAt(flat, 0);
      for (let i = 1; i <= 20; i++) {
        const next = pointAt(flat, i / 20);
        expect(Math.hypot(next.x - before.x, next.y - before.y)).toBeCloseTo(total / 20, -1);
        expect(next.x / HERO_WIDTH).toBeGreaterThanOrEqual(0.7);
        expect(next.y / HERO_HEIGHT).toBeLessThan(0.45);
        before = next;
      }
    }
  });

  it("flaps six frames, and glides where the path says", () => {
    const one = path("emerge");
    expect([0, 5, 6].map((tick) => batFrame(one, tick))).toEqual([0, 5, 0]);
    expect(batFrame(one, Math.round(0.56 * one.durationS * 8))).toBe(GLIDE_FRAME);
    expect(batFrame(path("return"), 0)).toBe(2);
  });

  it("stays clear of the landing page's buttons on every page it fits", () => {
    let checked = 0;
    for (const [name, [x0, y0, x1, y1]] of Object.entries(uiKeepOut.rectsHeroNormalized)) {
      for (const one of config.paths) {
        if (!pathFits(config, one, sizeOf(name))) continue;
        const flat = flattenPath(one);
        for (let i = 0; i <= 100; i++) {
          const at = pointAt(flat, i / 100);
          const scale = (interpolate(one.scaleByU, i / 100) * 96) / FRAME_WIDTH / 2;
          const over =
            at.x + FRAME_WIDTH * scale > x0 * HERO_WIDTH &&
            at.x - FRAME_WIDTH * scale < x1 * HERO_WIDTH &&
            at.y + FRAME_HEIGHT * scale > y0 * HERO_HEIGHT &&
            at.y - FRAME_HEIGHT * scale < y1 * HERO_HEIGHT;
          expect(over, `${one.id} in ${name}`).toBe(false);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});

describe("the paths a page has room for", () => {
  it.each([
    ["a TV", 1920, 1080, ["emerge", "return", "turn"]],
    ["a wide window", 2560, 1080, ["emerge", "return", "turn"]],
    ["16:10", 1440, 900, ["emerge", "return"]],
    ["an iPad on its side", 1180, 820, ["emerge", "return"]],
    ["an iPad upright", 820, 1180, ["emerge", "return"]],
    ["4:3", 1024, 768, []],
    ["a phone", 390, 844, []],
    ["nothing", 0, 0, []],
  ])("are right for %s", (_, width, height, ids) => {
    expect(flown({ width, height })).toEqual(ids);
  });

  it("leave the sky empty on a page too small, and never change which bat it is", () => {
    const at = (ms: number, page?: { width: number; height: number }) =>
      batAt(config, ms, {
        everyMs: 30_000,
        behind: true,
        pick: (index) => (index % 3) / 3,
        page,
      });
    const tv = { width: 1920, height: 1080 };
    const pad = { width: 1180, height: 820 };
    let empty = 0;
    for (let ms = 0; ms < 300_000; ms += 500) {
      expect(at(ms, tv)).toEqual(at(ms));
      const small = at(ms, pad);
      if (small === undefined && at(ms) !== undefined) empty++;
      if (small !== undefined) expect(small).toEqual(at(ms));
      expect(at(ms, { width: 1024, height: 768 })).toBeUndefined();
    }
    expect(empty).toBeGreaterThan(0);
  });
});

describe("missing bats config or sprite sheet (#1364)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const clip = {
    id: "p",
    track: "picture" as const,
    ref: "painting.shell",
    startMs: 0,
    durationMs: 10_000,
  };
  const batsClip = {
    id: "bats",
    track: "visual" as const,
    kind: "bats" as const,
    picture: "p",
    strength: 1,
    speed: 1,
  };
  const batsInput = {
    timeline: { type: "timeline" as const, durationMs: 10_000, clips: [clip, batsClip] },
    clip,
    picture: {
      url: "http://host/packs/base/media/media/base/assets/painting.shell.webp",
      visuals: [{ clip: batsClip }],
    },
    ms: 1000,
    effectMs: 1000,
    page: { width: 1920, height: 1080 },
  };

  it("reports STAGE_PICTURE and continues when bats.json returns 404", async () => {
    fakeCard();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    const reports: Array<{ message: string; code: string }> = [];
    const live = new LivePicture({
      batsUrl: "http://host/packs/base/media/media/base/assets/bats/missing-bats.json",
      report: (message, code) => reports.push({ message, code }),
    });
    live.draw(batsInput, { measure: false });
    await new Promise((done) => setTimeout(done, 0));
    await new Promise((done) => setTimeout(done, 0));

    expect(reports).toContainEqual(
      expect.objectContaining({
        code: "STAGE_PICTURE",
        message: expect.stringContaining("missing-bats.json"),
      }),
    );
  });

  it("reports STAGE_PICTURE when a bat sprite sheet fails to load", async () => {
    fakeCard();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(raw)),
    );
    const failedUrls: string[] = [];
    class FailingImage {
      crossOrigin = "";
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        queueMicrotask(() => {
          if (value.includes("bat-")) {
            failedUrls.push(value);
            this.onerror?.();
          } else {
            this.naturalWidth = 1920;
            this.naturalHeight = 1080;
            this.onload?.();
          }
        });
      }
    }
    vi.stubGlobal("Image", FailingImage);

    const reports: Array<{ message: string; code: string; url?: string | undefined }> = [];
    const live = new LivePicture({
      batsUrl: "http://host/packs/base/media/media/base/assets/bats/bats.json",
      report: (message, code, url) => reports.push({ message, code, url }),
    });
    live.draw(batsInput, { measure: false });
    await new Promise((done) => setTimeout(done, 10));

    expect(failedUrls.some((url) => url.endsWith("/assets/bats/bat-a-sheet.webp"))).toBe(true);
    expect(reports).toContainEqual(
      expect.objectContaining({
        code: "STAGE_PICTURE",
        url: expect.stringContaining("bat-a-sheet.webp"),
      }),
    );
  });
});
