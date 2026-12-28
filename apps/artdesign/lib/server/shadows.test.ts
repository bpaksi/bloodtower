import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isStale, type Mood, movePoint, type Shadow, startShadow } from "../shadow.ts";
import { applyAuthoring, parseOp } from "./authoring.ts";
import { openShadows } from "./shadows.ts";
import { makeTestPacks, png, type TestPacks } from "./test-packs.ts";

const ROW = "assets:hall-bg";
const END = Buffer.from("\0\0\0\0IEND\xae\x42\x60\x82", "latin1");
const picture = (width: number) => Buffer.concat([png(width, 36), END]);

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
  const file = join(packs.baseDir, "pack.json");
  const pack = JSON.parse(readFileSync(file, "utf8"));
  pack.assets["hall-bg"] = { type: "atomic", kind: "image", file: "img/hall.png", status: "draft" };
  packs.write("src/bloodtower-pack-base/pack.json", JSON.stringify(pack));
  packs.write("src/bloodtower-pack-base/img/hall.png", picture(64));
});
afterEach(() => packs.cleanup());

const read = (name: string) => readFileSync(join(packs.baseDir, name));
const stored = () => JSON.parse(read("gamefoundry.json").toString()).shadows;

const save = (mood: Mood, shadow: Shadow, opened: Shadow | null, pack = "base") =>
  applyAuthoring(
    packs.config,
    pack,
    parseOp({ op: "shadow", row: ROW, mood, painting: shadow.painting, shadow }),
    { opened },
  );

const painting = async () => (await openShadows(packs.config, "base", ROW)).painting;

describe("the shadows of a painting", () => {
  it("saves each mood on its own, writes neither the pack nor the painting, and reopens both", async () => {
    const base = await painting();
    const before = [read("pack.json"), read("img/hall.png")];
    const furious = startShadow("furious", base);
    await save("furious", furious, null);
    const kept = JSON.stringify(stored()["hall-bg/furious"]);

    const hungry = movePoint(startShadow("hungry", base), 0, { x: 0.1, y: 0.2 });
    await save("hungry", hungry, null);
    await save("hungry", { ...hungry, opacity: 0.3, softness: 0.9 }, hungry);

    expect(JSON.stringify(stored()["hall-bg/furious"])).toBe(kept);
    expect([read("pack.json"), read("img/hall.png")]).toEqual(before);
    expect((await openShadows(packs.config, "base", ROW)).shadows).toEqual({
      hungry: { ...hungry, opacity: 0.3, softness: 0.9 },
      furious,
    });
  });

  it("refuses a save drawn on another painting, and flags the saved shape when reopened", async () => {
    const hungry = startShadow("hungry", await painting());
    await save("hungry", hungry, null);
    packs.write("src/bloodtower-pack-base/img/hall.png", picture(128));
    const file = read("gamefoundry.json");

    await expect(save("hungry", { ...hungry, opacity: 0.1 }, hungry)).rejects.toMatchObject({
      code: "GF_SHADOW_STALE",
    });
    await expect(save("furious", startShadow("furious", hungry.painting), null)).rejects.toThrow(
      "changed",
    );
    expect(read("gamefoundry.json")).toEqual(file);
    const found = await openShadows(packs.config, "base", ROW);
    expect(isStale(found.shadows.hungry as Shadow, found.painting)).toBe(true);

    // Reused on purpose: the author's save names the new painting.
    await save("hungry", { ...hungry, painting: found.painting }, hungry);
    expect(stored()["hall-bg/hungry"].painting).toBe(found.painting);
  });

  it("refuses to replace a shape saved since the editor opened, or removed since", async () => {
    const hungry = startShadow("hungry", await painting());
    await save("hungry", { ...hungry, opacity: 0.2 }, null);
    await expect(save("hungry", { ...hungry, opacity: 0.9 }, null)).rejects.toMatchObject({
      code: "GF_EDIT_CONFLICT",
    });
    packs.write("src/bloodtower-pack-base/gamefoundry.json", JSON.stringify({ version: 1 }));
    await expect(save("hungry", { ...hungry, opacity: 0.9 }, hungry)).rejects.toMatchObject({
      code: "GF_EDIT_CONFLICT",
    });
  });

  it("says in words why a painting cannot be used", async () => {
    const open = () => openShadows(packs.config, "base", ROW);
    packs.write(
      "src/bloodtower-pack-base/img/hall.png",
      "version https://git-lfs.github.com/spec/v1\n",
    );
    await expect(open()).rejects.toMatchObject({
      code: "GF_MEDIA_ELSEWHERE",
      message: expect.stringContaining("never downloaded"),
    });
    packs.write("src/bloodtower-pack-base/img/hall.png", png(64, 36));
    await expect(open()).rejects.toMatchObject({ code: "GF_MEDIA_DAMAGED" });
    rmSync(join(packs.baseDir, "img/hall.png"));
    await expect(open()).rejects.toMatchObject({
      code: "GF_MEDIA_MISSING",
      message: expect.stringContaining("img/hall.png"),
    });
    await expect(openShadows(packs.config, "base", "assets:sage-portrait")).rejects.toMatchObject({
      code: "GF_NOT_EDITABLE",
    });
  });

  it("does not save over a painting a story inherits from base", async () => {
    const hungry = startShadow("hungry", await painting());
    await expect(save("hungry", hungry, null, "ruined-keep")).rejects.toMatchObject({
      code: "GF_BASE_READONLY",
    });
  });
});
