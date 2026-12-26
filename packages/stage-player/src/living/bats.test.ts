// The shipped flight paths: what `bats.json` may hold, which paths a page has room for, and that a
// page that changes size never moves a bat to another path (#877, #1330).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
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

const PUBLIC = resolve(import.meta.dirname, "../../../../apps/bloodtower/public");
const raw: unknown = JSON.parse(readFileSync(resolve(PUBLIC, "landing/bats.json"), "utf8"));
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
  it("names three paths whose sheets are in the web build", () => {
    expect(config.paths.map((one) => one.id)).toEqual(["emerge", "return", "turn"]);
    for (const { sprite } of config.paths) {
      const sheet = config.sprites[sprite]?.webp ?? "";
      expect(readFileSync(resolve(PUBLIC, sheet.slice(1))).toString("latin1", 0, 4)).toBe("RIFF");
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
