// Making a piece outside ArtDesign (#1301): what may go with a prompt, and what is kept of what comes
// back. Every file here is made by the test; nothing asks a provider.
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tone } from "../fixtures-wav.ts";
import { adopt, flatten } from "./adopt.ts";
import { approveAsset } from "./approve.ts";
import { addCandidate, candidates, PICTURE_MAX_BYTES } from "./candidates.ts";
import { compileOpenPack } from "./compile.ts";
import { licenceOf } from "./licence.ts";
import { rememberLookOnly } from "./look-only.ts";
import {
  type Ask,
  bringTake,
  clearOldResults,
  offered,
  pasteTakes,
  readPrompt,
  resultsOf,
  startRun,
} from "./making.ts";
import { openWorkspace } from "./packs.ts";
import { releaseSnapshot } from "./review.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let painting: Buffer;
let near: Buffer;
let small: Buffer;

/** A picture with a lighter lower half, or with nothing above it. */
const paint = async (width: number, height: number, colour: string, half = false) => {
  const lower = { width, height: height / 2, channels: 4 as const, background: colour };
  const background = half ? "#00000000" : "#223";
  const whole = { create: { width, height, channels: 4 as const, background } };
  return getSharp(
    undefined,
    undefined,
  )(whole)
    .composite([{ input: { create: lower }, gravity: "south" }])
    .png()
    .toBuffer();
};
const wav = (ms = 1500) => Buffer.from(tone({ ms }));

const PACK = "ruined-keep";
const file = () => join(packs.storyDir, "pack.json");
const read = () => JSON.parse(readFileSync(file(), "utf8"));
const change = (edit: (pack: ReturnType<typeof read>) => void) => {
  const pack = read();
  edit(pack);
  writeFileSync(file(), JSON.stringify(pack, null, 2));
};
const clipFor = async (track: string) => {
  const { openBeat } = await import("./beat-facts.ts");
  const open = await openBeat(packs.config, PACK, "road");
  const found = open.clips.find((item) => item.clip.track === track);
  if (!found) throw new Error(`no ${track}`);
  return found.clip.id;
};

beforeEach(async () => {
  packs = makeTestPacks();
  painting = await paint(1920, 1080, "#345");
  near = await paint(1920, 1080, "#a52", true);
  small = await paint(800, 450, "#753");
  mkdirSync(join(packs.storyDir, "img"), { recursive: true });
  writeFileSync(join(packs.storyDir, "img/keep.png"), painting);
  change((pack) => {
    pack.assets["keep-bg"].status = "draft";
    pack.assets.wind = { type: "atomic", kind: "ambient" };
    pack.assets.road = {
      type: "timeline",
      durationMs: 5000,
      clips: [
        { id: "p1", track: "picture", ref: "keep-bg", startMs: 0, durationMs: 5000 },
        { id: "a1", track: "ambience", ref: "wind", startMs: 0, durationMs: 5000 },
      ],
    };
    pack.beats = [
      {
        id: "road",
        beat: "chapter.start",
        scope: {},
        pool: { refs: ["road"] },
        context: "The road is empty.",
      },
    ];
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});

const ask = async (more: Partial<Ask> = {}): Promise<Ask> => ({
  pack: PACK,
  beat: "road",
  clip: await clipFor("picture"),
  where: "t3",
  want: "The road at dusk",
  files: [],
  ...more,
});
const start = async (more: Partial<Ask> = {}) => {
  const { run, prompt } = await startRun(packs.root, packs.config, await ask(more));
  const folder = resultsOf(packs.root, run);
  const put = (name: string, bytes: Buffer) => writeFileSync(join(folder, name), bytes);
  return { run, prompt, folder, put };
};
const block = (run: string, clip: string, takes: object[], more: object = {}) =>
  JSON.stringify({ artdesignTakes: 1, run, pack: PACK, beat: "road", clip, takes, ...more });
const by = { model: "claude-opus-5-6", note: "First try" };
const paste = (text: string, beat = "road", pack = PACK) =>
  pasteTakes(packs.root, packs.config, { pack, beat, text });
const target = { pack: "ruined-keep", row: "assets:keep-bg" };
const kept = () => candidates(packs.root, target);

describe("the prompt", () => {
  it("says what the skill needs for T3, and only words for a web page", async () => {
    const { run, prompt, folder } = await start();
    expect(prompt).toMatch(/^\/beat-make\n/);
    expect(prompt).toContain(`Run: ${run}`);
    expect(prompt).toContain(folder.split("/").slice(-2).join("/"));
    expect(prompt).toContain("What happens: The road is empty.");
    expect(prompt).toContain("Make: The road at dusk");
    const hand = await start({ where: "hand" });
    expect(hand.prompt).toMatch(/^The road at dusk\n/);
    for (const word of ["/beat-make", "Run:", "Results folder", hand.run])
      expect(hand.prompt).not.toContain(word);
  });

  it("can be read without starting anything", async () => {
    expect(await readPrompt(packs.root, packs.config, await ask())).toContain("The road at dusk");
    expect(existsSync(join(packs.root, "making"))).toBe(false);
  });

  it("asks for a stack only with the painting it is cut from", async () => {
    const stack = [{ name: "Sky" }, { name: "Road" }, { name: "Trees" }];
    await expect(start({ stack })).rejects.toMatchObject({ code: "GF_LICENCE" });
    const { prompt, folder } = await start({ stack, files: ["piece:assets:keep-bg"] });
    expect(prompt).toContain("1. Sky (the back)");
    expect(readFileSync(join(folder, "given/1.png"))).toEqual(painting);
  });
});

describe("what may go with a prompt", () => {
  const sidecar = (licenses: string[]) =>
    writeFileSync(
      join(packs.storyDir, "gamefoundry.json"),
      JSON.stringify({
        version: 1,
        tags: { "keep-bg": { tags: [], source: { name: "x", licenses } } },
      }),
    );
  const only = async () => {
    const [item] = await offered(packs.root, packs.config, {
      pack: PACK,
      beat: "road",
      clip: await clipFor("picture"),
      stack: false,
    });
    return item;
  };

  it("leaves a picture nobody recorded a source for to the author", async () => {
    expect(await only()).toMatchObject({ may: true, ticked: false });
  });
  it("ticks a free one, and refuses a copyrighted one on the page and on the server", async () => {
    sidecar(["CC0"]);
    expect(await only()).toMatchObject({ may: true, ticked: true });
    sidecar(["CC-BY 4.0"]);
    expect(await only()).toMatchObject({ may: false, ticked: false });
    await expect(start({ files: ["piece:assets:keep-bg"] })).rejects.toMatchObject({
      code: "GF_LICENCE",
      message: expect.stringContaining("CC-BY 4.0"),
    });
    expect(readdirSync(packs.root)).not.toContain("making");
  });
  it("reads the credit kept beside a take, and takes a damaged record for a no", async () => {
    const licensed = async (credit: object) => {
      const take = await addCandidate(packs.root, target, "x.png", null, small, null, {
        credit: credit as never,
      });
      await adopt(packs.root, packs.config, target, take.id, read().assets["keep-bg"], false);
      return licenceOf(await openWorkspace(packs.config, PACK), "assets:keep-bg");
    };
    expect(await licensed({ licenses: ["Public domain"] })).toMatchObject({ ticked: true });
    expect(await licensed({ licenses: ["GPL 3.0", "CC-BY-SA 3.0"] })).toMatchObject({ may: false });
    const folder = join(packs.storyDir, read().assets["keep-bg"].file, "..");
    writeFileSync(join(folder, "source.json"), "{");
    expect(
      await licenceOf(await openWorkspace(packs.config, PACK), "assets:keep-bg"),
    ).toMatchObject({ may: false });
  });
});

describe("a pasted block", () => {
  it("keeps the good takes, says why the others are refused, and leaves the pack alone", async () => {
    const before = readFileSync(file());
    const { run, folder, put } = await start();
    const clip = await clipFor("picture");
    put("good.png", painting);
    put("small.png", small);
    put("words.txt", Buffer.from("not a picture at all, only words"));
    put("sound.wav", wav());
    put("huge.png", Buffer.alloc(PICTURE_MAX_BYTES + 1));
    writeFileSync(join(packs.root, "secret.png"), painting);
    symlinkSync(join(packs.root, "secret.png"), join(folder, "link.png"));
    linkSync(join(packs.root, "secret.png"), join(folder, "hard.png"));
    symlinkSync(packs.root, join(folder, "dir"));
    const names = [
      "good.png",
      "small.png",
      "words.txt",
      "sound.wav",
      "huge.png",
      "link.png",
      "hard.png",
      "dir/secret.png",
      "../../secret.png",
      "/etc/hosts",
      "gone.png",
    ];
    const results = await paste(
      block(
        run,
        clip,
        names.map((name) => ({ file: name, ...by })),
      ),
    );
    expect(results.map((item) => item.why ?? item.take?.width)).toEqual([
      1920,
      800,
      expect.stringContaining("neither a picture nor a sound"),
      expect.stringContaining("is a sound, and this piece is a picture"),
      expect.stringContaining("The most is 16 MB"),
      expect.stringContaining("is a link"),
      expect.stringContaining("is a link"),
      expect.stringContaining("is a link"),
      expect.stringContaining("outside the results folder"),
      expect.stringContaining("outside the results folder"),
      expect.stringContaining("not in the results folder"),
    ]);
    expect(await kept()).toHaveLength(2);
    expect(readFileSync(file())).toEqual(before);
  });

  it("adds nothing when it is pasted again", async () => {
    const { run, put } = await start();
    put("a.png", painting);
    const text = block(run, await clipFor("picture"), [{ file: "a.png", ...by }]);
    expect((await paste(text))[0]?.take).toBeTruthy();
    expect(await paste(text)).toEqual([expect.objectContaining({ again: true })]);
    expect(await kept()).toHaveLength(1);
  });

  it("says which beat it is for, and refuses a piece nobody asked for", async () => {
    const { run, put } = await start();
    put("a.png", painting);
    const clip = await clipFor("picture");
    const text = block(run, clip, [{ file: "a.png", ...by }]);
    change((pack) => {
      pack.beats.push({ ...pack.beats[0], id: "other", beat: "day.dawn" });
    });
    await expect(paste(text, "other")).rejects.toThrow(/Open that beat and paste it there/);
    await expect(
      paste(block(run, clip, [{ file: "a.png", ...by }], { beat: "other" })),
    ).rejects.toThrow(/its prompt was for/);
    await expect(paste(text.replace(run, "a".repeat(20)))).rejects.toThrow(/no record/);
    const [wrong] = await paste(block(run, await clipFor("ambience"), [{ file: "a.png", ...by }]));
    expect(wrong?.why).toMatch(/not a piece this prompt asked for/);
    change((pack) => {
      pack.assets["other-bg"] = { ...pack.assets["keep-bg"] };
      pack.assets.road.clips[0].ref = "other-bg";
    });
    expect((await paste(text))[0]?.why).toMatch(/no longer|has no place/);
    expect(await kept()).toHaveLength(0);
  });

  it("refuses a picture from the reference library", async () => {
    await rememberLookOnly(packs.root, "library:1", small);
    const { run, put } = await start();
    put("a.png", small);
    const [result] = await paste(block(run, await clipFor("picture"), [{ file: "a.png", ...by }]));
    expect(result?.why).toBeTruthy();
    expect(await kept()).toHaveLength(0);
  });

  it("takes a sound for a sound", async () => {
    const clip = await clipFor("ambience");
    const { run, put } = await start({ clip });
    put("wind.wav", wav());
    const [result] = await paste(block(run, clip, [{ file: "wind.wav", ...by }]));
    expect(result?.take).toMatchObject({ sound: "wav", made: { run, where: "t3", ...by } });
  });
});

describe("a stack", () => {
  const names = [{ name: "Sky" }, { name: "Road" }, { name: "Trees" }];
  const files = [
    { name: "Sky", file: "1.png", travel: 0.02 },
    { name: "Road", file: "2.png", travel: 0.1 },
    { name: "Trees", file: "3.png", travel: 0.2 },
  ];
  const made = async () => {
    const started = await start({ stack: names, files: ["piece:assets:keep-bg"] });
    started.put("1.png", painting);
    started.put("2.png", near);
    started.put("3.png", near);
    return started;
  };
  const entry = () => read().assets["keep-bg"];

  it("goes into the pack whole, keeps its painting, and comes off again", async () => {
    const { run } = await made();
    const clip = await clipFor("picture");
    const [result] = await paste(block(run, clip, [{ files, ...by }]));
    const take = result?.take;
    if (!take) throw new Error(result?.why);
    expect(take.stack).toHaveLength(3);
    const first = entry();
    await adopt(packs.root, packs.config, target, take.id, first, false);
    expect(entry()).toMatchObject({
      file: "img/keep.png",
      status: "draft",
      stack: [
        { name: "Sky", travel: 0.02 },
        { name: "Road", travel: 0.1 },
        { name: "Trees", travel: 0.2 },
      ],
    });
    // The wind is still missing, and that is all the compiler has to say.
    const { errors } = await compileOpenPack(packs.config, PACK);
    expect(errors.map((issue) => issue.path)).toEqual(["assets.wind.file"]);
    await expect(adopt(packs.root, packs.config, target, take.id, entry(), false)).rejects.toThrow(
      /already in use/,
    );
    const images = entry().stack.map((layer: { file: string }) => layer.file);
    await flatten(packs.config, target, entry(), false);
    expect(entry().stack).toBeUndefined();
    expect(entry().file).toBe("img/keep.png");
    expect(entry().rejects).toEqual(images);
    for (const image of images) expect(existsSync(join(packs.storyDir, image))).toBe(true);
  });

  it("is refused on another painting than the one it was cut from", async () => {
    const { run } = await made();
    const [result] = await paste(block(run, await clipFor("picture"), [{ files, ...by }]));
    writeFileSync(join(packs.storyDir, "img/keep.png"), small);
    const before = readFileSync(file());
    await expect(
      adopt(packs.root, packs.config, target, result?.take?.id ?? "", entry(), false),
    ).rejects.toThrow(/painting changed/);
    expect(readFileSync(file())).toEqual(before);
  });

  it("is refused when an image has the wrong size, hides the others or lets the back show through", async () => {
    const { run, put } = await made();
    put("flat.png", painting);
    put("small.png", small);
    const clip = await clipFor("picture");
    const swap = (at: number, name: string) =>
      files.map((item, i) => (i === at ? { ...item, file: name } : item));
    const results = await paste(
      block(run, clip, [
        { files: swap(1, "flat.png"), ...by },
        { files: swap(0, "small.png"), ...by },
        { files: swap(0, "2.png"), ...by },
        { files: files.map((item) => ({ ...item, travel: 0.5 })), ...by },
      ]),
    );
    expect(results.map((item) => item.why)).toEqual([
      expect.stringContaining("no transparent part"),
      expect.stringContaining("800 × 450"),
      expect.stringContaining("nothing may show through"),
      expect.stringContaining("past its spare"),
    ]);
  });

  it("is approved with exactly the images that were seen", async () => {
    const { run } = await made();
    const [result] = await paste(block(run, await clipFor("picture"), [{ files, ...by }]));
    await adopt(packs.root, packs.config, target, result?.take?.id ?? "", entry(), false);
    const seen = (await releaseSnapshot(await openWorkspace(packs.config, PACK))).revisions[
      target.row
    ];
    const layer = join(packs.storyDir, entry().stack[2].file);
    const before = readFileSync(layer);
    writeFileSync(layer, small);
    await expect(approveAsset(packs.config, PACK, target.row, "final", seen)).rejects.toMatchObject(
      { code: "GF_APPROVE_CONFIRM" },
    );
    writeFileSync(layer, before);
    await approveAsset(packs.config, PACK, target.row, "final", seen);
    expect(entry().status).toBe("final");
  });

  it("gets one image made again, and the others keep their bytes", async () => {
    const first = await made();
    const clip = await clipFor("picture");
    const [whole] = await paste(block(first.run, clip, [{ files, ...by }]));
    await adopt(packs.root, packs.config, target, whole?.take?.id ?? "", entry(), false);
    const bytes = () =>
      entry().stack.map((layer: { file: string }) =>
        readFileSync(join(packs.storyDir, layer.file)),
      );
    const before = bytes();
    const goes = await offered(packs.root, packs.config, {
      pack: PACK,
      beat: "road",
      clip,
      stack: false,
      again: true,
    });
    expect(goes.map(({ key }) => key)).toEqual([
      "piece:assets:keep-bg",
      "layer:0",
      "layer:1",
      "layer:2",
    ]);
    const { run, prompt, put } = await start({ again: "Trees", files: goes.map(({ key }) => key) });
    expect(prompt).toContain("Make only image 3, “Trees”, again");
    const other = await paint(1920, 1080, "#040", true);
    put("t.png", other);
    const [take, wrong, all] = await paste(
      block(run, clip, [
        { image: { name: "Trees", file: "t.png" }, ...by },
        { image: { name: "Road", file: "t.png" }, ...by },
        { image: { name: "Trees", file: "given/1.png" }, ...by },
      ]),
    );
    expect(wrong?.why).toMatch(/asked for “Trees”, not “Road”/);
    expect(all?.why).toMatch(/no transparent part/);
    await adopt(packs.root, packs.config, target, take?.take?.id ?? "", entry(), false);
    const after = bytes();
    expect(after[0].equals(before[0]) && after[1].equals(before[1])).toBe(true);
    expect(after[2].equals(other)).toBe(true);
    expect(entry().stack.map(({ travel }: { travel: number }) => travel)).toEqual([0.02, 0.1, 0.2]);
    // By hand works the same way, and only for an image the stack has.
    const form = {
      pack: PACK,
      beat: "road",
      clip,
      file: new File([new Uint8Array(near)], "n.png"),
    };
    const hand = await bringTake(packs.root, packs.config, { ...form, layer: "Road" });
    expect(hand.stack).toHaveLength(3);
    await expect(bringTake(packs.root, packs.config, { ...form, layer: "Moon" })).rejects.toThrow(
      /no stack with an image called “Moon”/,
    );
    await expect(start({ again: "Moon", files: [] })).rejects.toThrow();
  });

  it("keeps its ground and what stands on it, from the paste to the pack and with one image made again", async () => {
    const ground = { top: 0.4, far: 0.02, near: 0.2 };
    const rooted = [
      { name: "Sky", file: "1.png", travel: 0.02 },
      { name: "Road", file: "2.png", ground },
      { name: "Trees", file: "3.png", foot: 0.7 },
    ];
    const { run } = await made();
    const clip = await clipFor("picture");
    const [sliding, footless, take] = await paste(
      block(run, clip, [
        { files: rooted.map((one, at) => (at === 2 ? { ...one, travel: 0.3 } : one)), ...by },
        { files: rooted.map(({ ground: _, ...one }) => one), ...by },
        { files: rooted, ...by },
      ]),
    );
    expect(sliding?.why).toMatch(/"Trees" travels 0.3, and the ground takes it 0.11/);
    expect(footless?.why).toMatch(/no image of the stack is the ground/);
    await adopt(packs.root, packs.config, target, take?.take?.id ?? "", entry(), false);
    const written = [
      { name: "Sky", file: expect.any(String), travel: 0.02 },
      { name: "Road", file: expect.any(String), ground },
      { name: "Trees", file: expect.any(String), foot: 0.7 },
    ];
    expect(entry().stack).toEqual(written);
    const { errors } = await compileOpenPack(packs.config, PACK);
    expect(errors.map((issue) => issue.path)).toEqual(["assets.wind.file"]);

    // Approved with this ground, and not with another.
    const seen = async () =>
      (await releaseSnapshot(await openWorkspace(packs.config, PACK))).revisions[target.row];
    const before = await seen();
    const pack = read();
    pack.assets["keep-bg"].stack[1].ground = { ...ground, near: 0.1 };
    writeFileSync(file(), JSON.stringify(pack));
    expect(await seen()).not.toBe(before);
    pack.assets["keep-bg"].stack[1].ground = ground;
    writeFileSync(file(), JSON.stringify(pack));

    const hand = await bringTake(packs.root, packs.config, {
      pack: PACK,
      beat: "road",
      clip,
      file: new File([new Uint8Array(await paint(1920, 1080, "#040", true))], "n.png"),
      layer: "Trees",
    });
    const old = entry().stack.map((layer: { file: string }) => layer.file);
    const { rows } = await openWorkspace(packs.config, PACK);
    const now = rows.find((row) => row.key === target.row)?.value;
    await adopt(packs.root, packs.config, target, hand.id, now, false);
    expect(entry().stack).toEqual(written);
    expect(entry().stack[2].file).not.toBe(old[2]);
  });

  it("can be brought in by hand, one file for each image", async () => {
    const clip = await clipFor("picture");
    const image = (bytes: Buffer) => new File([new Uint8Array(bytes)], "same name.png");
    const form = {
      pack: PACK,
      beat: "road",
      clip,
      names: JSON.stringify(["Sky", "Road", "Trees"]),
      "layer-0": image(painting),
      "layer-1": image(near),
      "layer-2": image(near),
    };
    const take = await bringTake(packs.root, packs.config, form);
    expect(take).toMatchObject({ made: { where: "hand" }, stack: [{}, {}, {}] });
    await adopt(packs.root, packs.config, target, take.id, entry(), false);
    expect(entry().stack).toHaveLength(3);
    await expect(
      bringTake(packs.root, packs.config, { ...form, names: '["A","A","B"]' }),
    ).rejects.toThrow(/its own name/);
  });
});

it("keeps a picture saved from a web page as a take with its prompt", async () => {
  const { run, prompt } = await start({ where: "hand" });
  const take = await bringTake(packs.root, packs.config, {
    pack: PACK,
    beat: "road",
    clip: await clipFor("picture"),
    run,
    file: new File([new Uint8Array(small)], "saved.png"),
  });
  expect(take).toMatchObject({ source: "saved.png", width: 800, made: { run, prompt } });
});

it("makes a piece no beat plays, without the words of a beat", async () => {
  const alone = { pack: PACK, beat: "piece:keep-bg", clip: "piece" };
  const { prompt, run } = await startRun(
    packs.root,
    packs.config,
    await ask({ ...alone, files: [] }),
  );
  expect(prompt).toContain("Beat: piece:keep-bg");
  const text = JSON.stringify({ artdesignTakes: 1, run, pack: PACK, beat: alone.beat, takes: [] });
  await expect(paste(text, "road")).rejects.toThrow();
  const take = await bringTake(packs.root, packs.config, {
    ...alone,
    file: new File([new Uint8Array(small)], "saved.png"),
  });
  expect(take).toMatchObject({ row: "assets:keep-bg", made: { where: "hand" } });
  await expect(
    bringTake(packs.root, packs.config, {
      ...alone,
      beat: "piece:nobody",
      file: new File([], "x"),
    }),
  ).rejects.toMatchObject({ code: expect.stringMatching(/^GF_/) });
});

it("clears old results only when everything in them was pasted", async () => {
  const clip = await clipFor("picture");
  const done = await start();
  done.put("a.png", painting);
  await paste(block(done.run, clip, [{ file: "a.png", ...by }]));
  const waiting = await start();
  waiting.put("a.png", painting);
  const paid = await start({ clip: await clipFor("ambience") });
  paid.put("music-1.wav", wav());
  const empty = await start();
  utimesSync(empty.folder, 0, 0);
  expect(await clearOldResults(packs.root)).toEqual([]);
  expect(existsSync(done.folder)).toBe(true);
  const later = Date.now() + 31 * 24 * 60 * 60 * 1000;
  const left = await clearOldResults(packs.root, later);
  expect(left.map((item) => item.folder).sort()).toEqual([waiting.folder, paid.folder].sort());
  expect([done, waiting, paid, empty].map(({ folder }) => existsSync(folder))).toEqual([
    false,
    true,
    true,
    false,
  ]);
});

describe("a mask", () => {
  const mask = { pack: PACK, row: "assets:lake" };
  const masks = () => candidates(packs.root, mask);
  beforeEach(() =>
    change((pack) => {
      pack.assets.lake = { type: "atomic", kind: "image", mask_of: "keep-bg" };
      pack.assets.road.clips.push({
        id: "w1",
        track: "visual",
        kind: "water",
        picture: "p1",
        mask: "lake",
        strength: 1,
        speed: 1,
      });
    }),
  );
  const water = (more: Partial<Ask> = {}) =>
    start({
      clip: "w1",
      part: "mask",
      want: "The lake, and not the shore",
      files: ["piece:assets:keep-bg"],
      ...more,
    });
  const use = async (id: string) => {
    const { value } = (await openWorkspace(packs.config, PACK)).rows.find(
      (row) => row.key === mask.row,
    ) ?? { value: undefined };
    return adopt(packs.root, packs.config, mask, id, value, false);
  };

  it("is asked for with its painting, and says what a mask is", async () => {
    await expect(water({ files: [] })).rejects.toThrow(/drawn on “.*”, so it has to go/);
    const { prompt, folder } = await water();
    expect(prompt).toContain("Clip: w1 (mask, Water, its mask)");
    expect(prompt).toContain("The lake, and not the shore");
    expect(prompt).toContain("white where the effect shows");
    expect(readFileSync(join(folder, "given/1.png"))).toEqual(painting);
    const list = await offered(packs.root, packs.config, {
      pack: PACK,
      beat: "road",
      clip: "w1",
      stack: false,
      part: "mask",
    });
    expect(list.map(({ key, needed }) => [key, needed])).toEqual([["piece:assets:keep-bg", true]]);
  });

  it("is refused in another size than its painting, pasted or brought in", async () => {
    const { run, put } = await water();
    put("small.png", small);
    put("lake.png", near);
    const results = await paste(
      block(run, "w1", [
        { ...by, file: "small.png" },
        { ...by, file: "lake.png" },
      ]),
    );
    expect(results[0]?.why).toMatch(/800 × 450, and its painting is 1920 × 1080/);
    expect(results[1]?.take?.made?.painting).toBeDefined();
    expect((await masks()).length).toBe(1);
    await expect(
      bringTake(packs.root, packs.config, {
        pack: PACK,
        beat: "road",
        clip: "w1",
        part: "mask",
        file: new File([new Uint8Array(small)], "small.png"),
      }),
    ).rejects.toThrow(/same size/);
  });

  it("goes into the pack as a draft, and the present one goes with the next prompt", async () => {
    const take = await bringTake(packs.root, packs.config, {
      pack: PACK,
      beat: "road",
      clip: "w1",
      part: "mask",
      file: new File([new Uint8Array(near)], "lake.png"),
    });
    await use(take.id);
    expect(read().assets.lake).toMatchObject({ mask_of: "keep-bg", status: "draft" });
    const { prompt } = await water({ files: ["piece:assets:keep-bg", "piece:assets:lake"] });
    expect(prompt).toContain("The mask it has now");
  });

  it("cannot be used once its painting is another one, also of the same size", async () => {
    const take = await bringTake(packs.root, packs.config, {
      pack: PACK,
      beat: "road",
      clip: "w1",
      part: "mask",
      file: new File([new Uint8Array(near)], "lake.png"),
    });
    writeFileSync(join(packs.storyDir, "img/keep.png"), await paint(1920, 1080, "#654"));
    await expect(use(take.id)).rejects.toThrow(/painting changed after this mask/);
    expect(read().assets.lake.file).toBeUndefined();
  });
});
