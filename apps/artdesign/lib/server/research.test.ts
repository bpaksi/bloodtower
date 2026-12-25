// Research (#1305) against a simulated GameFoundry: what a prompt holds, what a paste is trusted for,
// and that a placed sound enters the pack only with the saved beat.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BeatOp } from "../authoring.ts";
import { takeFile } from "../placed.ts";
import { applyAuthoring } from "./authoring.ts";
import * as boards from "./board.ts";
import { candidates } from "./candidates.ts";
import { museumPicture, museumWork } from "./gamefoundry/contract.ts";
import type { Source } from "./gamefoundry/request.ts";
import { drawn, type Simulated, simulated } from "./gamefoundry/simulated.ts";
import { offered } from "./making.ts";
import { workRoot } from "./pair.ts";
import { pastePicks, placeSound, promptFor, searchFor, soundsOf } from "./research.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

const PACK = "ruined-keep";
let packs: TestPacks;
let sim: Simulated;
let source: Source;
let root: string;
let outside: string[];
/** The museum's own site. */
let museumSite: () => Promise<Response>;
const stopped: Source = {
  url: "http://gamefoundry.test",
  fetch: async () => {
    throw new TypeError("fetch failed");
  },
};
const file = () => join(packs.storyDir, "pack.json");
const read = () => JSON.parse(readFileSync(file(), "utf8"));
const where = { pack: PACK, beat: "watch", clip: "p1" };
const now = <T>(job: () => Promise<T>) => job();

const block = (picks: unknown, more: Record<string, unknown> = {}) =>
  `Here are my picks.\n\`\`\`json\n${JSON.stringify({ artdesignPicks: 1, ...where, searches: ["old well"], picks, ...more })}\n\`\`\``;

beforeEach(async () => {
  packs = makeTestPacks();
  vi.stubEnv("BLOODTOWER_HOME", packs.root);
  vi.stubEnv("GAMEFOUNDRY_URL", "");
  root = workRoot();
  packs.write("src/bloodtower-pack-ruined-keep/img/keep.png", await drawn(7));
  const pack = read();
  pack.assets["beat.watch.ambience-ab1"] = {
    type: "atomic",
    kind: "ambient",
    prompt: "Wind in the reeds",
  };
  pack.assets["beat.watch"] = {
    type: "timeline",
    durationMs: 8000,
    clips: [
      { id: "p1", track: "picture", ref: "keep-bg", startMs: 0, durationMs: 8000 },
      { id: "a1", track: "ambience", ref: "beat.watch.ambience-ab1", startMs: 0, durationMs: 8000 },
    ],
  };
  pack.beats = [
    ...(pack.beats ?? []),
    {
      id: "watch",
      beat: "chapter.start",
      scope: {},
      context: "The herald waits at the well.",
      pool: { refs: ["beat.watch"] },
    },
  ];
  writeFileSync(file(), JSON.stringify(pack));
  sim = simulated();
  outside = [];
  museumSite = async () =>
    new Response(new Uint8Array(await drawn(3)), { headers: { "content-type": "image/jpeg" } });
  source = {
    url: "http://user:secret@gamefoundry.test/base",
    fetch: (input, init) => {
      const url = new URL(String(input));
      if (url.hostname !== "gamefoundry.test") {
        outside.push(url.href);
        return museumSite();
      }
      url.pathname = url.pathname.replace("/base", "");
      const { signal: _, ...rest } = init ?? {};
      return sim.handle(new Request(`http://gamefoundry.test${url.pathname}${url.search}`, rest));
    },
  };
  vi.spyOn(console, "debug").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  packs.cleanup();
});

it("gives the prompt what the skill needs, and no library text or secret", async () => {
  const piece = { pack: PACK, row: "assets:keep-bg" };
  const pin = (ref: boards.Ref) => boards.pin(root, packs.config, piece, ref, false, now, source);
  await pin({ from: "library", id: 1 });
  await pin({ from: "library", id: 2 });
  await pin({ from: "open", id: 2 });
  await pin({ from: "museum", museum: "artic", id: "501" });
  const prompt = await promptFor(root, packs.config, where, source);
  expect(prompt).toMatch(/^\/beat-research\nPack: ruined-keep \(.+\)\nBeat: watch \(.+\)\n/);
  expect(prompt).toContain("Clip: p1 (picture, ");
  expect(prompt).toContain("What happens: The herald waits at the well.");
  expect(prompt).toContain("- Open piece 2\n- C. Painter, Museum piece 501, 1883");
  expect(prompt).toContain("GameFoundry: http://gamefoundry.test");
  expect(prompt).not.toMatch(/library|secret/i);
  // The museum's work may go with a making prompt too, and a library page may not.
  const list = await offered(root, packs.config, { ...where, stack: false });
  expect(list.map(({ name, may }) => [name, may])).toEqual(
    expect.arrayContaining([
      ["Library page 1", false],
      ["Open piece 2", false],
      ["C. Painter, Museum piece 501, 1883", true],
    ]),
  );
});

it("reads only ids and reasons from a paste, and keeps the good picks beside the bad ones", async () => {
  const answer = await pastePicks(
    packs.config,
    {
      ...where,
      text: block([
        {
          source: "openart",
          id: "1",
          reason: "See\nhttp://evil.example/<b>x</b>",
          url: "http://evil.example/a.png",
          title: "Not this",
        },
        { source: "artic", id: "501", reason: "The light" },
        { source: "openart", id: "99", reason: "Gone" },
        { source: "openart", id: "21", reason: "A sound" },
        { source: "elsewhere", id: "1", reason: "No" },
        { source: "openart", id: "../../secret", reason: "No" },
      ]),
    },
    source,
  );
  if ("elsewhere" in answer) throw new Error("It is for this beat.");
  expect(answer.searches).toEqual(["old well"]);
  expect(answer.picks.map(({ found, why }) => found?.title ?? why)).toEqual([
    "Open piece 1",
    "C. Painter, Museum piece 501, 1883",
    "GameFoundry has nothing with the id 99.",
    "“Mild wind” is a sound, not a picture.",
    "It does not say whether it is from open art or a museum.",
    "Its id is not one GameFoundry uses.",
  ]);
  expect(answer.picks[0]?.reason).toBe("See http://evil.example/<b>x</b>");
  expect(JSON.stringify(answer)).not.toContain("a.png");
  expect(outside).toEqual([]);
  expect(await boards.board(root, { pack: PACK, row: "assets:keep-bg" })).toEqual([]);
});

it("says which piece another block is for, and what is wrong with a broken one", async () => {
  const paste = (text: string, from = source) => pastePicks(packs.config, { ...where, text }, from);
  const pick = [{ source: "openart", id: "1", reason: "Good" }];
  expect(await paste(block(pick, { clip: "a1" }))).toMatchObject({
    elsewhere: { beat: "watch", clip: "a1", name: expect.stringMatching(/ambience/) },
  });
  await expect(paste(block(pick, { beat: "gone" }))).rejects.toThrow("no longer in the pack");
  await expect(paste('{"artdesignTakes": 1}')).rejects.toThrow("Paste it under Make");
  await expect(paste("no block")).rejects.toThrow("no block of picks");
  await expect(paste(block(pick).slice(0, -12))).rejects.toThrow("cut short");
  await expect(paste(block([]))).rejects.toThrow("no picks");
  const off = await paste(block(pick), stopped);
  expect(off).toMatchObject({ off: "GameFoundry isn’t answering.", picks: [{ reason: "Good" }] });
});

it("searches one kind of sound, and pictures with museums beside open art", async () => {
  const find = (kind: boards.Kind, from = source) =>
    searchFor(packs.config, { place: "open", kind, q: "well", offset: 0 }, from);
  expect((await find("ambience")).items).toMatchObject([
    { title: "Mild wind", shows: "sound", sound: { file: "sound-21.wav", size: "15.7 Mb" } },
  ]);
  const [steps, bell] = (await find("effects")).items;
  expect(steps?.sound?.file).toBeUndefined();
  expect(bell?.sound?.mark).toBe("share alike");
  const pictures = await find("picture");
  expect(pictures.items[0]).toMatchObject({
    ref: { from: "museum", id: "501" },
    url: "https://www.artic.edu/iiif/2/fa81bfb9-5a07-5e3c-33b4-000000000501/full/843,/0/default.jpg",
  });
  expect(pictures.items).toHaveLength(4);
  sim.museum = false;
  const without = await find("picture");
  expect(without.items).toHaveLength(3);
  expect(without.note).toMatch("museum isn’t answering");
  expect(JSON.stringify(without)).not.toContain("10.0.0.1");
  expect((await find("effects", stopped)).off).toMatch("isn’t answering");
  const own = { place: "packs" as const, kind: "picture" as const, q: "", offset: 0 };
  expect((await searchFor(packs.config, own, stopped)).items.length).toBeGreaterThan(0);
});

it("keeps a museum's words and link when its picture does not come", async () => {
  const pin = () =>
    boards.pin(
      root,
      packs.config,
      { pack: PACK, row: "assets:keep-bg" },
      { from: "museum", museum: "artic", id: "501" },
      false,
      now,
      source,
    );
  vi.spyOn(console, "error").mockImplementation(() => {});
  museumSite = async () => new Response("<html>", { headers: { "content-type": "text/html" } });
  const [words] = await pin();
  expect(words).toMatchObject({
    shows: "words",
    words: expect.stringMatching("did not give the picture"),
    credit: { licenses: ["CC0"], page: "https://www.artic.edu/artworks/501" },
  });
  expect(outside).toEqual([
    "https://www.artic.edu/iiif/2/fa81bfb9-5a07-5e3c-33b4-000000000501/full/843,/0/default.jpg",
  ]);
  const work = await museumWork("artic", "501", source);
  museumSite = async () =>
    new Response(new Uint8Array(9 * 1024 * 1024), { headers: { "content-type": "image/jpeg" } });
  await expect(museumPicture(work, source)).rejects.toThrow("larger than 8 MB");
});

it("opens a zip to its sounds, and says why one cannot be had", async () => {
  const { sounds, archives } = await soundsOf(22, undefined, source);
  expect(sounds.map(({ name, archive }) => [name, archive])).toEqual([
    ["boots/0.wav", "steps.zip"],
    ["gravel/1.wav", "steps.zip"],
  ]);
  expect(archives[0]?.state).toBe("open");
  await expect(
    placeSound(root, packs.config, { pack: PACK, id: "x", art: 23, file: "b.wav" }, source),
  ).rejects.toThrow("GameFoundry: The site did not give the file.");
});

const saveWith = (id: string, take: string, extra: object = {}): BeatOp => ({
  op: "beat.timeline",
  binding: "watch",
  ref: "beat.watch",
  timeline: {
    type: "timeline",
    durationMs: 8000,
    clips: [
      { id: "a1", track: "ambience", ref: id, startMs: 0, durationMs: 8000 },
      { id: "p1", track: "picture", ref: "keep-bg", startMs: 0, durationMs: 8000 },
    ],
  },
  pieces: { [id]: { type: "atomic", kind: "ambient", status: "draft", file: take, ...extra } },
});

it("puts a placed sound in the pack with the saved beat, as a draft with its credit", async () => {
  const before = readFileSync(file());
  const id = "beat.watch.ambience-ab1";
  const take = await placeSound(
    root,
    packs.config,
    { pack: PACK, id, art: 22, file: "steps.zip", member: "boots/0.wav" },
    source,
  );
  expect(take).toMatchObject({ source: "Footsteps, boots 0.wav", credit: { licenses: ["CC0"] } });
  expect(readFileSync(file())).toEqual(before);

  await applyAuthoring(packs.config, PACK, saveWith(id, takeFile(take)));
  const saved = read().assets[id];
  expect(saved).toMatchObject({ prompt: "Wind in the reeds", status: "draft" });
  expect(saved.file).toMatch(/^media\/take-\w+\/[a-f0-9-]{36}\.wav$/);
  const beside = JSON.parse(
    readFileSync(join(packs.storyDir, dirname(saved.file), "source.json"), "utf8"),
  );
  expect(beside.candidate.credit.licenses).toEqual(["CC0"]);
  expect(await candidates(root, { pack: PACK, row: `assets:${id}` })).toHaveLength(1);
  // It holds a sound now, so another is never written over it.
  await expect(
    placeSound(root, packs.config, { pack: PACK, id, art: 21, file: "sound-21.wav" }, source),
  ).rejects.toMatchObject({ code: "GF_ASSET_EXISTS" });
});

it("fills an empty piece with only the sound, so words saved since stay as they are", async () => {
  const id = "beat.watch.ambience-ab1";
  const ask = { pack: PACK, id, art: 21, file: "sound-21.wav" };
  const take = await placeSound(root, packs.config, ask, source);
  const pack = read();
  // The page copied the piece when the sound was placed, and its words were saved after that.
  pack.assets[id].prompt = "Rain on the reeds";
  writeFileSync(file(), JSON.stringify(pack));
  const copied = { prompt: "Wind in the reeds", lore: "Wind" };
  await applyAuthoring(packs.config, PACK, saveWith(id, takeFile(take), copied));
  expect(read().assets[id]).toMatchObject({
    prompt: "Rain on the reeds",
    status: "draft",
    file: expect.stringMatching(/^media\//),
  });
});

it("keeps an open sound as one more take of a piece no beat plays", async () => {
  const id = "snd.gate";
  const pack = read();
  pack.assets[id] = { type: "atomic", kind: "sfx", file: "snd/gate.wav", status: "final" };
  writeFileSync(file(), JSON.stringify(pack));
  const before = readFileSync(file());
  const ask = { pack: PACK, id, art: 21, file: "sound-21.wav" };
  await expect(placeSound(root, packs.config, ask, source)).rejects.toMatchObject({
    code: "GF_ASSET_EXISTS",
  });
  await placeSound(root, packs.config, { ...ask, take: true }, source);
  expect(await candidates(root, { pack: PACK, row: `assets:${id}` })).toHaveLength(1);
  expect(readFileSync(file())).toEqual(before);
  await expect(
    placeSound(root, packs.config, { ...ask, id: "snd.nobody", take: true }, source),
  ).rejects.toMatchObject({ code: "GF_ROW_UNKNOWN" });
});

it("leaves the pack as it was when the beat is refused, and keeps the take", async () => {
  const id = "beat.watch.mild-wind";
  const take = await placeSound(
    root,
    packs.config,
    { pack: PACK, id, art: 21, file: "sound-21.wav" },
    source,
  );
  const before = readFileSync(file());
  const media = () => {
    try {
      return readdirSync(join(packs.storyDir, "media"));
    } catch {
      return [];
    }
  };
  const files = media();
  const refused: BeatOp[] = [
    // The pack's own rules refuse it, after the copy was made.
    saveWith(id, takeFile(take), { nonsense: true }),
    // A take this piece never had, and a path in place of a take.
    saveWith(id, "take:00000000-0000-4000-8000-000000000000.wav"),
    saveWith(id, "../../secret.wav"),
  ];
  for (const op of refused) await expect(applyAuthoring(packs.config, PACK, op)).rejects.toThrow();
  expect(readFileSync(file())).toEqual(before);
  expect(media()).toEqual(files);
  expect(await candidates(root, { pack: PACK, row: `assets:${id}` })).toHaveLength(1);
});
