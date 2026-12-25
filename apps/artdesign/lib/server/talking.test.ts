// Talking pictures in the pack (#1279), against the simulated GameFoundry. No real map was made.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getSharp } from "next/experimental/image-optimizer-transform.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { adopt } from "./adopt.ts";
import { addCandidate, addMouths, addRecording, markParts } from "./candidates.ts";
import { compileOpenPack } from "./compile.ts";
import { played, simulated } from "./gamefoundry/simulated.ts";
import { mapMouth, mouthPrompt, placeMouth } from "./talking.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let sim: ReturnType<typeof simulated>;
const PACK = "ruined-keep";
const file = () => join(packs.storyDir, "pack.json");
const read = () => JSON.parse(readFileSync(file(), "utf8"));
const asset = (id: string) => read().assets[id];
const at = (id: string) => ({ pack: PACK, row: `assets:${id}` });
const from = () => ({
  url: "http://gamefoundry.test:8000",
  fetch: ((input: URL, init: RequestInit) => sim.handle(new Request(input, init))) as typeof fetch,
});
const picture = (width: number, height: number, colour = "#553311") =>
  getSharp(
    undefined,
    undefined,
  )({ create: { width, height, channels: 4, background: colour } })
    .png()
    .toBuffer();
const PARTS = [
  { who: "narrator", words: "He says,", startMs: 0, endMs: 400 },
  { who: "sage", words: "winter grain.", startMs: 400, endMs: 1000 },
];
const map = (parts?: unknown, id = "line") =>
  mapMouth(
    packs.config,
    at(id),
    { expected: asset(id), words: "He says, winter grain.", parts },
    from(),
  );

beforeEach(async () => {
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  sim = simulated();
  packs = makeTestPacks();
  packs.write("src/bloodtower-pack-ruined-keep/img/keep.png", await picture(1920, 1080));
  packs.write("src/bloodtower-pack-ruined-keep/vo/line.wav", played(3));
  const pack = read();
  pack.assets.line = {
    type: "atomic",
    kind: "voice",
    status: "draft",
    file: "vo/line.wav",
    parts: PARTS,
  };
  writeFileSync(file(), JSON.stringify(pack));
});
afterEach(() => {
  vi.restoreAllMocks();
  packs.cleanup();
});
const place = (talk: object, who = "sage", expected = asset("keep-bg")) =>
  placeMouth(packs.config, at("keep-bg"), who, talk, expected);

it("places a mouth, makes a piece for its pictures once, and keeps the picture's state", async () => {
  const before = asset("keep-bg");
  await place({ x: 0.5, y: 0.4, width: 0.04 });
  const mouths = "keep-bg.mouths.sage";
  expect(asset("keep-bg")).toEqual({
    ...before,
    talks: { sage: { x: 0.5, y: 0.4, width: 0.04, mouths } },
  });
  expect(asset(mouths)).toEqual({ type: "atomic", kind: "mouth_set", status: "draft", frames: 8 });
  await place({ x: 0.6, y: 0.4, width: 0.05, tilt: -4, mouths, off: true });
  expect(asset("keep-bg").talks.sage).toMatchObject({ x: 0.6, tilt: -4, off: true });
  expect(Object.keys(read().assets).filter((id) => id.includes("mouths"))).toEqual([mouths]);
});

it("refuses a stranger, a bad place, an older copy and a base picture, and writes nothing", async () => {
  const before = readFileSync(file(), "utf8");
  const good = { x: 0.5, y: 0.4, width: 0.04 };
  await expect(place(good, "nobody")).rejects.toThrow(/Nobody/);
  await expect(place({ ...good, x: 2 })).rejects.toMatchObject({ code: "GF_BAD_REQUEST" });
  await expect(place(good, "sage", { file: "old" })).rejects.toMatchObject({
    code: "GF_EDIT_CONFLICT",
  });
  await expect(
    placeMouth(packs.config, at("sage-portrait"), "sage", good, {}),
  ).rejects.toMatchObject({ code: "GF_BASE_READONLY" });
  expect(readFileSync(file(), "utf8")).toBe(before);
});

it("has a recording followed, and a corrected word asked again without touching the story's", async () => {
  await map();
  const first = asset("line").mouth_map;
  expect(sim.spoken).toEqual(["He says, winter grain."]);
  expect(JSON.parse(readFileSync(join(packs.storyDir, first), "utf8"))).toMatchObject({
    sha256: createHash("sha256").update(played(3)).digest("hex"),
    shapes: expect.any(Array),
  });
  await map([PARTS[0], { ...PARTS[1], spoken: "w-winter <pause> grain." }]);
  expect(sim.spoken[1]).toBe("He says, w-winter grain.");
  const { parts, rejects, mouth_map: second } = asset("line");
  expect(parts).toEqual([PARTS[0], { ...PARTS[1], spoken: "w-winter <pause> grain." }]);
  expect(rejects).toEqual([first]);
  expect(second).not.toBe(first);
  const result = await compileOpenPack(packs.config, PACK);
  expect(result.errors.filter(({ code }) => /talk/.test(code))).toEqual([]);
});

it("refuses other words than the story's, and keeps the pack as it was with GameFoundry stopped", async () => {
  const before = readFileSync(file(), "utf8");
  await expect(map([PARTS[0], { who: "sage", words: "summer grain." }])).rejects.toThrow(
    /how a word sounds/,
  );
  await expect(
    mapMouth(
      packs.config,
      at("line"),
      { expected: asset("line"), words: "x" },
      {
        url: "http://gamefoundry.test:8000",
        fetch: async () => Promise.reject(new TypeError("down")),
      },
    ),
  ).rejects.toMatchObject({ code: "GF_AI_OFFLINE" });
  expect(readFileSync(file(), "utf8")).toBe(before);
});

it("does not keep a map for a recording that changed meanwhile", async () => {
  const slow = from();
  const swap: typeof fetch = async (...args) => {
    const answer = await slow.fetch(...args);
    packs.write("src/bloodtower-pack-ruined-keep/vo/line.wav", played(4));
    return answer;
  };
  await expect(
    mapMouth(
      packs.config,
      at("line"),
      { expected: asset("line"), words: "x" },
      { ...slow, fetch: swap },
    ),
  ).rejects.toMatchObject({ code: "GF_EDIT_CONFLICT" });
  expect(asset("line").mouth_map).toBeUndefined();
  expect(readdirSync(packs.storyDir)).not.toContain("media");
});

it("drops the map with its recording, and takes the new one's parts and times", async () => {
  await map();
  const old = asset("line");
  const bare = await addRecording(packs.root, at("line"), "b.wav", null, played(4));
  await adopt(packs.root, packs.config, at("line"), bare.id, old, true);
  expect(asset("line")).not.toHaveProperty("mouth_map");
  expect(asset("line")).not.toHaveProperty("parts");
  expect(asset("line").rejects).toEqual(expect.arrayContaining([old.file, old.mouth_map]));
  const told = PARTS.map(({ who, words }) => ({ who, words }));
  const two = await addRecording(packs.root, at("line"), "c.wav", null, played(5), null, {
    parts: told,
  });
  await expect(
    adopt(packs.root, packs.config, at("line"), two.id, asset("line"), true),
  ).rejects.toThrow(/where each part/);
  await markParts(packs.root, at("line"), two.id, [300, 900]);
  await adopt(packs.root, packs.config, at("line"), two.id, asset("line"), true);
  expect(asset("line").parts).toEqual([
    { ...told[0], startMs: 0, endMs: 300 },
    { ...told[1], startMs: 300, endMs: 900 },
  ]);
});

it("closes a mouth when its picture is replaced, and rejects the light mask of the old one", async () => {
  await place({ x: 0.5, y: 0.4, width: 0.04 });
  const pack = read();
  pack.assets.glow = {
    type: "atomic",
    kind: "image",
    status: "final",
    file: "img/glow.png",
    mask_of: "keep-bg",
  };
  packs.write("src/bloodtower-pack-ruined-keep/img/glow.png", await picture(1920, 1080));
  writeFileSync(file(), JSON.stringify(pack));
  const other = await addCandidate(
    packs.root,
    at("keep-bg"),
    "b.png",
    null,
    await picture(1920, 1080, "#113355"),
  );
  await adopt(packs.root, packs.config, at("keep-bg"), other.id, asset("keep-bg"), true);
  expect(asset("keep-bg").talks.sage).toMatchObject({ x: 0.5, check: true });
  expect(asset("glow")).toMatchObject({ status: "draft", rejects: ["img/glow.png"] });
  expect(asset("glow")).not.toHaveProperty("file");
});

it("takes eight mouths as a mouth's draft, and nothing else", async () => {
  await place({ x: 0.5, y: 0.4, width: 0.04 });
  const id = "keep-bg.mouths.sage";
  const files = await Promise.all(
    Array.from({ length: 8 }, async (_, n) => ({ file: `${n}.png`, bytes: await picture(40, 30) })),
  );
  const flat = await addCandidate(packs.root, at(id), "flat.png", null, await picture(40, 30));
  await expect(adopt(packs.root, packs.config, at(id), flat.id, asset(id), true)).rejects.toThrow(
    /mouth pictures/,
  );
  const strip = await addMouths(packs.root, at(id), files);
  await adopt(packs.root, packs.config, at(id), strip.id, asset(id), true);
  expect(asset(id)).toMatchObject({ kind: "mouth_set", frames: 8, status: "draft" });
  await map();
  const { errors } = await compileOpenPack(packs.config, PACK);
  expect(errors).toEqual([]);
  const runtime = JSON.parse(
    readFileSync(join(packs.config.packsDir, PACK, "manifest.json"), "utf8"),
  );
  expect(runtime.assets["keep-bg"].talks.sage.mouths).toBe(id);
  expect(runtime.assets.line.parts[1]).toEqual({ who: "sage", startMs: 400, endMs: 1000 });
});

it("writes the words for a web page from the place, and says whether the picture may go", async () => {
  await expect(mouthPrompt(packs.config, at("keep-bg"), "sage")).rejects.toThrow(/Place the mouth/);
  await place({ x: 0.25, y: 0.4, width: 0.05, tilt: 3 });
  const { prompt, attach } = await mouthPrompt(packs.config, at("keep-bg"), "sage");
  expect(attach).toBe(true);
  expect(prompt).toContain(
    "25% from the left and 40% from the top, and about 5% of the painting's width, tilted 3 degrees",
  );
  expect(prompt).toContain("Closed; S, T, EE; E, A; AH; OH; OO, W; F, V; L");
});
