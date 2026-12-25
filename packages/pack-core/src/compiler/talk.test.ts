// Talking pictures through the whole compiler (decision 0006, #1279): the parts of a recording, its
// mouth map, and the mouths on a picture.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runtimePackSchema, saidBy, sourceAtomicSchema, speaksAt } from "../index.ts";
import { checkTalks, dropFileData, dropStack } from "../stack.ts";
import { compilePack } from "./index.ts";
import { pngOf } from "./png-fixture.ts";

let root: string;
const write = (path: string, data: string | Buffer): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};
/** Two seconds of silence. */
const wav = () => {
  const bytes = Buffer.alloc(44 + 32_000);
  bytes.write("RIFF", 0, "latin1");
  bytes.writeUInt32LE(36 + 32_000, 4);
  bytes.write("WAVEfmt ", 8, "latin1");
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16_000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36, "latin1");
  bytes.writeUInt32LE(32_000, 40);
  return bytes;
};
const mapOf = (bytes: Buffer) =>
  JSON.stringify({
    sha256: createHash("sha256").update(bytes).digest("hex"),
    seconds: 2,
    shapes: [
      { shape: "X", start: 0, end: 1 },
      { shape: "D", start: 1, end: 2 },
    ],
  });
const place = { x: 0.5, y: 0.4, width: 0.04, mouths: "tomas.mouths" };
const voice = {
  type: "atomic",
  kind: "voice",
  file: "vo/line.wav",
  mouth_map: "vo/line.mouth.json",
  parts: [
    { who: "narrator", words: "He says,", startMs: 0, endMs: 1000 },
    { who: "tomas", words: "winter.", spoken: "w-winter.", startMs: 1000, endMs: 2000 },
  ],
};
const pack = (assets: object = {}) => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  characters: {
    tomas: {
      name: "Tomas",
      voice: { voice: "Gacrux" },
      presentation: {
        default: {
          portrait: { type: "pool", refs: [] },
          mouths: { type: "pool", refs: [] },
          anchor: { type: "pool", refs: [] },
        },
      },
    },
  },
  assets: {
    well: { type: "atomic", kind: "image", file: "img/well.png", talks: { tomas: place } },
    "tomas.mouths": { type: "atomic", kind: "mouth_set", file: "img/mouths.png", frames: 8 },
    line: voice,
    ...assets,
  },
});
const compile = (source: object = pack()) => {
  write("src/pack.json", JSON.stringify(source));
  return compilePack({ sourceDir: join(root, "src"), outDir: join(root, "out") });
};
const refused = async (assets: object) =>
  (await compile(pack(assets))).errors.map((item) => `${item.rule} ${item.code} ${item.path}`);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pack-talk-"));
  write("src/img/well.png", pngOf({ width: 32, height: 18, colour: 2, depth: 8 }));
  write("src/img/mouths.png", pngOf({ width: 64, height: 8, colour: 6, depth: 8 }));
  write("src/vo/line.wav", wav());
  write("src/vo/line.mouth.json", mapOf(wav()));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("compiling a talking picture", () => {
  it("carries who speaks when, the map and the place, and none of the words", async () => {
    const result = await compile();
    expect(result.errors).toEqual([]);
    const text = readFileSync(join(root, "out/base/manifest.json"), "utf8");
    expect(text).not.toMatch(/winter|He says/);
    const { assets } = runtimePackSchema.parse(JSON.parse(text));
    expect(assets.line).toEqual({
      type: "atomic",
      kind: "voice",
      file: "media/base/vo/line.wav",
      mouth_map: "media/base/vo/line.mouth.json",
      parts: [
        { who: "narrator", startMs: 0, endMs: 1000 },
        { who: "tomas", startMs: 1000, endMs: 2000 },
      ],
    });
    expect(assets.well).toMatchObject({ talks: { tomas: place } });
    expect(assets["tomas.mouths"]).toMatchObject({ frames: 8 });
    expect(existsSync(join(root, "out/base/media/base/vo/line.mouth.json"))).toBe(true);
  });

  it("refuses a map of another recording, one that is not a map, and a missing one", async () => {
    const wrong = ["TK-2 talk-map assets.line.mouth_map"];
    write("src/vo/line.mouth.json", mapOf(Buffer.from("another")));
    expect(await refused({})).toEqual(wrong);
    write("src/vo/line.mouth.json", "{}");
    expect(await refused({})).toEqual(wrong);
    expect(await refused({ line: { ...voice, mouth_map: "vo/none.json" } })).toEqual(wrong);
  });

  it("refuses parts that overlap, that run past the recording, or that name nobody", async () => {
    const parts = (...times: [string, number?, number?][]) => ({
      line: {
        ...voice,
        parts: times.map(([who, startMs, endMs]) => ({ who, words: "a", startMs, endMs })),
      },
    });
    const wrong = "TK-1 talk-parts assets.line.parts";
    expect(await refused(parts(["narrator", 0, 1200], ["tomas", 1000, 2000]))).toEqual([wrong]);
    expect(await refused(parts(["narrator", 0], ["tomas", 1000, 2000]))).toEqual([wrong]);
    expect(await refused(parts(["narrator", 0, 1000], ["tomas", 1000, 3000]))).toEqual([
      "TK-2 talk-parts assets.line.parts",
    ]);
    expect(await refused(parts(["ghost"]))).toEqual([`${wrong}.0`]);
    // Parts with no times are waiting for them, which is no error.
    expect(await refused(parts(["narrator"], ["tomas"]))).toEqual([]);
  });

  it("refuses a mouth of nobody, one with no mouth set, and one lost in a stack", async () => {
    const well = (talks: object, more: object = {}) => ({
      well: { type: "atomic", kind: "image", file: "img/well.png", talks, ...more },
    });
    const wrong = "TK-3 talk-place assets.well.talks.tomas";
    expect(await refused(well({ ghost: place }))).toEqual([
      "TK-3 talk-place assets.well.talks.ghost",
    ]);
    expect(await refused(well({ tomas: { ...place, mouths: "line" } }))).toEqual([wrong]);
    expect(await refused(well({ tomas: { ...place, image: 1 } }))).toEqual([wrong]);
    // A place somebody has yet to look at may be without its image or its mouths.
    const { mouths: _, ...bare } = place;
    expect(await refused(well({ tomas: { ...bare, check: true } }))).toEqual([]);
    const named = (file: string, travel: number) => ({ name: file, file, travel });
    const clear = pngOf({
      width: 32,
      height: 18,
      colour: 6,
      depth: 8,
      alpha: (x) => (x < 5 ? 0 : 255),
    });
    write("src/img/near.png", clear);
    const stack = [
      named("img/well.png", 0),
      named("img/near.png", 0.1),
      named("img/near.png", 0.2),
    ];
    expect(await refused(well({ tomas: place }, { stack }))).toEqual([wrong]);
    expect(await refused(well({ tomas: { ...place, image: 3 } }, { stack }))).toEqual([wrong]);
    expect(await refused(well({ tomas: { ...place, image: 2 } }, { stack }))).toEqual([]);
  });

  it("keeps each field to its own kind", () => {
    for (const more of [
      { kind: "music", parts: voice.parts },
      { kind: "image", mouth_map: "a.json" },
      { kind: "image", frames: 8 },
      { kind: "voice", talks: { tomas: place } },
    ]) {
      expect(sourceAtomicSchema.safeParse({ type: "atomic", ...more }).success).toBe(false);
    }
  });
});

describe("what belongs to a file goes with the file", () => {
  it("drops the map and the times of a recording, and keeps who says what", () => {
    const entry: Record<string, unknown> = structuredClone(voice);
    dropFileData(entry);
    expect(entry).toMatchObject({
      rejects: ["vo/line.mouth.json"],
      parts: [
        { who: "narrator", words: "He says," },
        { who: "tomas", words: "winter.", spoken: "w-winter." },
      ],
    });
    expect(JSON.stringify(entry)).not.toMatch(/startMs|endMs|mouth_map/);
  });

  it("keeps each mouth's place on another picture, closed until somebody looks", () => {
    const talks = { tomas: { ...place, image: 1 } };
    const stack = [{ file: "a.png" }];
    const other: Record<string, unknown> = structuredClone({ talks, stack });
    dropFileData(other);
    expect(other).toEqual({ talks: { tomas: { ...place, check: true } }, rejects: ["a.png"] });
    // The painting is the same without its stack, so the place is still right.
    const flat: Record<string, unknown> = structuredClone({ talks, stack });
    dropStack(flat);
    expect(flat.talks).toEqual({ tomas: place });
    checkTalks(flat);
    expect(flat.talks).toEqual({ tomas: { ...place, check: true } });
  });
});

describe("who speaks when", () => {
  it("goes by the parts, and by the whole recording where there is one", () => {
    const parts = voice.parts.map(({ who, startMs, endMs }) => ({ who, startMs, endMs }));
    expect(speaksAt(parts, "tomas", 500)).toBe(false);
    expect(speaksAt(parts, "tomas", 1000)).toBe(true);
    expect(speaksAt(parts, "tomas", 2000)).toBe(false);
    expect(speaksAt(undefined, "tomas", 500)).toBe(true);
    expect(saidBy([{ who: "tomas" }], "tomas")).toBe("all");
    expect(saidBy([{ who: "narrator" }], "tomas")).toBe("none");
    expect(saidBy([{ who: "narrator" }, { who: "tomas" }], "tomas")).toBe("untimed");
    expect(speaksAt([{ who: "narrator" }, { who: "tomas" }], "tomas", 0)).toBe(false);
  });
});
