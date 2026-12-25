import { CAMERA_MOVES, STACK_DRIFTING_SPARE, STACK_SPARE } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { cameraTransform } from "./camera.ts";
import { FLAT_TRAVEL, type MotionLayer, type Pose, posesAt, poseTransform } from "./motion.ts";
import { beat, picture } from "./timeline.fixture.ts";

const STACK: MotionLayer[] = [
  { travel: 0.02 },
  { travel: 0.06, drift: 0.012 },
  { travel: 0.1 },
  { travel: 0.24 },
];
const move = (id: string, kind: string, more: Record<string, unknown> = {}) => ({
  id,
  track: "camera",
  picture: "a",
  move: kind,
  ...more,
});
const poses = (
  clips: Record<string, unknown>[],
  ms: number,
  more: Partial<Parameters<typeof posesAt>[0]> = {},
) => {
  const timeline = beat(20_000, picture("a", 0, 15_000), ...clips);
  const clip = timeline.clips[0];
  if (clip?.track !== "picture") throw new Error("the first clip is the picture");
  return posesAt({ timeline, clip, layers: STACK, ...more }, ms);
};

/** How far the image reaches past the nearest edge of the frame. Below 0, an edge shows. */
const spare = ({ x, y, zoom }: Pose): number => (zoom - 1) / 2 - Math.max(Math.abs(x), Math.abs(y));

describe("a stack in a movement", () => {
  it("moves each image its own distance, the front the furthest", () => {
    const from = poses([move("m", "drift-right")], 0);
    const to = poses([move("m", "drift-right")], 15_000);
    const crossed = from.map((pose, i) => pose.x - (to[i]?.x ?? 0));
    expect(crossed[0]).toBeCloseTo(0.02);
    expect(crossed[2]).toBeCloseTo(0.1);
    expect(crossed[3]).toBeCloseTo(0.24);
  });

  it("is halfway at half the time", () => {
    const [, , , front] = poses([move("m", "drift-left")], 7500);
    expect(front?.x).toBeCloseTo(0);
    const [, , , closer] = poses([move("m", "push-in", { strength: 0.5 })], 7500);
    expect(closer?.zoom).toBeCloseTo(1.06);
  });

  it("holds before and after a shorter movement, with no jump", () => {
    const short = [move("m", "rise", { startMs: 4000, durationMs: 2000 })];
    expect(poses(short, 0)[3]).toEqual(poses(short, 4000)[3]);
    expect(poses(short, 6000)[3]).toEqual(poses(short, 14_000)[3]);
    for (let ms = 3900; ms < 6100; ms += 20) {
      const step = (poses(short, ms + 20)[3]?.y ?? 0) - (poses(short, ms)[3]?.y ?? 0);
      expect(Math.abs(step)).toBeLessThan(0.005);
    }
  });

  it("uses a movement's own travel in place of the stack's", () => {
    const own = [move("m", "drift-right", { travel: [0, 0, 0, 0.3] })];
    expect(poses(own, 0).map((pose) => Math.round(pose.x * 100))).toEqual([0, 0, 0, 15]);
  });

  it("starts a second movement where the first ended, so the same one again stands still", () => {
    const again = (kind: string) => [
      move("one", "drift-right", { startMs: 0, durationMs: 5000 }),
      move("two", kind, { startMs: 5000, durationMs: 5000 }),
    ];
    const front = (kind: string, ms: number) => poses(again(kind), ms)[3]?.x ?? Number.NaN;
    expect(front("drift-right", 10_000)).toBeCloseTo(front("drift-right", 5000));
    expect(front("drift-left", 10_000)).toBeCloseTo(front("drift-left", 0) * 1);
    expect(front("drift-left", 5001)).toBeCloseTo(front("drift-left", 5000), 4);
  });

  it("keeps a drifting image swaying after the movement, and never the back", () => {
    const still = [move("m", "push-in", { strength: 0 })];
    const at = (ms: number, i: number) => poses(still, ms)[i]?.x ?? Number.NaN;
    expect(at(12_000, 1)).not.toBeCloseTo(at(9000, 1), 3);
    // 0.012 of the width a second, where it is fastest.
    expect((at(100, 1) - at(0, 1)) * 10).toBeCloseTo(0.012, 4);
    expect(at(12_000, 0)).toBe(at(9000, 0));
  });

  it("is whole and still under reduced motion", () => {
    for (const pose of poses([move("m", "drift-right")], 5000, { reducedMotion: true })) {
      expect(pose).toEqual({ x: 0, y: 0, zoom: 1 });
    }
  });
});

const CAMERA = {
  durationMs: 8000,
  keyframes: [
    { at: 0, x: 1, y: 0, zoom: 1 },
    { at: 0.5, x: 0, y: 1, zoom: 4 },
    { at: 1, x: 1, y: 1, zoom: 2 },
  ],
};

describe("no edge shows", () => {
  const FULL: MotionLayer[] = [
    { travel: STACK_SPARE },
    { travel: STACK_DRIFTING_SPARE, drift: 0.1 },
    { travel: 0 },
    { travel: 0, drift: 0.1 },
  ];
  const covers = (clips: Record<string, unknown>[], more = {}) => {
    for (let step = 0; step <= 200; step += 1) {
      for (const pose of poses(clips, step * 100, { layers: FULL, ...more })) {
        expect(spare(pose)).toBeGreaterThan(-1e-9);
      }
    }
  };
  it.each(CAMERA_MOVES)("in %s at full strength", (kind) => {
    covers([move("m", kind)]);
    covers([move("m", kind)], { layers: undefined });
  });
  it.each(CAMERA_MOVES)("in %s followed by any other", (kind) => {
    for (const next of CAMERA_MOVES) {
      covers([
        move("one", kind, { startMs: 1000, durationMs: 5000 }),
        move("two", next, { startMs: 6500, durationMs: 5000 }),
      ]);
    }
  });
  it("in a camera saved on a drifting stack at zoom 4", () => {
    covers([], { camera: CAMERA });
  });
  it("in both pictures of a transition", () => {
    const timeline = beat(
      10_000,
      picture("a", 0, 6000),
      picture("b", 5000, 5000, "crossfade"),
      move("one", "drift-right"),
      { ...move("two", "rise"), picture: "b" },
    );
    for (const clip of timeline.clips) {
      if (clip.track !== "picture") continue;
      for (let ms = 4500; ms <= 6500; ms += 50) {
        for (const pose of posesAt({ timeline, clip, layers: FULL }, ms)) {
          expect(spare(pose)).toBeGreaterThan(-1e-9);
        }
      }
    }
  });
});

describe("a camera saved on a picture", () => {
  it("plays a flat picture's keyframes as before, when no movement names it", () => {
    const flat = { layers: undefined, camera: CAMERA };
    const half = CAMERA.keyframes[1];
    if (half === undefined) throw new Error("no keyframe");
    expect(poseTransform(poses([], 4000, flat)[0] as Pose)).toBe(
      "translate3d(150%, -150%, 0) scale(4)",
    );
    expect(cameraTransform(half)).toBe("translate(150%, -150%) scale(4)");
    const [moved] = poses([move("m", "drift-right")], 0, flat);
    expect(moved).toEqual({ x: FLAT_TRAVEL / 2, y: 0, zoom: 1 + FLAT_TRAVEL });
  });

  it("moves the images of a stack by their share, and as one piece when none has a travel", () => {
    const zooms = (layers: MotionLayer[]) =>
      poses([], 4000, { layers, camera: CAMERA }).map((pose) => pose.zoom);
    expect(zooms([{ travel: 0 }, { travel: 0.1 }, { travel: 0.2 }])).toEqual([1, 2.5, 4]);
    expect(zooms([{ travel: 0 }, { travel: 0 }, { travel: 0 }])).toEqual([4, 4, 4]);
  });

  it("holds its first frame under reduced motion", () => {
    const [pose] = poses([], 4000, { layers: undefined, camera: CAMERA, reducedMotion: true });
    expect(pose?.zoom).toBe(1);
  });
});

describe("something on one image of a stack", () => {
  const travelled = (layers: MotionLayer[], ...clips: Record<string, unknown>[]) => {
    const [from, to] = [0, 15_000].map((ms) => poses(clips, ms, { layers })[1]);
    return (from?.x ?? 0) - (to?.x ?? 0);
  };
  it("goes with its image, and on a ground as far as the ground does at its height", () => {
    const ground = { top: 0.5, far: 0.05, near: 0.25 };
    const layers = (at?: number): MotionLayer[] => [
      { travel: 0.02 },
      { travel: 0.25, ground, ...(at === undefined ? {} : { at }) },
    ];
    const move1 = move("m", "drift-right");
    expect(travelled(layers(), move1)).toBeCloseTo(0.25);
    expect(travelled(layers(0.75), move1)).toBeCloseTo(0.15);
    expect(travelled(layers(0.2), move1)).toBeCloseTo(0.05);
    // A movement that names the ground's own travel changes nothing for what lies on it.
    const named = { ...move1, travel: [0.02, 0.25, 0] };
    expect(travelled(layers(0.75), named)).toBeCloseTo(0.15);
    // Not the ground: the height does not matter.
    expect(travelled([{ travel: 0.02 }, { travel: 0.1, at: 0.9 }], move1)).toBeCloseTo(0.1);
  });
});
