// One asset at a time (#1029): a single render and a picture's glow mask.
// Every new take is a draft (DEC-384); a failure carries the renderer's own `AS-*` / `A1-*` code.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePacks, png } from "./fixtures.ts";
import {
  adoptGlow,
  attachGlow,
  buildJob,
  commandRenderer,
  findNeeds,
  glowOf,
  importMedia,
  loadStudioPack,
  qaPack,
  type Renderer,
  type RenderRequest,
  recordRedo,
  renderAsset,
  renderPack,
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
const text = (dir: string): string => readFileSync(join(dir, "pack.json"), "utf8");
const write = (path: string, data: Buffer | string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

/** A renderer that writes a file of the right type and remembers what it was asked. */
function recorder(size = 64): { asked: RenderRequest[]; renderer: Renderer } {
  const asked: RenderRequest[] = [];
  return {
    asked,
    renderer: async (request) => {
      asked.push(request);
      writeFileSync(`${request.out}${request.extensions[0]}`, png(size, size));
    },
  };
}

describe("renderAsset", () => {
  it("renders only the asked asset, as a draft", async () => {
    const { asked, renderer } = recorder();
    const pack = await loadStudioPack(packs.base);
    const result = await renderAsset(pack, "sage-sad", renderer);
    expect(result).toEqual({ id: "sage-sad", file: "portraits/sage-sad.png" });
    expect(asked.map((request) => request.item.id)).toEqual(["sage-sad"]);
    expect(assetsOf(packs.base)["sage-sad"]).toMatchObject({
      file: "portraits/sage-sad.png",
      status: "draft",
    });
    expect(assetsOf(packs.base)["hall-voice-1"]?.file).toBeUndefined();
  });

  it("keeps the earlier take and never writes over it", async () => {
    const { renderer } = recorder();
    const pack = await loadStudioPack(packs.base);
    const result = await renderAsset(pack, "hall-voice-2", renderer);
    expect(result.rejected).toBe("voice/hall-voice-2.wav");
    expect(result.file).toBe("voice/hall-voice-2.2.ogg");
    expect(readFileSync(join(packs.base, "voice/hall-voice-2.wav"), "utf8")).toBe("RIFF");
    expect(assetsOf(packs.base)["hall-voice-2"]).toMatchObject({
      file: "voice/hall-voice-2.2.ogg",
      rejects: ["voice/hall-voice-2.wav"],
      status: "draft",
    });
  });

  it("needs `final` to render over a final take", async () => {
    const before = text(packs.base);
    const { asked, renderer } = recorder();
    const pack = await loadStudioPack(packs.base);
    await expect(renderAsset(pack, "sage-portrait", renderer)).rejects.toMatchObject({
      code: "PS-REDO-1",
    });
    expect(asked).toEqual([]);
    expect(text(packs.base)).toBe(before);
    await renderAsset(pack, "sage-portrait", renderer, { final: true });
    expect(assetsOf(packs.base)["sage-portrait"]?.status).toBe("draft");
  });

  it("refuses an asset the pack does not own", async () => {
    const { renderer } = recorder();
    const story = await loadStudioPack(packs.story, { baseDir: packs.base });
    await expect(renderAsset(story, "sage-sad", renderer)).rejects.toMatchObject({
      code: "PS-ID-1",
    });
  });

  it("changes nothing when the renderer fails, and leaves no partial file", async () => {
    const before = text(packs.base);
    const pack = await loadStudioPack(packs.base);
    await expect(
      renderAsset(pack, "sage-sad", async ({ out }) => {
        writeFileSync(`${out}.png`, "half");
        throw new Error("provider down");
      }),
    ).rejects.toMatchObject({ code: "PS-RENDER-2", message: "provider down" });
    expect(text(packs.base)).toBe(before);
    expect(existsSync(join(packs.base, "portraits/sage-sad.png"))).toBe(false);
  });
});

describe("a picture's stack", () => {
  const files = ["img/back.png", "img/mid.png", "img/near.png"];
  beforeEach(() => {
    const file = join(packs.base, "pack.json");
    const pack = JSON.parse(readFileSync(file, "utf8"));
    pack.assets["sage-portrait"] = {
      type: "atomic",
      kind: "image",
      file: "portraits/sage-portrait.png",
      status: "draft",
      stack: files.map((name, index) => ({ name, file: name, travel: index / 10 })),
    };
    writeFileSync(file, JSON.stringify(pack));
  });

  it("goes when a new take replaces the picture, with its files kept in rejects", async () => {
    const pack = await loadStudioPack(packs.base);
    await renderAsset(pack, "sage-portrait", recorder().renderer);
    const entry = assetsOf(packs.base)["sage-portrait"];
    expect(entry).not.toHaveProperty("stack");
    expect(entry?.rejects).toEqual(["portraits/sage-portrait.png", ...files]);
  });

  it("goes when the picture is sent back to be redone", async () => {
    await recordRedo(await loadStudioPack(packs.base), "sage-portrait", "darker");
    const entry = assetsOf(packs.base)["sage-portrait"];
    expect(entry).not.toHaveProperty("stack");
    expect(entry?.rejects).toEqual(["portraits/sage-portrait.png", ...files]);
  });

  it("goes when a pack-wide render fills in a missing picture", async () => {
    rmSync(join(packs.base, "portraits/sage-portrait.png"));
    await renderPack(await loadStudioPack(packs.base), recorder().renderer, { only: "picture" });
    expect(assetsOf(packs.base)["sage-portrait"]).not.toHaveProperty("stack");
  });

  it("is checked by qa, and its missing files are needs that no render fills", async () => {
    for (const name of files.slice(1)) write(join(packs.base, name), png(64, 64));
    const pack = await loadStudioPack(packs.base);
    const needs = await findNeeds(pack);
    expect(needs.filter((need) => need.gap === "stack-missing")).toMatchObject([
      { id: "sage-portrait", path: "assets.sage-portrait.stack.0" },
    ]);
    expect(buildJob(pack, needs).items.map((item) => item.id)).not.toContain("sage-portrait");
    const report = await qaPack(pack);
    expect(report.issues).toMatchObject([{ code: "A1-19", id: "sage-portrait" }]);
  });
});

describe("commandRenderer", () => {
  const program = (body: string): string => {
    const file = join(packs.root, "renderer.sh");
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  const io = { env: process.env, out: () => {}, err: () => {} };
  const run = async (body: string) => {
    const pack = await loadStudioPack(packs.base);
    return renderAsset(pack, "sage-sad", commandRenderer(program(body), io));
  };

  it("runs the program with the request file and nothing else", async () => {
    const body = 'out=$(sed -n \'s/.*"out": "\\(.*\\)",*/\\1/p\' "$1"); echo "$#" > "$out.png"';
    const made = await run(body);
    expect(readFileSync(join(packs.base, made.file), "utf8")).toBe("1\n");
  });

  it.each(["AS-CONFIG-1", "A1-28"])("raises the renderer's own %s code", async (code) => {
    await expect(run(`echo "${code}: no work folder" >&2; exit 2`)).rejects.toMatchObject({
      code,
      message: `${code}: no work folder`,
    });
  });
});

/** A story-free picture with a file, to mask. */
const addPainting = () => {
  const file = join(packs.base, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  pack.assets["painting.hall"] = { type: "atomic", kind: "image", file: "img/hall.png" };
  writeFileSync(file, JSON.stringify(pack));
  write(join(packs.base, "img/hall.png"), png(64, 64));
};
const mask = () => join(packs.base, "masters/glow.hall.png");

describe("glow masks", () => {
  beforeEach(addPainting);

  it("reports a picture's mask file, present or not", async () => {
    const pack = await loadStudioPack(packs.base);
    await expect(glowOf(pack, "painting.hall")).resolves.toEqual({
      id: "glow.hall",
      file: "masters/glow.hall.png",
      exists: false,
    });
  });

  it("needs a hand-placed mask (AS-GLOW-2), and lists it as a draft", async () => {
    const pack = await loadStudioPack(packs.base);
    await expect(adoptGlow(pack, "painting.hall")).rejects.toMatchObject({ code: "AS-GLOW-2" });
    write(mask(), png(64, 64));
    await adoptGlow(pack, "painting.hall");
    expect(assetsOf(packs.base)["glow.hall"]).toEqual({
      type: "atomic",
      kind: "image",
      file: "masters/glow.hall.png",
      status: "draft",
    });
  });

  it("refuses a hand-placed mask of the wrong size", async () => {
    write(mask(), png(32, 32));
    const pack = await loadStudioPack(packs.base);
    await expect(adoptGlow(pack, "painting.hall")).rejects.toMatchObject({ code: "PS-GLOW-1" });
    expect(assetsOf(packs.base)["glow.hall"]).toBeUndefined();
  });

  it("attaches a PNG of the picture's size as a draft, and no other", async () => {
    const pack = await loadStudioPack(packs.base);
    await expect(attachGlow(pack, "painting.hall", png(32, 32))).rejects.toMatchObject({
      code: "PS-GLOW-1",
    });
    await expect(attachGlow(pack, "painting.hall", Buffer.from("not a png"))).rejects.toMatchObject(
      { code: "PS-GLOW-1" },
    );
    await attachGlow(pack, "painting.hall", png(64, 64));
    expect(readFileSync(mask())).toEqual(png(64, 64));
    expect(assetsOf(packs.base)["glow.hall"]?.status).toBe("draft");
  });

  const listMask = (status: "draft" | "final") => {
    const file = join(packs.base, "pack.json");
    const pack = JSON.parse(readFileSync(file, "utf8"));
    pack.assets["glow.hall"] = { type: "atomic", kind: "image", file: "img/old-glow.png", status };
    writeFileSync(file, JSON.stringify(pack));
    write(join(packs.base, "img/old-glow.png"), png(64, 64));
    write(mask(), png(64, 64));
  };

  it("needs `final` to point a final mask at the hand-placed file, and keeps the old one", async () => {
    listMask("final");
    const before = text(packs.base);
    const pack = await loadStudioPack(packs.base);
    await expect(adoptGlow(pack, "painting.hall")).rejects.toMatchObject({ code: "PS-REDO-1" });
    expect(text(packs.base)).toBe(before);
    await adoptGlow(pack, "painting.hall", { final: true });
    expect(assetsOf(packs.base)["glow.hall"]).toMatchObject({
      file: "masters/glow.hall.png",
      rejects: ["img/old-glow.png"],
      status: "draft",
    });
  });

  it("keeps a draft mask's other file in rejects when it is repointed", async () => {
    listMask("draft");
    const pack = await loadStudioPack(packs.base);
    await adoptGlow(pack, "painting.hall");
    expect(assetsOf(packs.base)["glow.hall"]?.rejects).toEqual(["img/old-glow.png"]);
  });

  it("is not rendered as an ordinary asset, which would move it out of masters", async () => {
    listMask("draft");
    const before = text(packs.base);
    const pack = await loadStudioPack(packs.base);
    const { asked, renderer } = recorder();
    await expect(renderAsset(pack, "glow.hall", renderer)).rejects.toMatchObject({
      code: "PS-ID-1",
    });
    expect(asked).toEqual([]);
    expect(text(packs.base)).toBe(before);
  });

  it("refuses a sound, and a base picture from a story", async () => {
    const pack = await loadStudioPack(packs.base);
    await expect(glowOf(pack, "hall-voice-2")).rejects.toMatchObject({ code: "PS-ID-1" });
    const story = await loadStudioPack(packs.story, { baseDir: packs.base });
    await expect(attachGlow(story, "painting.hall", png(64, 64))).rejects.toMatchObject({
      code: "PS-ID-1",
    });
  });
});

describe("a picture's effect masks", () => {
  const mask = { type: "atomic", kind: "image", file: "masks/lamp.png", mask_of: "sage-portrait" };
  beforeEach(() => {
    const file = join(packs.base, "pack.json");
    const pack = JSON.parse(readFileSync(file, "utf8"));
    pack.assets["sage-portrait"].status = "draft";
    pack.assets["a-lamp"] = mask;
    writeFileSync(file, JSON.stringify(pack));
    write(join(packs.base, "masks/lamp.png"), png(64, 64));
  });
  const rejected = { mask_of: "sage-portrait", rejects: ["masks/lamp.png"], status: "draft" };

  it("go to rejects with a new take", async () => {
    await renderAsset(await loadStudioPack(packs.base), "sage-portrait", recorder().renderer);
    expect(assetsOf(packs.base)["a-lamp"]).toEqual({ type: "atomic", kind: "image", ...rejected });
    expect(existsSync(join(packs.base, "masks/lamp.png"))).toBe(true);
  });

  it("go to rejects when it is sent back", async () => {
    await recordRedo(await loadStudioPack(packs.base), "sage-portrait", "darker");
    expect(assetsOf(packs.base)["a-lamp"]).toEqual({ type: "atomic", kind: "image", ...rejected });
  });

  it("stay when they are imported with their painting", async () => {
    for (const name of ["portraits/sage-portrait.png", "masks/lamp.png"]) {
      rmSync(join(packs.base, name));
    }
    const from = join(packs.root, "in");
    for (const id of ["a-lamp", "sage-portrait"]) write(join(from, `${id}.png`), png(64, 64));
    await importMedia(await loadStudioPack(packs.base), from);
    expect(assetsOf(packs.base)["a-lamp"]).toMatchObject({ file: "images/a-lamp.png" });
  });
});
