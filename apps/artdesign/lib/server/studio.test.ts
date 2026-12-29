// Studio actions from Artdesign (needs, a take from a file, redo). No action writes a `status`
// (decision 0008), and story mode never writes the base pack.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GfError } from "../errors.ts";
import { DROP_MAX_BYTES } from "./draft.ts";
import { rememberLookOnly } from "./look-only.ts";
import { openWorkspace } from "./packs.ts";
import { workRoot } from "./pair.ts";
import {
  studioAddTake,
  studioAdoptGlow,
  studioAttachGlow,
  studioGlow,
  studioLineTiming,
  studioNeeds,
  studioRedo,
} from "./studio.ts";
import { makeTestPacks, png, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let baseBefore: string;
beforeEach(() => {
  packs = makeTestPacks();
  baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
});
afterEach(() => {
  packs.cleanup();
  vi.restoreAllMocks();
});

const json = (dir: string) => JSON.parse(readFileSync(join(dir, "pack.json"), "utf8"));
const asset = (dir: string, id: string) => json(dir).assets[id];
const baseUnchanged = () =>
  expect(readFileSync(join(packs.baseDir, "pack.json"), "utf8")).toBe(baseBefore);

const codeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return undefined;
};

/** The smallest bytes that open as an Ogg recording. */
const ogg = Buffer.from("OggS voice");
const file = (name: string, bytes: Uint8Array = name.endsWith(".png") ? png(16, 16) : ogg) => ({
  name,
  bytes,
});

describe("studio needs", () => {
  it("lists the base pack's missing media, missing files and drafts", async () => {
    const needs = await studioNeeds(packs.config, "base");
    const by = (id: string) => needs.find((need) => need.id === id)?.gap;
    expect(by("gate-sfx")).toBe("media-missing");
    expect(by("hall-voice")).toBe("file-missing");
    expect(by("sage-portrait")).toBeUndefined();
  });

  it("reports only the story's own assets in story mode", async () => {
    const ids = (await studioNeeds(packs.config, "ruined-keep")).map((need) => need.id);
    expect(ids).toContain("keep-bg");
    expect(ids).not.toContain("hall-voice");
  });
});

describe("studio redo", () => {
  it("notes the redo and sets the take aside", async () => {
    const result = await studioRedo(packs.config, "base", "sage-portrait", "too dark");
    expect(result).toEqual({ id: "sage-portrait", rejected: "img/sage.png" });
    expect(asset(packs.baseDir, "sage-portrait")).toEqual({
      type: "atomic",
      kind: "portrait",
      redo: "too dark",
      rejects: ["img/sage.png"],
    });
  });

  it("refuses a base asset in story mode (GF_BASE_READONLY)", async () => {
    expect(await codeOf(() => studioRedo(packs.config, "ruined-keep", "sage-portrait", "x"))).toBe(
      "GF_BASE_READONLY",
    );
    baseUnchanged();
  });

  it("treats a prototype-named id as an unknown asset, not a base one", async () => {
    for (const pack of ["base", "ruined-keep"]) {
      expect(await codeOf(() => studioRedo(packs.config, pack, "constructor", "x"))).toBe(
        "GF_STUDIO",
      );
    }
    baseUnchanged();
  });
});

describe("a take from the author's file", () => {
  it("writes the asked asset only", async () => {
    const made = await studioAddTake(packs.config, "base", { id: "gate-sfx", file: file("x.ogg") });
    expect(made).toEqual({ id: "gate-sfx", file: "sfx/gate-sfx.ogg" });
    expect(readFileSync(join(packs.baseDir, "sfx/gate-sfx.ogg"))).toEqual(ogg);
    expect(asset(packs.baseDir, "gate-sfx")).toMatchObject({ file: made.file });
    expect(asset(packs.baseDir, "gate-sfx").status).toBeUndefined();
  });

  it("replaces a take, and keeps the old file in rejects", async () => {
    const input = { id: "sage-portrait", file: file("sage.png") };
    await studioAddTake(packs.config, "base", input);
    expect(asset(packs.baseDir, "sage-portrait")).toMatchObject({ rejects: ["img/sage.png"] });
    expect(asset(packs.baseDir, "sage-portrait").status).toBeUndefined();
  });

  it.each<[string, Parameters<typeof studioAddTake>[2], string]>([
    ["a kind's wrong extension", { id: "gate-sfx", file: file("x.png") }, "GF_DROP_INVALID"],
    [
      "a picture that is not one",
      { id: "sage-mouth", file: file("x.png", ogg) },
      "GF_DROP_INVALID",
    ],
    [
      "a sound that is not one",
      { id: "gate-sfx", file: file("x.ogg", png(4, 4)) },
      "GF_DROP_INVALID",
    ],
    ["an empty file", { id: "gate-sfx", file: file("x.ogg", Buffer.alloc(0)) }, "GF_DROP_INVALID"],
    [
      "a file past the size limit",
      { id: "gate-sfx", file: file("x.ogg", Buffer.concat([ogg, Buffer.alloc(DROP_MAX_BYTES)])) },
      "GF_DROP_INVALID",
    ],
    ["an asset that has no file", { id: "hall-line", file: file("x.png") }, "GF_DROP_INVALID"],
    ["an unknown asset", { id: "constructor", file: file("x.png") }, "GF_DROP_INVALID"],
    [
      "timing for a sound that is not a voice",
      { id: "gate-sfx", file: file("x.ogg"), timing: Buffer.from("{}") },
      "GF_DROP_INVALID",
    ],
  ])("refuses %s and changes nothing", async (_name, input, code) => {
    const before = readdirSync(packs.baseDir, { recursive: true }).sort();
    expect(await codeOf(() => studioAddTake(packs.config, "base", input))).toBe(code);
    baseUnchanged();
    expect(readdirSync(packs.baseDir, { recursive: true }).sort()).toEqual(before);
  });

  it("refuses a base asset in story mode (GF_BASE_READONLY)", async () => {
    const input = { id: "sage-mouth", file: file("x.png") };
    expect(await codeOf(() => studioAddTake(packs.config, "ruined-keep", input))).toBe(
      "GF_BASE_READONLY",
    );
    baseUnchanged();
  });

  it("refuses a file from the reference library", async () => {
    vi.stubEnv("BLOODTOWER_HOME", packs.root);
    try {
      await rememberLookOnly(workRoot(), "study-a/bell.ogg", ogg);
      const input = { id: "gate-sfx", file: file("x.ogg") };
      expect(await codeOf(() => studioAddTake(packs.config, "base", input))).toBe("GF_LOOK_ONLY");
      baseUnchanged();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("voice lines and line.json", () => {
  const timing = {
    lineId: "hall-voice",
    text: "Welcome.",
    audio: "hall.wav",
    cues: [{ time: 0, shape: "AH" }],
    words: [],
    captionTiming: "fallback",
  };
  const take = (words: string) => ({
    id: "hall-voice",
    file: file("hall.ogg"),
    timing: Buffer.from(words),
  });

  it("records a take and serves the timing that came with it", async () => {
    const made = await studioAddTake(packs.config, "base", take(JSON.stringify(timing)));
    expect(asset(packs.baseDir, "hall-voice")).toMatchObject({ file: made.file });
    await expect(studioLineTiming(packs.config, "base", made.file)).resolves.toEqual({ timing });
  });

  it("refuses a take whose timing is damaged, and leaves no file behind", async () => {
    await expect(studioAddTake(packs.config, "base", take("{ half"))).rejects.toMatchObject({
      code: "GF_STUDIO",
      message: expect.stringContaining("PS-LINE-1"),
    });
    baseUnchanged();
    expect(existsSync(join(packs.baseDir, "voice/hall-voice.ogg"))).toBe(false);
  });

  it("answers null for a take with no timing", async () => {
    await expect(studioLineTiming(packs.config, "base", "vo/hall.ogg")).resolves.toEqual({
      timing: null,
    });
  });

  it("fails on a bad line.json, with the studio's code", async () => {
    packs.write("src/bloodtower-pack-base/vo/hall.line.json", "{}");
    await expect(studioLineTiming(packs.config, "base", "vo/hall.ogg")).rejects.toMatchObject({
      code: "GF_STUDIO",
      message: expect.stringContaining("PS-LINE-1"),
    });
  });

  it("refuses a path outside the pack and an unknown pack", async () => {
    expect(await codeOf(() => studioLineTiming(packs.config, "base", "../x.ogg"))).toBe(
      "GF_MEDIA_PATH",
    );
    expect(await codeOf(() => studioLineTiming(packs.config, "nope", "vo/hall.ogg"))).toBe(
      "GF_PACK_UNKNOWN",
    );
  });
});

describe("glow masks", () => {
  beforeEach(() => {
    const pack = json(packs.baseDir);
    pack.assets["painting.hall"] = { type: "atomic", kind: "image", file: "img/hall.png" };
    packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(pack, null, 2));
    packs.write("src/bloodtower-pack-base/img/hall.png", png(64, 64));
    baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
  });

  it("uses a hand-placed mask, and says when there is none (AS-GLOW-2)", async () => {
    await expect(studioAdoptGlow(packs.config, "base", "painting.hall")).rejects.toMatchObject({
      code: "GF_STUDIO",
      message: expect.stringContaining("AS-GLOW-2"),
    });
    baseUnchanged();
    packs.write("src/bloodtower-pack-base/masters/glow.hall.png", png(64, 64));
    await studioAdoptGlow(packs.config, "base", "painting.hall");
    expect(asset(packs.baseDir, "glow.hall").file).toBe("masters/glow.hall.png");
  });

  it("attaches a mask and then shows it", async () => {
    await studioAttachGlow(packs.config, "base", "painting.hall", png(64, 64));
    expect(asset(packs.baseDir, "glow.hall").file).toBe("masters/glow.hall.png");
    await expect(studioGlow(packs.config, "base", "painting.hall")).resolves.toMatchObject({
      file: "masters/glow.hall.png",
      exists: true,
      pack: "base",
    });
  });

  it("refuses a mask from the reference library", async () => {
    vi.stubEnv("BLOODTOWER_HOME", packs.root);
    try {
      await rememberLookOnly(workRoot(), "study-a/mask.png", png(64, 64));
      expect(
        await codeOf(() => studioAttachGlow(packs.config, "base", "painting.hall", png(64, 64))),
      ).toBe("GF_LOOK_ONLY");
      baseUnchanged();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("shows a base mask from a story but never writes it", async () => {
    await expect(studioGlow(packs.config, "ruined-keep", "painting.hall")).resolves.toMatchObject({
      pack: "base",
      exists: false,
    });
    expect(
      await codeOf(() =>
        studioAttachGlow(packs.config, "ruined-keep", "painting.hall", png(64, 64)),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
  });
});
