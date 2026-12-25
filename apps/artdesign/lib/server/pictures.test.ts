// The folders of pictures made by hand (#1301). Every folder and picture here is made by the test, in a
// folder of its own; the author's real one is never touched.
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCandidate, candidates } from "./candidates.ts";
import { clearOldResults } from "./making.ts";
import {
  choosePictures,
  linkPictures,
  lookForPictures,
  pictureFolders,
  unlinkPictures,
  writeMissing,
  writePictures,
} from "./pictures.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const PACK = "ruined-keep";
const KEEP = "assets:keep-bg";
const GATE = "assets:gate";
// biome-ignore lint/suspicious/noExplicitAny: a pack file, edited freely.
type PackJson = Record<string, any>;
let packs: TestPacks;
let mine: string;
let blue: Buffer;
let red: Buffer;

const paint = (background: string) =>
  getSharp(
    undefined,
    undefined,
  )({ create: { width: 640, height: 360, channels: 3, background } })
    .composite([{ input: { create: { width: 90, height: 90, channels: 3, background: "#fff" } } }])
    .png()
    .toBuffer();
const root = () => join(packs.root, "work");
/** Past the moment a file may still be written in. */
const later = () => Date.now() + 10_000;
const look = (rows = [KEEP, GATE], now = later) => lookForPictures(root(), PACK, rows, now);
const put = (path: string, bytes: Buffer | string) => {
  mkdirSync(dirname(join(mine, path)), { recursive: true });
  writeFileSync(join(mine, path), bytes);
};
/** Every file in the pictures folder with what is in it. */
const tree = (dir = mine, at = ""): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = at ? `${at}/${entry.name}` : entry.name;
      return entry.isDirectory()
        ? [[`${path}/`, ""], ...Object.entries(tree(join(dir, entry.name), path))]
        : [[path, readFileSync(join(dir, entry.name), "base64")]];
    }),
  );
const ask = (more: object = {}) => ({
  pack: PACK,
  beat: "road",
  clip: "p1",
  want: "The keep at dusk.",
  moods: false,
  files: [] as string[],
  ...more,
});
const write = (more: object = {}) => writePictures(root(), packs.config, ask(more));
const change = (edit: (pack: PackJson) => void) => {
  const file = join(packs.storyDir, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  edit(pack);
  writeFileSync(file, JSON.stringify(pack));
};
/** The piece's folder, from the top of the pictures folder. */
const at = (path: string) => path.slice(mine.length + 1);

beforeEach(async () => {
  packs = makeTestPacks();
  mine = await realpath(mkdtempSync(join(tmpdir(), "pictures-")));
  [blue, red] = await Promise.all([paint("#345"), paint("#a52")]);
  packs.write("src/bloodtower-pack-ruined-keep/img/keep.png", blue);
  change((pack) => {
    pack.assets["keep-bg"].status = "draft";
    pack.assets.gate = { type: "atomic", kind: "image", prompt: "A broken gate." };
    pack.assets.moor = { type: "atomic", kind: "image" };
    pack.assets.road = {
      type: "timeline",
      durationMs: 5000,
      clips: [
        { id: "p1", track: "picture", ref: "keep-bg", startMs: 0, durationMs: 2500 },
        { id: "p2", track: "picture", ref: "gate", startMs: 2500, durationMs: 2500 },
      ],
    };
    pack.beats = [{ id: "road", beat: "chapter.start", scope: {}, pool: { refs: ["road"] } }];
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  await choosePictures(root(), packs.config, mine);
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
  rmSync(mine, { recursive: true, force: true });
});

describe("the pictures folder", () => {
  it("has to be a real folder, apart from the packs, ArtDesign's own files and any git repository", async () => {
    const choose = (path: string) => choosePictures(root(), packs.config, path);
    await expect(choose("work/pictures")).rejects.toThrow("whole path");
    await expect(choose(join(mine, "nothing"))).rejects.toThrow("There is no folder");
    put("a.txt", "a");
    await expect(choose(join(mine, "a.txt"))).rejects.toThrow("is not a folder");
    await expect(choose(packs.storyDir)).rejects.toThrow("apart from the packs");
    await expect(choose(packs.root)).rejects.toThrow("apart from the packs");
    mkdirSync(join(mine, "repo/.git"), { recursive: true });
    mkdirSync(join(mine, "repo/pictures"));
    await expect(choose(join(mine, "repo/pictures"))).rejects.toThrow("git repository");
    await expect(choose(mine)).rejects.toThrow("git repository");
    expect((await pictureFolders(root(), PACK)).folder).toBe(mine);
  });

  it("can move: another folder keeps whose each folder is", async () => {
    const { path } = await write();
    const moved = `${mine}-moved`;
    renameSync(mine, moved);
    try {
      await expect(pictureFolders(root(), PACK)).rejects.toThrow("is not there");
      await choosePictures(root(), packs.config, moved);
      expect((await pictureFolders(root(), PACK, KEEP)).piece).toEqual({
        path: join(moved, at(path)),
        gone: false,
      });
    } finally {
      renameSync(moved, mine);
    }
  });
});

describe("writing a folder", () => {
  it("writes the words, the pictures that go with them, and a place for what comes back", async () => {
    const done = await write({ files: [`piece:${KEEP}`] });
    expect(done).toMatchObject({
      prompt: "prompt.txt",
      attach: "attach",
      attached: 1,
      same: false,
    });
    expect(at(done.path).split("/")).toHaveLength(3);
    expect(at(done.path)).toMatch(/^ruined-keep\//);
    expect(readdirSync(done.path).sort()).toEqual(["attach", "prompt.txt", "results"]);
    const words = readFileSync(join(done.path, "prompt.txt"), "utf8");
    expect(words).toMatch(/^The keep at dusk\./);
    // Only the words to paste: no run, no path, nothing for T3.
    expect(words).not.toMatch(/beat-make|Run:|Results folder/);
    const [file = ""] = readdirSync(join(done.path, "attach"));
    expect(readFileSync(join(done.path, "attach", file)).equals(blue)).toBe(true);
  });

  it("writes nothing when nothing changed, and a new number beside the old when something did", async () => {
    const { path } = await write();
    const first = tree();
    expect(await write()).toMatchObject({ same: true, prompt: "prompt.txt" });
    expect(tree()).toEqual(first);
    expect(await write({ want: "The keep at night." })).toMatchObject({
      prompt: "prompt 2.txt",
      attach: "attach 2",
    });
    // Back to the first words is a new prompt too: the newest one is what counts.
    expect(await write()).toMatchObject({ prompt: "prompt 3.txt", same: false });
    expect(tree()).toMatchObject(first);
    expect(readdirSync(path)).toContain("prompt 3.txt");
  });

  it("never leaves a picture that may not go beside the newest prompt", async () => {
    const { path } = await write({ files: [`piece:${KEEP}`] });
    // The same words with no picture: a new number, with an empty folder.
    expect(await write()).toMatchObject({
      prompt: "prompt 2.txt",
      attach: "attach 2",
      attached: 0,
    });
    expect(readdirSync(join(path, "attach 2"))).toEqual([]);
    // Something put in by hand is not the set ArtDesign wrote.
    writeFileSync(join(path, "attach 2/mine.png"), red);
    expect(await write()).toMatchObject({ prompt: "prompt 3.txt", same: false });
    expect(readdirSync(join(path, "attach 2"))).toEqual(["mine.png"]);
  });

  it("refuses a picture whose licence does not allow it, and writes nothing", async () => {
    writeFileSync(
      join(packs.storyDir, "gamefoundry.json"),
      JSON.stringify({
        version: 1,
        tags: { "keep-bg": { tags: [], source: { name: "x", licenses: ["CC-BY 3.0"] } } },
      }),
    );
    const before = tree();
    await expect(write({ files: [`piece:${KEEP}`] })).rejects.toMatchObject({ code: "GF_LICENCE" });
    expect(tree()).toEqual(before);
  });

  it("takes the next number that is free for a prompt and for what goes with it", async () => {
    const { path } = await write();
    mkdirSync(join(path, "Attach 2"));
    expect(await write({ want: "Another." })).toMatchObject({
      prompt: "prompt 3.txt",
      attach: "attach 3",
    });
  });

  it("writes three prompts and three places for a picture by mood", async () => {
    const done = await write({ moods: true });
    expect([done.prompt, ...done.then]).toEqual([
      "1 watching.txt",
      "2 hungry.txt",
      "3 furious.txt",
    ]);
    expect(readdirSync(join(done.path, "results")).sort()).toEqual([
      "1 watching",
      "2 hungry",
      "3 furious",
    ]);
    expect(readFileSync(join(done.path, "2 hungry.txt"), "utf8")).toContain(
      "CHANGE ONLY THE LIGHT",
    );
    expect(await write({ moods: true })).toMatchObject({ same: true });
    expect(await write({ moods: true, want: "Other." })).toMatchObject({
      prompt: "1 watching 2.txt",
      attach: "attach 2",
    });
  });

  it("does not write into a folder it does not know, or beside it under another number", async () => {
    const { path } = await write();
    await unlinkPictures(root(), PACK, KEEP);
    const before = tree();
    await expect(write()).rejects.toThrow("already there");
    expect(tree()).toEqual(before);
    // In another spelling it is the same folder.
    const loud = join(dirname(path), path.split("/").pop()?.toUpperCase() ?? "");
    renameSync(path, loud);
    await expect(write()).rejects.toThrow("already there");
    expect((await pictureFolders(root(), PACK)).unlinked).toEqual([at(loud)]);
  });

  it("gives two pieces of one name a folder each", async () => {
    const names = (pack: PackJson) => {
      pack.assets["a.gate"] = { type: "atomic", kind: "image" };
      pack.assets["b.gate"] = { type: "atomic", kind: "image" };
      pack.assets.road.clips[0].ref = "a.gate";
      pack.assets.road.clips[1].ref = "b.gate";
    };
    change(names);
    const [a, b] = [await write(), await write({ clip: "p2" })];
    expect(a.path).not.toBe(b.path);
    if (a.name === b.name) expect(b.path).toBe(`${a.path} 2`);
  });

  it("will not follow a link out of the pictures folder", async () => {
    const away = mkdtempSync(join(tmpdir(), "away-"));
    try {
      symlinkSync(away, join(mine, PACK));
      await expect(write()).rejects.toThrow("not a folder of its own");
      expect(readdirSync(away)).toEqual([]);
    } finally {
      rmSync(away, { recursive: true });
    }
  });
});

describe("every missing picture", () => {
  const missing = (more: object = {}) =>
    writeMissing(root(), packs.config, { pack: PACK, typed: {}, sure: false, ...more });

  it("writes one folder for each, and says which it left", async () => {
    const done = await missing();
    // The keep has its picture. The moor has no words. Nothing is said of the base pack's pieces.
    expect(done.written.map(({ path }) => at(path).split("/")[0])).toEqual([PACK]);
    expect(done.left).toEqual([
      { name: expect.any(String), why: expect.stringContaining("written") },
    ]);
    expect(readFileSync(join(done.written[0]?.path ?? "", "prompt.txt"), "utf8")).toMatch(
      /^A broken gate\./,
    );
    const before = tree();
    expect(await missing()).toMatchObject({ written: [], had: 1 });
    expect(tree()).toEqual(before);
  });

  it("keeps to one beat, with the words as they are typed there", async () => {
    const done = await missing({ beat: "road", typed: { [GATE]: { want: "A gate of bone." } } });
    expect(done.written).toHaveLength(1);
    expect(done.left).toEqual([]);
    expect(readFileSync(join(done.written[0]?.path ?? "", "prompt.txt"), "utf8")).toContain("bone");
  });

  it("attaches a picture with no recorded source only when the author ticked it", async () => {
    const [plain] = (await missing({ beat: "road" })).written;
    expect(readdirSync(join(plain?.path ?? "", "attach"))).toEqual([]);
    expect(plain?.left).toHaveLength(1);
    await unlinkPictures(root(), PACK, GATE);
    rmSync(plain?.path ?? "", { recursive: true });
    const typed = { [GATE]: { ticks: { [`piece:${KEEP}`]: true } } };
    const [ticked] = (await missing({ beat: "road", typed })).written;
    expect(readdirSync(join(ticked?.path ?? "", "attach"))).toHaveLength(1);
    expect(ticked?.left).toEqual([]);
  });

  it("asks first when there are folders here that belong to no piece", async () => {
    put(`${PACK}/1 beats/1 arriving - open country/prompt.txt`, "By hand.");
    put(`${PACK}/_TO DO.md`, "- [ ] all of it");
    const before = tree();
    expect(await missing()).toEqual({
      written: [],
      had: 0,
      left: [],
      unlinked: [`${PACK}/1 beats/1 arriving - open country`],
    });
    expect(tree()).toEqual(before);
    expect((await missing({ sure: true })).written).toHaveLength(1);
    expect(tree()).toMatchObject(before);
  });
});

describe("what was saved", () => {
  it("is a take of the piece and the mood its folder is for, with nothing pasted", async () => {
    const { path } = await write({ moods: true });
    put(`${at(path)}/results/2 hungry/Gemini_Generated_Image.png`, blue);
    const before = tree();
    const { found, waiting, problems } = await look();
    expect({ waiting, problems }).toEqual({ waiting: 0, problems: [] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      row: KEEP,
      take: {
        row: KEEP,
        version: "hungry",
        source: "Gemini_Generated_Image.png",
        width: 640,
        made: { where: "hand" },
      },
    });
    expect(found[0]?.take.made?.prompt).toContain("CHANGE ONLY THE LIGHT");
    // The folder is as it was, and a second look adds nothing.
    expect(tree()).toEqual(before);
    expect((await look()).found).toEqual([]);
    expect(await candidates(root(), { pack: PACK, row: KEEP })).toHaveLength(1);
  });

  it("goes to the right piece when two folders hold the same name", async () => {
    const [keep, gate] = [await write(), await write({ clip: "p2" })];
    put(`${at(keep.path)}/results/image.png`, blue);
    put(`${at(gate.path)}/results/image.png`, red);
    const { found } = await look();
    expect(found.map(({ row }) => row).sort()).toEqual([GATE, KEEP]);
    expect(await candidates(root(), { pack: PACK, row: GATE })).toHaveLength(1);
    // Only the pieces asked about are looked at.
    put(`${at(gate.path)}/results/another.png`, blue);
    expect((await look([KEEP])).found).toEqual([]);
    expect((await look([GATE])).found).toHaveLength(1);
  });

  it("is left for the next look while it may still be written, synced or cut short", async () => {
    const { path } = await write();
    const file = `${at(path)}/results/a.png`;
    put(file, blue.subarray(0, blue.length - 40));
    expect(await look([KEEP], Date.now)).toMatchObject({ found: [], waiting: 1, problems: [] });
    // Long enough ago, and still not whole.
    const cut = await look();
    expect(cut.found).toEqual([]);
    expect(cut.problems[0]?.why).toContain("may not have arrived whole");
    expect(await candidates(root(), { pack: PACK, row: KEEP })).toEqual([]);
    put(file, "");
    expect(await look()).toMatchObject({ found: [], waiting: 1 });
    put(file, blue);
    expect((await look()).found).toHaveLength(1);
  });

  it("is one take however often the same picture is there", async () => {
    await addCandidate(root(), { pack: PACK, row: KEEP }, "by-hand.png", null, red);
    const { path } = await write();
    put(`${at(path)}/results/a.png`, blue);
    put(`${at(path)}/results/copy of a.png`, blue);
    put(`${at(path)}/results/brought in before.png`, red);
    const [one, two] = await Promise.all([look(), look()]);
    expect(one.found.length + two.found.length).toBe(1);
    expect(await candidates(root(), { pack: PACK, row: KEEP })).toHaveLength(2);
    // Unlinked and linked again, it is still there once.
    await unlinkPictures(root(), PACK, KEEP);
    await linkPictures(root(), packs.config, { ...ask(), path: at(path) });
    expect((await look()).found).toEqual([]);
  });

  it("takes the rest when a file goes away while it looks", async () => {
    const { path } = await write();
    put(`${at(path)}/results/a.png`, blue);
    put(`${at(path)}/results/b.png`, red);
    // The second goes away while the first is read.
    const { found, problems } = await look([KEEP], () => {
      rmSync(join(path, "results", "b.png"), { force: true });
      return later();
    });
    expect(problems).toEqual([]);
    expect(found.map(({ take }) => take.source)).toEqual(["a.png"]);
  });

  it("never lets one bad file or folder stop the others", async () => {
    const [keep, gate] = [await write(), await write({ clip: "p2" })];
    const results = `${at(keep.path)}/results`;
    put(`${results}/notes.txt`, "nice one");
    put(`${results}/good.png`, blue);
    put(`${results}/.DS_Store`, "x");
    put(`${results}/half.png.part`, "x");
    put(`${results}/later/a.png`, blue);
    put("outside.png", red);
    symlinkSync(join(mine, "outside.png"), join(mine, results, "link.png"));
    linkSync(join(mine, "outside.png"), join(mine, results, "second name.png"));
    rmSync(gate.path, { recursive: true });
    const { found, problems } = await look();
    expect(found.map(({ take }) => take.source)).toEqual(["good.png"]);
    const why = Object.fromEntries(
      problems.map((item) => [item.file.split(/[/:] ?/).pop(), item.why]),
    );
    expect(why).toMatchObject({
      "notes.txt": expect.stringContaining("neither a picture"),
      "link.png": expect.stringContaining("is a link"),
      "second name.png": expect.stringContaining("is a link"),
      later: expect.stringContaining("does not know this folder"),
    });
    expect(problems).toHaveLength(5);
    expect(problems.some((item) => item.why.includes("gone"))).toBe(true);
  });

  it("is never read through a link in place of `results`", async () => {
    const { path } = await write();
    put("elsewhere/a.png", blue);
    rmSync(join(path, "results"), { recursive: true });
    symlinkSync(join(mine, "elsewhere"), join(path, "results"));
    const { found, problems } = await look();
    expect(found).toEqual([]);
    expect(problems[0]?.why).toContain("not a folder of its own");
  });

  it("says nothing while no folder is chosen or linked", async () => {
    expect(await look()).toMatchObject({ linked: false, found: [], problems: [] });
    expect(await lookForPictures(join(packs.root, "new"), PACK, [KEEP])).toMatchObject({
      linked: false,
    });
  });
});

describe("a folder made by hand", () => {
  const hand = `${PACK}/1 beats/1 arriving - open country`;
  beforeEach(() => {
    for (const name of ["1 watching", "2 hungry", "3 furious"]) {
      put(`${hand}/${name}.txt`, `Words for ${name}.`);
      mkdirSync(join(mine, hand, "results", name), { recursive: true });
    }
    put(`${hand}/attach/style-hills.jpg`, red);
    put(`${PACK}/1 beats/2 arriving - the far north/prompt.txt`, "North.");
    put(`${PACK}/_TO DO.md`, "all");
  });

  it("can be given to its piece, and then works like any other", async () => {
    const before = tree();
    expect((await pictureFolders(root(), PACK, KEEP)).unlinked).toEqual([
      hand,
      `${PACK}/1 beats/2 arriving - the far north`,
    ]);
    await linkPictures(root(), packs.config, { ...ask(), path: hand });
    expect(tree()).toEqual(before);
    put(`${hand}/results/3 furious/best.png`, blue);
    const { found } = await look();
    expect(found[0]?.take).toMatchObject({
      row: KEEP,
      version: "furious",
      made: { prompt: "Words for 3 furious.", sent: [] },
    });
    // One folder for one piece, both ways.
    const again = linkPictures(root(), packs.config, { ...ask(), path: hand });
    await expect(again).rejects.toThrow("has a folder already");
    const other = linkPictures(root(), packs.config, { ...ask({ clip: "p2" }), path: hand });
    await expect(other).rejects.toThrow("belongs to another piece");
  });

  it("keeps every file it had when a new prompt is written into it", async () => {
    await linkPictures(root(), packs.config, { ...ask(), path: hand });
    const before = tree();
    expect(await write({ moods: true })).toMatchObject({
      prompt: "1 watching 2.txt",
      attach: "attach 2",
    });
    expect(tree()).toMatchObject(before);
  });

  it("is only given when it is in this pack's part of the pictures folder", async () => {
    put("other/x/results/a.txt", "x");
    for (const path of ["other/x", `${PACK}/../other/x`, `${PACK}/nothing`, mine])
      await expect(linkPictures(root(), packs.config, { ...ask(), path })).rejects.toThrow("gone");
  });
});

it("is not touched when old results are cleared", async () => {
  const { path } = await write();
  put(`${at(path)}/results/a.png`, blue);
  await look();
  const before = tree();
  const times = statSync(join(path, "results/a.png")).mtimeMs;
  await clearOldResults(root(), Date.now() + 400 * 24 * 60 * 60 * 1000);
  expect(tree()).toEqual(before);
  expect(statSync(join(path, "results/a.png")).mtimeMs).toBe(times);
  expect(existsSync(join(root(), "pictures.json"))).toBe(true);
});
