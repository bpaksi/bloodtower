import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePacks, png } from "./fixtures.ts";
import {
  importMedia,
  loadStudioPack,
  qaPack,
  type Renderer,
  recordRedo,
  renderPack,
  runStudio,
  type StudioIo,
} from "./index.ts";

let packs: ReturnType<typeof makePacks>;
beforeEach(() => {
  packs = makePacks();
});
afterEach(() => {
  rmSync(packs.root, { recursive: true, force: true });
});

const assetsOf = (dir: string): Record<string, Record<string, unknown>> =>
  JSON.parse(readFileSync(join(dir, "pack.json"), "utf8")).assets;

/** Every status any asset in the pack has. */
const statuses = (dir: string): unknown[] =>
  Object.values(assetsOf(dir)).map((asset) => asset.status);

/** A renderer that writes a small file of the right type. */
const fakeRenderer: Renderer = async ({ item, out }) => {
  writeFileSync(
    item.kind === "voice" ? `${out}.wav` : `${out}.png`,
    item.kind === "voice" ? "RIFF" : png(64, 64),
  );
};

describe("recordRedo", () => {
  it("keeps the note, moves the take to rejects and makes a draft", async () => {
    const pack = await loadStudioPack(packs.base);
    const result = await recordRedo(pack, "hall-voice-2", "slower, please");
    expect(result).toEqual({
      id: "hall-voice-2",
      wasFinal: false,
      rejected: "voice/hall-voice-2.wav",
    });
    expect(assetsOf(packs.base)["hall-voice-2"]).toEqual({
      type: "atomic",
      kind: "voice",
      text: "Sit, traveller.",
      status: "draft",
      redo: "slower, please",
      rejects: ["voice/hall-voice-2.wav"],
    });
  });

  it("asks for --final before redoing a final asset (a missing status is final)", async () => {
    const pack = await loadStudioPack(packs.base);
    await expect(recordRedo(pack, "sage-portrait", "younger")).rejects.toMatchObject({
      code: "PS-REDO-1",
    });
    expect(assetsOf(packs.base)["sage-portrait"]?.file).toBe("portraits/sage-portrait.png");

    const again = await loadStudioPack(packs.base);
    const result = await recordRedo(again, "sage-portrait", "younger", { final: true });
    expect(result.wasFinal).toBe(true);
    expect(assetsOf(packs.base)["sage-portrait"]).toMatchObject({
      status: "draft",
      redo: "younger",
      rejects: ["portraits/sage-portrait.png"],
    });
  });

  it("refuses an id that is not a media asset of this pack", async () => {
    const pack = await loadStudioPack(packs.base);
    for (const id of ["nope", "hall-line", "rumble", "hall-voices"]) {
      await expect(recordRedo(pack, id, "x")).rejects.toMatchObject({ code: "PS-ID-1" });
    }
    const story = await loadStudioPack(packs.story, { baseDir: packs.base });
    // A base asset the story does not replace.
    await expect(recordRedo(story, "sage-portrait", "x")).rejects.toMatchObject({
      code: "PS-ID-1",
    });
  });

  it("redoes a story's replace override in place", async () => {
    const story = await loadStudioPack(packs.story, { baseDir: packs.base });
    await recordRedo(story, "sage-mouth", "wider");
    const raw = JSON.parse(readFileSync(join(packs.story, "pack.json"), "utf8"));
    expect(raw.overrides.assets["sage-mouth"].value).toMatchObject({
      status: "draft",
      redo: "wider",
    });
  });

  it("the next job asks for a new take, named after the rejected ones", async () => {
    const pack = await loadStudioPack(packs.base);
    await recordRedo(pack, "hall-voice-2", "slower");
    const again = await loadStudioPack(packs.base);
    const result = await renderPack(again, fakeRenderer, { only: "voice" });
    expect(result.made).toContainEqual({ id: "hall-voice-2", file: "voice/hall-voice-2.2.wav" });
    // The rejected take is still on disk.
    expect(existsSync(join(packs.base, "voice/hall-voice-2.wav"))).toBe(true);
  });
});

describe("renderPack", () => {
  it("records each new take as a draft, never final (DEC-384)", async () => {
    const pack = await loadStudioPack(packs.base);
    const result = await renderPack(pack, fakeRenderer);
    expect(result.made.map((made) => made.id).sort()).toEqual(["hall-voice-1", "sage-sad"]);
    expect(result.failed).toEqual([]);
    const assets = assetsOf(packs.base);
    expect(assets["sage-sad"]).toMatchObject({ file: "portraits/sage-sad.png", status: "draft" });
    expect(assets["hall-voice-1"]).toMatchObject({
      file: "voice/hall-voice-1.wav",
      status: "draft",
    });
    expect(statuses(packs.base)).not.toContain("final");
  });

  it("stops when pack.json is changed by someone else, since no take could be recorded", async () => {
    const pack = await loadStudioPack(packs.base);
    const asked: string[] = [];
    const result = await renderPack(pack, async (request) => {
      asked.push(request.item.id);
      await fakeRenderer(request);
      const file = join(packs.base, "pack.json");
      writeFileSync(file, `${readFileSync(file, "utf8")}\n`);
    });
    expect(asked).toHaveLength(1);
    expect(result.made).toEqual([]);
    expect(result.failed).toMatchObject([{ id: asked[0], code: "PS-PACK-5" }]);
    expect(result.skipped).toMatchObject([{ reason: expect.stringContaining("pack.json") }]);
  });

  it("reports a renderer that fails or writes nothing, and goes on", async () => {
    const pack = await loadStudioPack(packs.base);
    const result = await renderPack(pack, async ({ item, out }) => {
      if (item.id === "sage-sad") throw new Error("provider down");
      writeFileSync(`${out}.txt`, "wrong type");
    });
    expect(result.made).toEqual([]);
    expect(result.failed).toEqual([
      { id: "hall-voice-1", code: "PS-RENDER-2", message: expect.stringContaining("wrote no") },
      { id: "sage-sad", code: "PS-RENDER-2", message: "provider down" },
    ]);
    expect(assetsOf(packs.base)["sage-sad"]?.file).toBeUndefined();
  });

  it("--only and --dry-run change nothing they should not", async () => {
    const pack = await loadStudioPack(packs.base);
    const dry = await renderPack(pack, fakeRenderer, { dryRun: true });
    expect(dry.skipped.map((s) => s.id).sort()).toEqual(["hall-voice-1", "sage-sad"]);
    expect(assetsOf(packs.base)["sage-sad"]?.file).toBeUndefined();

    const picture = await renderPack(pack, fakeRenderer, { only: "picture" });
    expect(picture.made.map((made) => made.id)).toEqual(["sage-sad"]);
  });

  it("renders a story's own assets into the story folder", async () => {
    const story = await loadStudioPack(packs.story, { baseDir: packs.base });
    const result = await renderPack(story, fakeRenderer);
    expect(result.made.map((made) => made.id).sort()).toEqual(["keep-bg", "sage-mouth"]);
    expect(existsSync(join(packs.story, "images/keep-bg.png"))).toBe(true);
    expect(existsSync(join(packs.base, "images/keep-bg.png"))).toBe(false);
  });
});

describe("importMedia", () => {
  it("copies files named after missing assets in as drafts", async () => {
    const from = join(packs.root, "incoming");
    mkdirSync(from);
    writeFileSync(join(from, "sage-sad.png"), png(64, 64));
    const pack = await loadStudioPack(packs.base);
    const result = await importMedia(pack, from);
    expect(result.made).toEqual([{ id: "sage-sad", file: "portraits/sage-sad.png" }]);
    expect(result.skipped.map((s) => s.id)).toEqual(["hall-voice-1"]);
    expect(assetsOf(packs.base)["sage-sad"]).toMatchObject({ status: "draft" });
    expect(existsSync(join(packs.base, "portraits/sage-sad.png"))).toBe(true);
  });

  it("stops when pack.json was changed by someone else, since no take could be recorded", async () => {
    const from = join(packs.root, "incoming");
    mkdirSync(from);
    writeFileSync(join(from, "sage-sad.png"), png(64, 64));
    writeFileSync(join(from, "hall-voice-1.wav"), "a voice");
    const pack = await loadStudioPack(packs.base);
    const file = join(packs.base, "pack.json");
    writeFileSync(file, `${readFileSync(file, "utf8")}\n`);
    const result = await importMedia(pack, from);
    expect(result.made).toEqual([]);
    expect(result.failed).toMatchObject([{ code: "PS-PACK-5" }]);
    expect(result.skipped).toMatchObject([{ reason: expect.stringContaining("pack.json") }]);
  });

  it("refuses a folder it cannot read", async () => {
    const pack = await loadStudioPack(packs.base);
    await expect(importMedia(pack, join(packs.root, "none"))).rejects.toMatchObject({
      code: "PS-IMPORT-1",
    });
  });
});

describe("qaPack", () => {
  it("passes good files and names bad ones", async () => {
    writeFileSync(join(packs.base, "mouths/sage-mouth.png"), "not a png");
    const pack = await loadStudioPack(packs.base);
    const report = await qaPack(pack);
    expect(report.checked).toBe(3);
    expect(report.issues).toEqual([
      { code: "A1-15", id: "sage-mouth", message: expect.stringContaining("not a readable") },
    ]);
  });

  it("flags files over --max-kb", async () => {
    writeFileSync(join(packs.base, "voice/hall-voice-2.wav"), Buffer.alloc(3000));
    const pack = await loadStudioPack(packs.base);
    const report = await qaPack(pack, { maxKb: 2 });
    expect(report.issues.map((item) => `${item.code} ${item.id}`)).toEqual([
      "PS-QA-1 hall-voice-2",
    ]);
  });
});

describe("runStudio", () => {
  const io = (extra: Partial<StudioIo> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    return {
      out,
      err,
      io: {
        env: {},
        cwd: packs.root,
        out: (text: string) => out.push(text),
        err: (text: string) => err.push(text),
        ...extra,
      } satisfies StudioIo,
    };
  };

  it("needs prints the gaps and writes the job", async () => {
    const run = io();
    const code = await runStudio(["needs", "base", "--job", "work/job.json"], run.io);
    expect(code).toBe(0);
    expect(run.out.join("")).toContain("media-missing\tsage-sad\tassets.sage-sad");
    const job = JSON.parse(readFileSync(join(packs.root, "work/job.json"), "utf8"));
    expect(job.items).toHaveLength(2);
  });

  it("needs on a story takes --base", async () => {
    const run = io();
    expect(await runStudio(["needs", "ruined-keep", "--base", "base", "--json"], run.io)).toBe(0);
    expect(
      JSON.parse(run.out.join(""))
        .map((need: { id: string }) => need.id)
        .sort(),
    ).toEqual(["keep-bg", "keep-scene", "sage-mouth"]);
    const without = io();
    expect(await runStudio(["needs", "ruined-keep"], without.io)).toBe(1);
    expect(without.err.join("")).toContain("PS-PACK-3");
  });

  it("render needs a renderer, and records drafts with one", async () => {
    const none = io();
    expect(await runStudio(["render", "base"], none.io)).toBe(2);
    expect(none.err.join("")).toContain("PS-RENDER-1");

    const run = io({ renderer: fakeRenderer });
    expect(await runStudio(["render", "base", "--only", "picture"], run.io)).toBe(0);
    expect(run.out.join("")).toContain("draft sage-sad portraits/sage-sad.png");
    expect(statuses(packs.base)).not.toContain("final");
  });

  it("render runs an outside program per asset", async () => {
    const program = join(packs.root, "renderer.mjs");
    writeFileSync(
      program,
      [
        "#!/usr/bin/env node",
        'import { readFileSync, writeFileSync } from "node:fs";',
        'const request = JSON.parse(readFileSync(process.argv[2], "utf8"));',
        'writeFileSync(request.out + ".wav", "RIFF");',
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const run = io({ env: { PATH: process.env.PATH } });
    const code = await runStudio(
      ["render", "base", "--only", "voice", "--renderer", program],
      run.io,
    );
    expect(run.err.join("")).toBe("");
    expect(code).toBe(0);
    expect(assetsOf(packs.base)["hall-voice-1"]).toMatchObject({
      file: "voice/hall-voice-1.wav",
      status: "draft",
    });
  });

  it("redo needs a note and --final for a final asset", async () => {
    const run = io();
    expect(await runStudio(["redo", "base", "sage-portrait"], run.io)).toBe(2);
    expect(await runStudio(["redo", "base", "sage-portrait", "younger"], run.io)).toBe(1);
    expect(run.err.join("")).toContain("PS-REDO-1");
    expect(await runStudio(["redo", "base", "sage-portrait", "younger", "--final"], run.io)).toBe(
      0,
    );
    expect(assetsOf(packs.base)["sage-portrait"]).toMatchObject({ status: "draft" });
  });

  it("qa exits 1 on an issue", async () => {
    rmSync(join(packs.base, "portraits/sage-portrait.png"));
    const run = io();
    expect(await runStudio(["qa", "base"], run.io)).toBe(1);
    expect(run.err.join("")).toContain("A1-19: sage-portrait");
  });

  it("hands a pack-v2 story id to the pack-v2 command, arguments unchanged", async () => {
    const calls: [string, readonly string[]][] = [];
    const run = io({
      legacy: async (command, args) => {
        calls.push([command, args]);
        return 3;
      },
    });
    const code = await runStudio(
      [
        "redo",
        "fx",
        "id",
        "a note",
        "--final",
        "--legacy-dir",
        "apps/bloodtower",
        "--work-folder",
        "w",
      ],
      run.io,
    );
    expect(code).toBe(3);
    expect(calls).toEqual([
      ["assets:redo", ["fx", "id", "a note", "--final", "--work-folder", "w"]],
    ]);
  });

  it("without --legacy-dir, a target that is not a pack-v3 folder is an error", async () => {
    const run = io();
    expect(await runStudio(["needs", "fx"], run.io)).toBe(2);
    expect(run.err.join("")).toContain("PS-PACK-1");
    expect(await runStudio(["paint", "base"], run.io)).toBe(2);
  });
});
