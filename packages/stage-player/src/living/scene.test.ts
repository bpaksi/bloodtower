import { readFileSync } from "node:fs";
import { type Place, type RuntimeAsset, type StackLayer, travelLimit } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { castTimeline } from "../cast.ts";
import { posesAt } from "../motion.ts";
import { beat, picture } from "../timeline.fixture.ts";
import { parseBatsConfig } from "./bats.ts";
import { FIGURE_FIRST_MS, FIGURE_WALK_MS } from "./curves.ts";
import { toPainting, toScreen } from "./ground.ts";
import { type LivingPicture, type SceneInput, STILL_SECONDS, sceneAt } from "./scene.ts";

const bats = parseBatsConfig(
  JSON.parse(
    readFileSync(
      new URL("../../../../packs/fixture/base/assets/bats/bats.json", import.meta.url),
      "utf8",
    ),
  ),
);
const stack = [
  { name: "Sky", file: "sky", travel: 0.04 },
  { name: "Road", file: "road", travel: 0.26, ground: { top: 0.5, far: 0.04, near: 0.26 } },
  { name: "Trunks", file: "trunks", travel: 0.0972, foot: 0.63 },
  { name: "Stumps", file: "stumps", travel: 0.216, foot: 0.9 },
];
const place: Place = { x: 0.4, y: 0.35, width: 0.2, height: 0.55 };
const effect = (id: string, kind: string, more = {}) => ({
  id,
  track: "visual",
  kind,
  picture: "a",
  ...more,
});

function input(
  ms: number,
  clips: Record<string, unknown>[],
  {
    flat = false,
    durationMs = 16_000,
    ...more
  }: Partial<SceneInput> & {
    flat?: boolean;
    durationMs?: number;
  } = {},
): SceneInput {
  const timeline = beat(durationMs, picture("a", 0, durationMs), ...clips);
  const clip = timeline.clips[0];
  if (clip?.track !== "picture") throw new Error("no picture");
  const shown: LivingPicture = {
    url: "whole",
    ...(flat ? {} : { layers: stack.map((layer) => ({ ...layer, url: layer.file })) }),
    visuals: timeline.clips.flatMap((one) =>
      one.track === "visual" ? [{ clip: one, mask: one.mask, art: one.art }] : [],
    ),
  };
  return { timeline, clip, picture: shown, ms, effectMs: ms, bats, ...more };
}
const kinds = (scene: ReturnType<typeof sceneAt>) =>
  scene.images.map((image) => [...image.paint, ...image.over].map((one) => one.kind));

describe("what is drawn, and in what order (#1321)", () => {
  it("draws images back to front, and an effect after the image it is in front of", () => {
    const scene = sceneAt(
      input(1000, [
        effect("far", "mist", { over: 0 }),
        effect("fire", "fire", { over: 1, place, art: "art", foot: 0.8 }),
        effect("near", "mist", { row: 1 }),
      ]),
    );
    expect(scene.images.map(({ url, role }) => [url, role])).toEqual([
      ["sky", "back"],
      ["road", "ground"],
      ["trunks", "standing"],
      ["stumps", "standing"],
    ]);
    expect(kinds(scene)).toEqual([["mist"], ["smoke", "flames"], [], ["mist"]]);
    expect(scene.glows).toHaveLength(1);
    expect(scene.ambient).toBeCloseTo(0.78);
  });

  it("puts later rows on top", () => {
    const scene = sceneAt(
      input(1000, [effect("up", "sparks", { row: 2, place }), effect("low", "mist")], {
        flat: true,
      }),
    );
    expect(kinds(scene)).toEqual([["mist", "sparks"]]);
  });

  it("draws the same moment the same way, however it got there", () => {
    const clips = [effect("m", "mist"), effect("l", "light", { place }), effect("b", "bats")];
    sceneAt(input(9000, clips));
    expect(sceneAt(input(4321, clips))).toEqual(sceneAt(input(4321, clips)));
  });

  it("leaves strength 0 out, so the painting is untouched", () => {
    const scene = sceneAt(
      input(1000, [
        effect("f", "fire", { place, art: "art", strength: 0 }),
        effect("w", "water", { mask: "m", strength: 0, row: 1 }),
      ]),
    );
    expect(kinds(scene).flat()).toEqual([]);
    expect(scene).toMatchObject({ ambient: 1, glows: [], moving: false });
  });

  it("shows an effect with times only then, and lets it come and go softly", () => {
    const at = (ms: number) =>
      sceneAt(input(ms, [effect("m", "mist", { startMs: 2000, durationMs: 4000 })], { flat: true }))
        .images[0]?.over[0]?.strength;
    expect([at(1999), at(2200), at(4000), at(5800), at(6000)]).toEqual([
      undefined,
      0.5,
      1,
      0.5,
      undefined,
    ]);
  });

  it("keeps the effects going past the end, while the camera stands", () => {
    const clips = [
      effect("m", "mist"),
      {
        id: "c",
        track: "camera",
        picture: "a",
        move: "drift-right",
        startMs: 0,
        durationMs: 16_000,
      },
    ];
    const [end, later] = [16_000, 40_000].map((ms) => sceneAt(input(ms, clips)));
    expect(later?.images.map((image) => image.placement)).toEqual(
      end?.images.map((image) => image.placement),
    );
    expect(later?.images[3]?.over[0]).toMatchObject({ kind: "mist", strength: 1, seconds: 60 });
    expect(later?.moving).toBe(true);
  });

  it("stands at one moment under reduced motion, with no figure and no bats", () => {
    const clips = [
      effect("m", "mist"),
      effect("f", "figure", { mask: "g", place, row: 1 }),
      effect("b", "bats", { row: 2 }),
    ];
    const early = sceneAt(input(500, clips, { reducedMotion: true }));
    expect(early).toEqual(sceneAt(input(12_000, clips, { reducedMotion: true })));
    expect(kinds(early).flat()).toEqual(["mist"]);
    expect(early.moving).toBe(false);
    expect(early.images[3]?.over[0]).toMatchObject({ seconds: STILL_SECONDS });
  });

  it("draws the images alone when frames are too slow", () => {
    const scene = sceneAt(input(1000, [effect("m", "mist")], { effects: false }));
    expect(kinds(scene).flat()).toEqual([]);
    expect(scene.images).toHaveLength(4);
  });
});

describe("the ground (#1321)", () => {
  const moves = [
    ["drift-right", 1],
    ["push-in", 1],
    ["rise", 0.6],
  ] as const;
  it.each(moves)("keeps every foot on its spot through a %s", (move, strength) => {
    const camera = {
      id: "c",
      track: "camera",
      picture: "a",
      startMs: 0,
      durationMs: 16_000,
      move,
      strength,
    };
    for (let ms = 0; ms <= 16_000; ms += 1000) {
      const { images } = sceneAt(input(ms, [camera]));
      const ground = images[1]?.placement;
      if (ground === undefined) throw new Error("no ground");
      for (const index of [2, 3]) {
        const standing = images[index];
        const foot = { x: 0.13, y: standing?.foot ?? 0 };
        if (standing === undefined) throw new Error("nothing stands");
        const [a, b] = [toScreen(ground, foot), toScreen(standing.placement, foot)];
        // Half a point of a 1920 wide TV.
        expect(Math.abs(a.x - b.x)).toBeLessThan(0.5 / 1920);
        expect(Math.abs(a.y - b.y)).toBeLessThan(0.5 / 1080);
      }
    }
  });

  it("finds the painting's point under a point of the screen, on every row", () => {
    const camera = {
      id: "c",
      track: "camera",
      picture: "a",
      startMs: 0,
      durationMs: 16_000,
      move: "push-in",
      strength: 1,
    };
    const ground = sceneAt(input(9000, [camera])).images[1]?.placement;
    if (ground === undefined) throw new Error("no ground");
    const fit = { x: 1, y: 0.8 };
    for (const y of [0.3, 0.5, 0.51, 0.7, 0.9, 1]) {
      const back = toPainting(ground, toScreen(ground, { x: 0.2, y }, fit), fit);
      expect(back.x).toBeCloseTo(0.2, 6);
      expect(back.y).toBeCloseTo(y, 6);
    }
  });

  it("moves an image the way the CSS player does", () => {
    const given = input(5000, [
      { id: "c", track: "camera", picture: "a", startMs: 0, durationMs: 9000, move: "drift-left" },
    ]);
    const poses = posesAt(
      { timeline: given.timeline, clip: given.clip, layers: stack as StackLayer[] },
      5000,
    );
    expect(travelLimit({})).toBeGreaterThan(0.26);
    expect(sceneAt(given).images[0]?.placement).toEqual({ kind: "flat", pose: poses[0] });
    expect(sceneAt(given).images[3]?.placement).toEqual({ kind: "flat", pose: poses[3] });
  });
});

describe("fire, sparks, water and bats (#1322)", () => {
  it("moves a painted fire where it is, and lights only what is warm", () => {
    const scene = sceneAt(input(1000, [effect("f", "fire", { place, mask: "m" })], { flat: true }));
    expect(kinds(scene)).toEqual([["fire", "smoke"]]);
    expect(scene.glows[0]).toMatchObject({ placed: false });
    expect(scene.ambient).toBe(1);
  });

  it("sends a bat over a flat picture only on the path that never goes behind the tower", () => {
    const clear = bats.paths.filter((path) => path.behindTowerU.length === 0);
    expect(clear).toHaveLength(1);
    const seen = new Set<string>();
    let behind = 0;
    for (let ms = 0; ms < 600_000; ms += 500) {
      const flat = sceneAt(input(ms, [effect("b", "bats", { everyMs: 30_000 })], { flat: true }));
      for (const one of flat.images[0]?.over ?? [])
        if (one.kind === "bat") seen.add(one.bat.sprite);
      behind += sceneAt(input(ms, [effect("b", "bats", { over: 0, everyMs: 30_000 })])).images[0]
        ?.over.length as number;
    }
    expect([...seen]).toEqual(clear.map((path) => path.sprite));
    expect(behind).toBeGreaterThan(0);
  });
});

describe("a mouth that talks in it (#1279)", () => {
  const talk = { x: 0.5, y: 0.4, width: 0.04, tilt: -6, chin: 0.5, mouths: "set", image: 2 };
  const mouth = { id: "tomas", strip: "strip", frames: 8, talk };

  it("is on the paint of its own image, under every light, with effects off too", () => {
    const clips = [effect("glow", "light", { mask: "glass", over: 2 })];
    const given = { mouths: [{ ...mouth, frame: 3 }] };
    expect(kinds(sceneAt(input(1000, clips, given)))[2]?.[0]).toBe("mouth");
    const plain = sceneAt(input(1000, clips, { ...given, effects: false }));
    expect(kinds(plain)).toEqual([[], [], ["mouth"], []]);
    expect(plain.images[2]?.paint[0]).toMatchObject({ frame: 3, frames: 8, talk });
  });

  it("is on the whole painting when that plays, and nowhere while it is closed", () => {
    const open = sceneAt(input(1000, [], { flat: true, mouths: [{ ...mouth, frame: 0 }] }));
    expect(kinds(open)).toEqual([["mouth"]]);
    expect(kinds(sceneAt(input(1000, [], { mouths: [mouth] }))).flat()).toEqual([]);
  });
});

describe("the figure in the window (#1323)", () => {
  const window = [
    effect("glow", "light", { mask: "glass" }),
    effect("far-glow", "light", { place: { x: 0, y: 0, width: 0.05, height: 0.05 }, row: 1 }),
    effect("who", "figure", { mask: "glass", place, everyMs: 80_000, row: 2 }),
  ];
  const figureOn = (ms: number, clips = window) =>
    sceneAt(input(ms, clips, { flat: true, durationMs: 200_000 })).images[0]?.paint.some(
      (one) => one.kind === "figure",
    );

  it("crosses once, and again after its time", () => {
    const passes = [];
    for (let ms = 0; ms < 200_000; ms += 1000) if (figureOn(ms)) passes.push(ms);
    expect(passes[0]).toBe(FIGURE_FIRST_MS);
    expect(passes.filter((ms) => ms < 80_000)).toHaveLength(FIGURE_WALK_MS / 1000);
    expect(passes).toContain(FIGURE_FIRST_MS + 80_000);
  });

  it("crosses once at its own time when it has one", () => {
    const once = [effect("who", "figure", { mask: "glass", place, atMs: 30_000 })];
    expect([29_999, 30_000, 40_999, 41_000, 120_000].map((ms) => figureOn(ms, once))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it("dims the light of its own window, and no other", () => {
    const level = (ms: number, clips: typeof window, at: number) => {
      const one = sceneAt(input(ms, clips, { flat: true, durationMs: 200_000 })).images[0]?.paint[
        at
      ];
      return one?.kind === "light" ? one.level : 0;
    };
    const inside = FIGURE_FIRST_MS + 5000;
    const alone = window.slice(0, 2);
    expect(level(inside, window, 0)).toBeLessThan(level(inside, alone, 0) * 0.8);
    expect(level(inside, window, 1)).toBe(level(inside, alone, 1));
  });
});

describe("the campfire itself (#1342)", () => {
  it("is living, and every file of it is known", () => {
    const pack = JSON.parse(
      readFileSync(new URL("../../../../packs/workshop/pack.json", import.meta.url), "utf8"),
    ) as { assets: Record<string, RuntimeAsset> };
    const { durationMs, clips } = pack.assets["beat.campfire"] as unknown as {
      durationMs: number;
      clips: Record<string, unknown>[];
    };
    const cast = castTimeline(beat(durationMs, ...clips), { assets: pack.assets });
    expect(cast.issues.filter((issue) => issue.clipId !== "fire-sound")).toEqual([]);
    expect(cast.pictures.get("road")).toMatchObject({ living: true });
    expect(cast.pictures.get("road")?.visuals).toHaveLength(5);
  });
});
