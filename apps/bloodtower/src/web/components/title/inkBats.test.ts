import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type BatPath,
  type BatsConfig,
  buildPathCss,
  createBatScheduler,
  type Flight,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  firstDelayMs,
  flattenPath,
  frameAt,
  GLIDE_FRAME,
  gapMs,
  HERO_HEIGHT,
  HERO_WIDTH,
  heroToViewport,
  interpolate,
  isEligible,
  PORTRAIT_MAX_ASPECT,
  PORTRAIT_POSITION_X,
  PORTRAIT_POSITION_Y,
  parseBatsConfig,
  passesBehindTower,
  pickPath,
  pointAt,
  type Timers,
  visibleFraction,
} from "./inkBats.ts";

const WEB_ROOT = resolve(import.meta.dirname, "../..");
const PUBLIC_ROOT = resolve(WEB_ROOT, "../../public");
const raw: unknown = JSON.parse(readFileSync(resolve(PUBLIC_ROOT, "landing/bats.json"), "utf8"));
const config = parseBatsConfig(raw);
const data = raw as {
  coordinates: { visibleHeroByViewport: Record<string, [number, number, number, number]> };
  uiKeepOut: { rectsHeroNormalized: Record<string, [number, number, number, number]> };
};

const path = (id: string): BatPath => {
  const found = config.paths.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no path ${id}`);
  return found;
};

/** "16:9 1920x1080" -> { width: 1920, height: 1080 } */
const viewportOf = (name: string) => {
  const match = /(\d+)x(\d+)$/u.exec(name);
  if (!match) throw new Error(`no size in ${name}`);
  return { width: Number(match[1]), height: Number(match[2]) };
};

const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

describe("bats.json (#877)", () => {
  it("parses and names three paths with sprite sheets in public/landing/bats", () => {
    expect(config.paths.map((p) => p.id)).toEqual(["emerge", "return", "turn"]);
    for (const p of config.paths) {
      const sheet = config.sprites[p.sprite]?.webp ?? "";
      const file = readFileSync(resolve(PUBLIC_ROOT, sheet.slice(1)));
      expect(file.subarray(0, 4).toString("ascii"), sheet).toBe("RIFF");
    }
    expect(readFileSync(resolve(PUBLIC_ROOT, "landing/bats/tower-mask.png")).readUInt32BE(16)).toBe(
      HERO_WIDTH,
    );
  });

  it("rejects a glide or behind-tower span that is not a pair of numbers", () => {
    for (const bad of [[0.5], [[0.5]], [[0.1, "0.2"]]]) {
      const glide = structuredClone(raw) as { paths: { flap: { glideU: unknown } }[] };
      const behind = structuredClone(raw) as { paths: { behindTowerU: unknown }[] };
      (glide.paths[0] as { flap: { glideU: unknown } }).flap.glideU = bad;
      (behind.paths[0] as { behindTowerU: unknown }).behindTowerU = bad;
      expect(() => parseBatsConfig(glide)).toThrow(/flap\.glideU/u);
      expect(() => parseBatsConfig(behind)).toThrow(/behindTowerU/u);
    }
  });

  it("rejects a file with a missing part", () => {
    expect(() => parseBatsConfig(null)).toThrow(/not an object/u);
    expect(() => parseBatsConfig({ ...(raw as object), paths: [] })).toThrow(/no paths/u);
    const bad = structuredClone(raw) as { schedule: { gapS: number[] } };
    bad.schedule.gapS = [120, 45];
    expect(() => parseBatsConfig(bad)).toThrow(/gapS/u);
    const noBezier = structuredClone(raw) as { paths: { bezierNormalized: unknown }[] };
    const first = noBezier.paths[0];
    if (first) first.bezierNormalized = [[1, 2, 3]];
    expect(() => parseBatsConfig(noBezier)).toThrow(/bezierNormalized/u);
  });

  it("holds the schedule of the issue: one bat, first after 25 s, then 45-120 s apart", () => {
    expect(config.schedule.maxConcurrent).toBe(1);
    expect(firstDelayMs(config)).toBe(25_000);
    expect(gapMs(config, () => 0)).toBe(45_000);
    expect(gapMs(config, () => 1)).toBe(120_000);
  });
});

describe("hero crop (cover, left top; 72% center at 3 / 4 or narrower)", () => {
  it("is the identity at 1920x1080 and a plain scale at other 16:9 sizes", () => {
    expect(heroToViewport(1385, 345, { width: 1920, height: 1080 })).toEqual({ x: 1385, y: 345 });
    const small = heroToViewport(1920, 1080, { width: 1280, height: 720 });
    expect(small.x).toBeCloseTo(1280, 6);
    expect(small.y).toBeCloseTo(720, 6);
  });

  it("anchors left top on a wide window and crops the right on a tall one", () => {
    // 1440x900: scale 900 / 1080, so the viewport shows hero x 0 to 1728 only.
    expect(heroToViewport(0, 0, { width: 1440, height: 900 })).toEqual({ x: 0, y: 0 });
    expect(heroToViewport(1728, 1080, { width: 1440, height: 900 }).x).toBeCloseTo(1440, 6);
    // 820x1180 (portrait): scale 1180 / 1080, shifted by 72% of the overflow.
    const scale = 1180 / HERO_HEIGHT;
    const shift = (820 - HERO_WIDTH * scale) * PORTRAIT_POSITION_X;
    const at = heroToViewport(1500, 540, { width: 820, height: 1180 });
    expect(at.x).toBeCloseTo(1500 * scale + shift, 6);
    expect(at.y).toBeCloseTo(540 * scale, 6);
  });

  it("agrees with the visible window bats.json lists for each viewport", () => {
    for (const [name, [x0, y0, x1, y1]] of Object.entries(data.coordinates.visibleHeroByViewport)) {
      const viewport = viewportOf(name);
      // Invert the crop: the hero fractions under the viewport corners.
      const topLeft = heroToViewport(0, 0, viewport);
      const bottomRight = heroToViewport(HERO_WIDTH, HERO_HEIGHT, viewport);
      const spanX = bottomRight.x - topLeft.x;
      const spanY = bottomRight.y - topLeft.y;
      expect(Math.max(0, -topLeft.x / spanX), name).toBeCloseTo(x0, 2);
      expect(Math.max(0, -topLeft.y / spanY), name).toBeCloseTo(y0, 2);
      expect(Math.min(1, (viewport.width - topLeft.x) / spanX), name).toBeCloseTo(x1, 2);
      expect(Math.min(1, (viewport.height - topLeft.y) / spanY), name).toBeCloseTo(y1, 2);
    }
  });

  it("uses the same numbers as title-screen.css for the backdrop and the bat stage", () => {
    const css = readFileSync(resolve(WEB_ROOT, "styles/title-screen.css"), "utf8");
    expect(css).toContain(`@media (max-aspect-ratio: 3 / 4)`);
    expect(PORTRAIT_MAX_ASPECT).toBe(3 / 4);
    expect(css).toContain(`background-position: ${PORTRAIT_POSITION_X * 100}% center;`);
    const stage = /\.bt-title-bats-stage\s*\{\s*left:([^;]+);\s*top:([^;]+);/u.exec(
      css.slice(css.indexOf("@media (max-aspect-ratio")),
    );
    expect(stage, "portrait override of .bt-title-bats-stage").not.toBeNull();
    expect(stage?.[1]).toContain(`* ${PORTRAIT_POSITION_X})`);
    expect(stage?.[2]).toContain(`* ${PORTRAIT_POSITION_Y})`);
    const base = /\.bt-title-bats-stage\s*\{([^}]+)\}/u.exec(css)?.[1] ?? "";
    expect(base).toContain("width: max(100cqw, calc(100cqh * 16 / 9))");
    expect(base).toContain("height: max(100cqh, calc(100cqw * 9 / 16))");
    // The tower layer crops like the backdrop.
    const tower = /\.bt-title-bats-tower\s*\{([^}]+)\}/u.exec(css)?.[1] ?? "";
    expect(tower).toContain("background-size: auto, cover");
    expect(tower).toContain("mask-size: cover");
    expect(tower).toContain("mask-position: left top");
  });
});

describe("flight path", () => {
  it("runs from the first to the last point at a constant speed", () => {
    for (const p of config.paths) {
      const flat = flattenPath(p);
      const first = p.bezierNormalized[0];
      const last = p.bezierNormalized[p.bezierNormalized.length - 1];
      expect(first && last).toBeTruthy();
      if (!first || !last) continue;
      const start = pointAt(flat, 0);
      const end = pointAt(flat, 1);
      expect(start.x).toBeCloseTo(first[0] * HERO_WIDTH, 3);
      expect(start.y).toBeCloseTo(first[1] * HERO_HEIGHT, 3);
      expect(end.x).toBeCloseTo(last[6] * HERO_WIDTH, 3);
      expect(end.y).toBeCloseTo(last[7] * HERO_HEIGHT, 3);
      // Equal steps in u cover equal distances.
      const total = flat.lengths[flat.lengths.length - 1] ?? 0;
      let previous = start;
      for (let i = 1; i <= 20; i++) {
        const next = pointAt(flat, i / 20);
        expect(Math.hypot(next.x - previous.x, next.y - previous.y)).toBeCloseTo(total / 20, -1);
        previous = next;
      }
      // About 80 hero px per second, as the art notes say.
      expect(total / p.durationS).toBeGreaterThan(70);
      expect(total / p.durationS).toBeLessThan(95);
    }
  });

  it("interpolates keyframes and clamps outside the range", () => {
    const keys = [
      [0, 10],
      [0.5, 20],
      [1, 0],
    ] as const;
    expect(interpolate(keys, -1)).toBe(10);
    expect(interpolate(keys, 0.25)).toBe(15);
    expect(interpolate(keys, 0.75)).toBe(10);
    expect(interpolate(keys, 2)).toBe(0);
  });

  it("stays right of every upper-left control box, with the whole sprite frame counted", () => {
    let checked = 0;
    for (const [name, [x0, y0, x1, y1]] of Object.entries(data.uiKeepOut.rectsHeroNormalized)) {
      const viewport = viewportOf(name);
      for (const p of config.paths) {
        if (
          !isEligible(p, viewport) ||
          viewport.width < config.schedule.disableBelowViewportWidthPx
        ) {
          continue;
        }
        const flat = flattenPath(p);
        for (let i = 0; i <= 200; i++) {
          const u = i / 200;
          const at = pointAt(flat, u);
          const scale = (interpolate(p.scaleByU, u) * 96) / FRAME_WIDTH;
          const halfW = (FRAME_WIDTH * scale) / 2 + p.yJitterHeroPx * 0;
          const halfH = (FRAME_HEIGHT * scale) / 2 + p.yJitterHeroPx;
          const overlaps =
            at.x + halfW > x0 * HERO_WIDTH &&
            at.x - halfW < x1 * HERO_WIDTH &&
            at.y + halfH > y0 * HERO_HEIGHT &&
            at.y - halfH < y1 * HERO_HEIGHT;
          expect(overlaps, `${p.id} at u=${u} in ${name}`).toBe(false);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("keeps every path in the right-hand sky", () => {
    for (const p of config.paths) {
      const flat = flattenPath(p);
      for (const point of flat.points) {
        expect(point.x / HERO_WIDTH).toBeGreaterThanOrEqual(0.7);
        expect(point.y / HERO_HEIGHT).toBeGreaterThan(0.05);
        expect(point.y / HERO_HEIGHT).toBeLessThan(0.45);
      }
    }
  });
});

describe("which paths a viewport gets", () => {
  const sizes = {
    desktop: { width: 1920, height: 1080 },
    wide: { width: 2560, height: 1080 },
    tenEighty: { width: 1440, height: 900 },
    ipadLandscape: { width: 1180, height: 820 },
    ipadPortrait: { width: 820, height: 1180 },
    fourThree: { width: 1024, height: 768 },
    phone: { width: 390, height: 844 },
  };
  const ids = (viewport: { width: number; height: number }) =>
    config.paths.filter((p) => isEligible(p, viewport)).map((p) => p.id);

  it("flies all three on a 16:9 or wider screen", () => {
    expect(ids(sizes.desktop)).toEqual(["emerge", "return", "turn"]);
    expect(ids(sizes.wide)).toEqual(["emerge", "return", "turn"]);
  });

  it("drops the far bat where its sky is cropped away", () => {
    expect(ids(sizes.tenEighty)).toEqual(["emerge", "return"]);
    expect(ids(sizes.ipadLandscape)).toEqual(["emerge", "return"]);
    expect(ids(sizes.ipadPortrait)).toEqual(["emerge", "return"]);
  });

  it("flies nothing where almost none of the sky shows", () => {
    expect(ids(sizes.fourThree)).toEqual([]);
    expect(visibleFraction(path("emerge"), sizes.fourThree)).toBeLessThan(0.2);
    expect(visibleFraction(path("emerge"), sizes.desktop)).toBeGreaterThan(0.8);
  });

  it("picks nothing under 700 px wide, whatever the paths say", () => {
    expect(pickPath(config, null, sizes.phone, () => 0)).toBeNull();
    expect(pickPath(config, null, sizes.desktop, () => 0)?.id).toBe("emerge");
  });

  it("never picks the path it just flew while another fits", () => {
    for (const last of ["emerge", "return", "turn"]) {
      for (let r = 0; r < 1; r += 0.1) {
        expect(pickPath(config, last, sizes.desktop, () => r)?.id).not.toBe(last);
      }
    }
    // One fitting path only: a repeat beats no bat.
    const only: BatsConfig = { ...config, paths: [path("emerge")] };
    expect(pickPath(only, "emerge", sizes.desktop, () => 0)?.id).toBe("emerge");
  });
});

describe("flight keyframes", () => {
  it("writes a move, a fade and a flap animation per path, starting at the path start", () => {
    for (const p of config.paths) {
      const css = buildPathCss(p);
      for (const part of ["move", "fade", "flap"]) {
        expect(css).toContain(`@keyframes bt-bat-${p.id}-${part}{`);
      }
      expect(css).not.toMatch(/NaN|undefined/u);
      const first = p.bezierNormalized[0];
      if (!first) continue;
      expect(css).toContain(
        `0%{transform:translate(${(first[0] * HERO_WIDTH).toFixed(2).replace(/\.?0+$/u, "")}px`,
      );
      expect(css.match(/\d+(\.\d+)?%\{transform:translate\(/gu)?.length).toBe(81);
    }
  });

  it("moves with transform and opacity only", () => {
    const css = config.paths.map(buildPathCss).join("\n");
    const properties = new Set([...css.matchAll(/\{([a-z-]+):/gu)].map((m) => m[1]));
    expect([...properties].sort()).toEqual(["opacity", "transform"]);
  });

  it("flaps six frames at 8 fps and glides on frame 6 inside glideU", () => {
    const p = path("emerge");
    expect(frameAt(p, 0)).toBe(0);
    expect(frameAt(p, 5)).toBe(5);
    expect(frameAt(p, 6)).toBe(0);
    const glideTick = Math.round(((0.52 + 0.6) / 2) * p.durationS * 8);
    expect(frameAt(p, glideTick)).toBe(GLIDE_FRAME);
    // The loop is 0.75 s: 6 frames at 8 fps.
    expect(6 / 8).toBe(0.75);
    // `return` starts two frames into the loop.
    expect(frameAt(path("return"), 0)).toBe(2);
    const css = buildPathCss(p);
    expect(css).toContain("translateX(-1152px)");
  });

  it("marks the paths that pass behind the tower", () => {
    expect(passesBehindTower(path("emerge"))).toBe(true);
    expect(passesBehindTower(path("return"))).toBe(true);
    expect(passesBehindTower(path("turn"))).toBe(false);
  });
});

/** A clock that runs timers in order, so a test steps through minutes at once. */
function fakeClock() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: Timers = {
    set: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (handle) => {
      pending.delete(handle as number);
    },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      let soonest: [number, { at: number; fn: () => void }] | null = null;
      for (const entry of pending) {
        if (entry[1].at <= end && (!soonest || entry[1].at < soonest[1].at)) soonest = entry;
      }
      if (!soonest) break;
      pending.delete(soonest[0]);
      now = soonest[1].at;
      soonest[1].fn();
    }
    now = end;
  };
  return { timers, advance, now: () => now, pendingCount: () => pending.size };
}

describe("scheduler", () => {
  const desktop = { width: 1920, height: 1080 };

  function setup(viewport = desktop) {
    const clock = fakeClock();
    const log: { event: "start" | "end"; at: number; flight?: Flight }[] = [];
    let inAir = 0;
    let mostInAir = 0;
    const scheduler = createBatScheduler({
      config,
      rng: seeded(7),
      timers: clock.timers,
      viewport: () => viewport,
      onStart: (flight) => {
        inAir++;
        mostInAir = Math.max(mostInAir, inAir);
        log.push({ event: "start", at: clock.now(), flight });
      },
      onEnd: () => {
        inAir--;
        log.push({ event: "end", at: clock.now() });
      },
    });
    return { clock, scheduler, log, mostInAir: () => mostInAir };
  }

  it("sends nothing before 25 s and the first bat at 25 s", () => {
    const { clock, scheduler, log } = setup();
    scheduler.start();
    clock.advance(24_999);
    expect(log).toEqual([]);
    clock.advance(1);
    expect(log.map((entry) => entry.event)).toEqual(["start"]);
    expect(log[0]?.at).toBe(25_000);
  });

  it("flies one bat at a time with 45-120 s of empty sky between them", () => {
    const { clock, scheduler, log, mostInAir } = setup();
    scheduler.start();
    clock.advance(60 * 60_000);
    const starts = log.filter((entry) => entry.event === "start");
    const ends = log.filter((entry) => entry.event === "end");
    expect(starts.length).toBeGreaterThan(20);
    expect(mostInAir()).toBe(1);
    for (let i = 0; i < starts.length; i++) {
      const flight = starts[i]?.flight;
      expect(flight).toBeDefined();
      if (!flight) continue;
      expect(flight.durationS).toBeGreaterThanOrEqual(flight.path.durationS * 0.94 - 0.001);
      expect(flight.durationS).toBeLessThanOrEqual(flight.path.durationS * 1.06 + 0.001);
      expect(Math.abs(flight.yOffset)).toBeLessThanOrEqual(flight.path.yJitterHeroPx);
      const landed = ends[i];
      if (landed) expect(landed.at - (starts[i]?.at ?? 0)).toBeCloseTo(flight.durationS * 1000, 0);
      const next = starts[i + 1];
      if (landed && next) {
        const gap = next.at - landed.at;
        expect(gap).toBeGreaterThanOrEqual(45_000);
        expect(gap).toBeLessThanOrEqual(120_000);
        expect(next.flight?.path.id).not.toBe(flight.path.id);
        expect(next.flight?.key).toBe(flight.key + 1);
      }
    }
  });

  it("stop cancels the wait and lands a bat in the air, and start begins from 25 s again", () => {
    const { clock, scheduler, log } = setup();
    scheduler.start();
    clock.advance(26_000);
    expect(log.map((entry) => entry.event)).toEqual(["start"]);
    scheduler.stop();
    expect(log.map((entry) => entry.event)).toEqual(["start", "end"]);
    expect(clock.pendingCount()).toBe(0);
    clock.advance(10 * 60_000);
    expect(log).toHaveLength(2);
    scheduler.start();
    const restarted = clock.now();
    clock.advance(24_999);
    expect(log).toHaveLength(2);
    clock.advance(1);
    expect(log[2]?.event).toBe("start");
    expect(log[2]?.at).toBe(restarted + 25_000);
  });

  it("waits and tries again when no path fits the viewport", () => {
    const { clock, scheduler, log } = setup({ width: 390, height: 844 });
    scheduler.start();
    clock.advance(10 * 60_000);
    expect(log).toEqual([]);
    expect(clock.pendingCount()).toBe(1);
  });

  it("ignores a second start", () => {
    const { clock, scheduler } = setup();
    scheduler.start();
    scheduler.start();
    expect(clock.pendingCount()).toBe(1);
  });
});
