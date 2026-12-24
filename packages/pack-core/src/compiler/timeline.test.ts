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
