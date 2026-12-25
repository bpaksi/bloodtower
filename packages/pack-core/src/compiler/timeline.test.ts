// Decision 0006 through the whole compiler: a picture's stack, a beat's timeline, and the words
// that stay in the source pack.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runtimePackSchema } from "../index.ts";
import { compilePack } from "./index.ts";
import { pngOf } from "./png-fixture.ts";

let root: string;
const write = (path: string, data: string | Buffer): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};
const solid = (width = 32, height = 18) => pngOf({ width, height, colour: 2, depth: 8 });
const cut = (width = 32, height = 18) =>
  pngOf({ width, height, colour: 6, depth: 8, alpha: (x) => (x < 5 ? 0 : 255) });

const stack = [
  { name: "Sky", file: "img/hall-1.png", travel: 0.02 },
  { name: "Hills", file: "img/hall-2.png", travel: 0.1, drift: 0.01 },
  { name: "Trees", file: "img/hall-3.png", travel: 0.3 },
];
const beat = {
  type: "timeline",
  durationMs: 6000,
  clips: [
    { id: "p1", track: "picture", ref: "hall", startMs: 0, durationMs: 6000 },
    { id: "m1", track: "camera", picture: "p1", move: "drift-left" },
    { id: "l1", track: "dialogue", caption: "line", startMs: 500, durationMs: 3000 },
  ],
};
const base = (assets: object = {}) => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  style: "Soft watercolour.",
  assets: {
    hall: { type: "atomic", kind: "image", file: "img/hall.png", stack },
    line: { type: "atomic", kind: "caption", text: "Sit." },
    arrive: beat,
    ...assets,
  },
  beats: [
    {
      id: "arrive-any",
      beat: "space.arrive",
      pool: { refs: ["arrive"] },
      notes: "n",
      context: "The party reaches the hall at dusk.",
      style: "Cold ink.",
    },
  ],
});
const compile = (pack: object = base(), mode: "dev" | "release" = "dev") => {
  write("src/pack.json", JSON.stringify(pack));
  return compilePack({ sourceDir: join(root, "src"), outDir: join(root, "out"), mode });
};
const found = async (pack?: object) =>
  (await compile(pack)).errors.map((item) => `${item.rule} ${item.code} ${item.path}`);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pack-timeline-"));
  write("src/img/hall.png", solid());
  write("src/img/hall-1.png", solid());
  write("src/img/hall-2.png", cut());
  write("src/img/hall-3.png", cut());
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("compiling a timeline and a stack", () => {
  it("carries both, and copies every image of the stack", async () => {
    const result = await compile();
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    const text = readFileSync(join(root, "out/base/manifest.json"), "utf8");
    const manifest = runtimePackSchema.parse(JSON.parse(text));
    expect(manifest.assets.hall).toEqual({
      type: "atomic",
      kind: "image",
      file: "media/base/img/hall.png",
      stack: stack.map((layer) => ({ ...layer, file: `media/base/${layer.file}` })),
    });
    expect(manifest.assets.arrive).toMatchObject({ type: "timeline", durationMs: 6000 });
    for (const { file } of stack) {
      expect(existsSync(join(root, "out/base/media/base", file))).toBe(true);
    }
  });

  it("leaves context and every style out of the compiled pack", async () => {
    await compile();
    const text = readFileSync(join(root, "out/base/manifest.json"), "utf8");
    for (const words of ["watercolour", "Cold ink", "at dusk", '"style"', '"context"', '"notes"']) {
      expect(text).not.toContain(words);
    }
  });

  it("refuses a missing or broken image in dev too (ST-2)", async () => {
    rmSync(join(root, "src/img/hall-2.png"));
    write("src/img/hall-3.png", "not a picture");
    expect(await found()).toEqual([
      "ST-2 stack-missing assets.hall.stack.1",
      "ST-2 stack-unreadable assets.hall.stack.2",
    ]);
  });

  it("holds the images to the picture's size, or to each other's without one (ST-3)", async () => {
    write("src/img/hall-3.png", cut(32, 17));
    expect(await found()).toEqual(["ST-3 stack-size assets.hall.stack.2"]);
    rmSync(join(root, "src/img/hall.png"));
    expect(await found()).toEqual(["ST-3 stack-size assets.hall.stack.2"]);
  });

  it("needs a solid back (ST-4) and see-through images before it (ST-5)", async () => {
    write("src/img/hall-1.png", cut());
    write("src/img/hall-3.png", solid());
    expect(await found()).toEqual([
      "ST-4 stack-back assets.hall.stack.0",
      "ST-5 stack-solid assets.hall.stack.2",
    ]);
  });

  it("refuses a stack of two with its own rule (ST-1)", async () => {
    const hall = { type: "atomic", kind: "image", file: "img/hall.png", stack: stack.slice(1) };
    const result = await compile(base({ hall }));
    expect(result.errors.map((item) => item.rule)).toEqual(["ST-1"]);
  });

  it("refuses clips that do not fit together, naming the timeline and the clip", async () => {
    const clips = [...beat.clips, { ...beat.clips[2], id: "l2", startMs: 1000 }];
    const result = await compile(base({ arrive: { ...beat, clips } }));
    expect(result.errors).toMatchObject([
      { rule: "TL-3", code: "timeline-overlap", pack: "base", path: "assets.arrive.clips.3" },
    ]);
    expect(result.errors[0]?.message).toBe("TL-3: arrive: clip l2 overlaps l1 on the same row.");
    expect(result.ok).toBe(false);
  });

  it("refuses a mouth for a character or an asset the pack does not have", async () => {
    const mouth = { id: "x", track: "mouth", follows: "l1", character: "nobody" };
    const wind = { id: "w", track: "ambience", ref: "wind", startMs: 0, durationMs: 10 };
    const arrive = { ...beat, clips: [...beat.clips, mouth, wind] };
    const { errors } = await compile(base({ arrive }));
    expect(errors).toHaveLength(2);
    expect(new Set(errors.map((item) => item.path))).toEqual(new Set(["assets.arrive"]));
  });
});

describe("compiling effects, masks and endings (decision 0007)", () => {
  const { stack: _stack, ...flat } = base().assets.hall;
  const light = { id: "e1", track: "visual", kind: "light", picture: "p1", mask: "lamp" };
  const lamp = { type: "atomic", kind: "image", file: "img/lamp.png", mask_of: "hall" };
  const lit = (more: object = {}) =>
    base({ hall: flat, lamp, arrive: { ...beat, clips: [...beat.clips, light] }, ...more });
  const manifest = () =>
    runtimePackSchema.parse(JSON.parse(readFileSync(join(root, "out/base/manifest.json"), "utf8")));
  beforeEach(() => write("src/img/lamp.png", solid()));

  it("carries an effect with its mask", async () => {
    expect(await found(lit())).toEqual([]);
    expect(manifest().assets.lamp).toEqual({ ...lamp, file: "media/base/img/lamp.png" });
    expect(manifest().assets.arrive).toMatchObject({
      clips: expect.arrayContaining([{ ...light, strength: 1, speed: 1 }]),
    });
    expect(manifest().assets.arrive).not.toHaveProperty("ending");
  });

  it("works out the travel of rooted images", async () => {
    const rooted = [
      stack[0],
      { name: "Road", file: "img/hall-2.png", ground: { top: 0.5, far: 0.05, near: 0.27 } },
      { name: "Trees", file: "img/hall-3.png", foot: 0.8 },
    ];
    expect(await found(base({ hall: { ...flat, stack: rooted } }))).toEqual([]);
    expect(manifest().assets.hall).toMatchObject({
      stack: [{}, { travel: 0.27 }, { travel: expect.closeTo(0.182, 10) }],
    });
  });

  it("refuses a mask of another size (EF-6)", async () => {
    write("src/img/lamp.png", solid(32, 17));
    expect(await found(lit())).toEqual(["EF-6 mask-size assets.lamp.file"]);
  });

  it("refuses a mask, a fire or a next beat that is not in the pack", async () => {
    const effect = (more: object) => ({ ...beat, clips: [...beat.clips, { ...light, ...more }] });
    expect(await found(lit({ arrive: effect({ mask: "gone" }) }))).toHaveLength(1);
    const place = { x: 0, y: 0, width: 1, height: 1 };
    const fire = { kind: "fire", mask: undefined, art: "gone", place };
    expect(await found(lit({ arrive: effect(fire) }))).toHaveLength(1);
    expect(
      await found(lit({ arrive: { ...beat, ending: { kind: "go-to", beat: "gone" } } })),
    ).toEqual(["EN-1 timeline-ending assets.arrive.ending"]);
    expect(await found(lit({ lamp: { ...lamp, mask_of: "line" } }))).toContain(
      "EF-4 timeline-effect assets.lamp.mask_of",
    );
  });

  it("refuses a ring of beats with no time in it, once (EN-2)", async () => {
    const quick = (next: string) => ({
      type: "timeline",
      durationMs: 100,
      clips: [{ ...beat.clips[0], durationMs: 100 }],
      ending: { kind: "go-to", beat: next },
    });
    expect(await found(base({ one: quick("two"), two: quick("one") }))).toEqual([
      "EN-2 timeline-ring assets.one.ending",
    ]);
  });

  it("leaves an empty mask and its effects out in dev, and refuses it in a release (EF-7)", async () => {
    const { file: _file, ...empty } = lamp;
    const pack = lit({ lamp: empty });
    const dev = await compile(pack);
    expect(dev.errors).toEqual([]);
    expect(dev.warnings.map((item) => `${item.rule} ${item.path}`)).toEqual(["EF-7 assets.lamp"]);
    expect(manifest().assets).not.toHaveProperty("lamp");
    expect(manifest().assets.arrive).toMatchObject({ clips: { length: beat.clips.length } });
    const release = await compile(pack, "release");
    expect(release.errors.map((item) => item.rule)).toEqual(["EF-7"]);
  });

  it("treats a mask whose file is not there like one with no picture (EF-7)", async () => {
    const pack = lit({ lamp: { ...lamp, file: "img/gone.png" } });
    const dev = await compile(pack);
    expect(dev.errors).toEqual([]);
    expect(dev.warnings.map((item) => item.rule).sort()).toEqual(["A1-19", "EF-7"]);
    expect(manifest().assets).not.toHaveProperty("lamp");
    expect(manifest().assets.arrive).toMatchObject({ clips: { length: beat.clips.length } });
    const release = await compile(pack, "release");
    expect(release.errors.map((item) => item.rule).sort()).toEqual(["A1-19", "EF-7"]);
  });

  it("does not light a story's own painting with the base's mask (EF-4)", async () => {
    write("src/pack.json", JSON.stringify(lit()));
    write("story/img/hall.png", solid());
    const story = (assets: object, clip: object = light) => ({
      format: "pack-v3",
      kind: "story",
      id: "keep",
      extends: "base",
      version: "1.0.0",
      name: "Keep",
      assets: { own: { ...beat, clips: [...beat.clips, clip] }, ...assets },
      overrides: { assets: { hall: { op: "replace", value: flat } } },
    });
    const run = async (pack: object) => {
      write("story/pack.json", JSON.stringify(pack));
      const result = await compilePack({
        sourceDir: join(root, "story"),
        baseDir: join(root, "src"),
        outDir: join(root, "out"),
      });
      return result.errors
        .filter((item) => item.rule.startsWith("EF-"))
        .map((item) => `${item.rule} ${item.path}`);
    };
    expect(await run(story({}))).toEqual(["EF-4 assets.arrive", "EF-4 assets.own"]);
    // Its own mask is fine; the base's beat still names the old one.
    write("story/img/lamp.png", solid());
    const mine = { "own-lamp": lamp };
    expect(await run(story(mine, { ...light, mask: "own-lamp" }))).toEqual(["EF-4 assets.arrive"]);
  });
});

describe("compiling Tower pieces (decision 0007)", () => {
  const cue = (tower: object) => ({ type: "atomic", kind: "tower_cue", tower });
  const clip = (id: string, ref: string, startMs: number) => ({
    id,
    track: "tower",
    ref,
    startMs,
    durationMs: 2000,
  });
  const tower = (...clips: object[]) =>
    base({
      glow: cue({ kind: "lights", sequence: "twinkle" }),
      wolves: cue({ kind: "sound", sound: 74 }),
      turn: cue({ kind: "drums", top: "east" }),
      arrive: { ...beat, clips: [...beat.clips, ...clips] },
    });

  it("carries lights, a sound and a drum move, two of them at one moment", async () => {
    const result = await compile(tower(clip("t1", "glow", 0), clip("t2", "wolves", 0)), "release");
    expect([...result.errors, ...result.warnings]).toEqual([]);
    const text = readFileSync(join(root, "out/base/manifest.json"), "utf8");
    expect(runtimePackSchema.parse(JSON.parse(text)).assets.turn).toEqual(
      cue({ kind: "drums", top: "east" }),
    );
  });

  it("warns about close sounds and lights over a turning drum, and still compiles", async () => {
    const result = await compile(
      tower(
        clip("t1", "wolves", 0),
        clip("t2", "wolves", 1000),
        clip("t3", "turn", 3000),
        clip("t4", "glow", 3500),
      ),
      "release",
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.map((item) => `${item.rule} ${item.path}`)).toEqual([
      "TW-2 assets.arrive.clips.4",
      "TW-3 assets.arrive.clips.6",
    ]);
  });

  it("refuses a sound the Tower does not have, by its rule and its number", async () => {
    const result = await compile(base({ wolves: cue({ kind: "sound", sound: 200 }) }));
    expect(result.errors).toMatchObject([
      { rule: "TW-1", path: "assets.wolves.tower.sound", message: expect.stringContaining("200") },
    ]);
  });
});
