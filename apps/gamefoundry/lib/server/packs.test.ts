import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GfError } from "../errors.ts";
import { basePackJson, storyPackJson } from "../fixtures.ts";
import { listPacks, openWorkspace, resolveMediaFile } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
beforeEach(() => {
  packs = makeTestPacks();
});
afterEach(() => packs.cleanup());

const codeOf = async (run: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof GfError) return error.code;
    throw error;
  }
  return undefined;
};

describe("listPacks", () => {
  it("lists every bloodtower-pack-* folder with a pack.json, base first", async () => {
    const list = await listPacks(packs.config);
    expect(list.map((p) => [p.id, p.kind])).toEqual([
      ["base", "base"],
      ["ruined-keep", "story"],
    ]);
    expect(list[1]).toMatchObject({ name: "The Ruined Keep", extends: "base" });
  });

  it("reports a pack folder whose pack.json cannot be read instead of hiding it", async () => {
    packs.write("src/bloodtower-pack-broken/pack.json", "{ nope");
    const list = await listPacks(packs.config);
    const broken = list.find((p) => p.dir.endsWith("bloodtower-pack-broken"));
    expect(broken?.error).toMatch(/pack\.json/);
  });

  it("fails with GF_PACKS_ROOT when the packs folder is missing", async () => {
    const config = { ...packs.config, packsRoot: join(packs.root, "nope") };
    expect(await codeOf(() => listPacks(config))).toBe("GF_PACKS_ROOT");
  });
});

describe("openWorkspace", () => {
  it("opens base in base mode, read/write", async () => {
    const ws = await openWorkspace(packs.config, "base");
    expect(ws.mode).toBe("base");
    expect(ws.active.dir).toBe(packs.baseDir);
    expect(ws.base.dir).toBe(packs.baseDir);
    expect(ws.rows.every((row) => row.section === "beats" || !row.readOnly)).toBe(true);
  });

  it("opens a story pack with base mounted read-only underneath", async () => {
    const ws = await openWorkspace(packs.config, "ruined-keep");
    expect(ws.mode).toBe("story");
    expect(ws.active.dir).toBe(packs.storyDir);
    expect(ws.base.dir).toBe(packs.baseDir);
    expect(ws.rows.find((row) => row.key === "assets:hall-voice")).toMatchObject({
      origin: "base",
      readOnly: true,
    });
  });

  it("uses the configured default pack when none is asked for", async () => {
    const ws = await openWorkspace({ ...packs.config, defaultPack: "ruined-keep" }, undefined);
    expect(ws.active.id).toBe("ruined-keep");
  });

  it("uses GAMEFOUNDRY_BASE_DIR for the base when it is set", async () => {
    packs.write("elsewhere/pack.json", JSON.stringify(basePackJson()));
    const config = { ...packs.config, baseDir: join(packs.root, "elsewhere") };
    const story = await openWorkspace(config, "ruined-keep");
    expect(story.base.dir).toBe(join(packs.root, "elsewhere"));
    const base = await openWorkspace(config, "base");
    expect(base.active.dir).toBe(join(packs.root, "elsewhere"));
  });

  it("fails with GF_PACK_UNKNOWN for a pack that is not there", async () => {
    expect(await codeOf(() => openWorkspace(packs.config, "nope"))).toBe("GF_PACK_UNKNOWN");
  });

  it("fails with GF_BASE_MISSING when a story's base cannot be found", async () => {
    const story = { ...storyPackJson(), extends: "other" };
    packs.write("src/bloodtower-pack-ruined-keep/pack.json", JSON.stringify(story));
    expect(await codeOf(() => openWorkspace(packs.config, "ruined-keep"))).toBe("GF_BASE_MISSING");
  });

  it("fails with GF_PACK_INVALID, listing schema issues, for a pack that does not parse", async () => {
    packs.write(
      "src/bloodtower-pack-base/pack.json",
      JSON.stringify({ format: "pack-v3", kind: "base", id: "base", version: "x", name: "B" }),
    );
    try {
      await openWorkspace(packs.config, "base");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(GfError);
      expect((error as GfError).code).toBe("GF_PACK_INVALID");
      expect((error as GfError).message).toContain("version");
    }
  });
});

describe("resolveMediaFile", () => {
  it("resolves a media file inside a pack folder", async () => {
    const file = await resolveMediaFile(packs.config, "base", "img/sage.png");
    expect(file).toBe(join(packs.baseDir, "img/sage.png"));
  });

  it("refuses a path that leaves the pack folder", async () => {
    expect(await codeOf(() => resolveMediaFile(packs.config, "base", "../x/pack.json"))).toBe(
      "GF_MEDIA_PATH",
    );
    expect(await codeOf(() => resolveMediaFile(packs.config, "base", "/etc/passwd"))).toBe(
      "GF_MEDIA_PATH",
    );
  });
});
