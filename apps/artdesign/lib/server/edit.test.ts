import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GfError } from "../errors.ts";
import { applyStoryAction, saveEntry } from "./edit.ts";
import { openWorkspace } from "./packs.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let baseBefore: string;
beforeEach(() => {
  packs = makeTestPacks();
  baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
});
afterEach(() => packs.cleanup());

const json = (dir: string) => JSON.parse(readFileSync(join(dir, "pack.json"), "utf8"));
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

describe("read-only base in story mode", () => {
  it("refuses to save an inherited base row and leaves both packs as they were", async () => {
    const storyBefore = readFileSync(join(packs.storyDir, "pack.json"), "utf8");
    const code = await codeOf(() =>
      saveEntry(packs.config, "ruined-keep", "assets:hall-voice", {
        type: "atomic",
        kind: "voice",
        file: "vo/other.ogg",
      }),
    );
    expect(code).toBe("GF_BASE_READONLY");
    baseUnchanged();
    expect(readFileSync(join(packs.storyDir, "pack.json"), "utf8")).toBe(storyBefore);
  });

  it("refuses to save a beat in any mode", async () => {
    expect(await codeOf(() => saveEntry(packs.config, "base", "beats:space.arrive", {}))).toBe(
      "GF_READONLY",
    );
  });

  it("saves a story row into the story pack only", async () => {
    await saveEntry(packs.config, "ruined-keep", "assets:keep-bg", {
      type: "atomic",
      kind: "image",
      file: "img/keep-2.png",
      status: "draft",
    });
    expect(json(packs.storyDir).assets["keep-bg"].file).toBe("img/keep-2.png");
    baseUnchanged();
  });

  it("saves an override's value at its override path", async () => {
    await saveEntry(packs.config, "ruined-keep", "characters:sage", {
      op: "extend",
      value: { name: "Elder Sage" },
    });
    expect(json(packs.storyDir).overrides.characters.sage.value.name).toBe("Elder Sage");
    baseUnchanged();
  });
});

describe("base mode is read/write", () => {
  it("saves a base row into the base pack", async () => {
    await saveEntry(packs.config, "base", "quests:q-tomb", {
      name: "Old Tomb",
      type: "tomb",
      place: { kingdom: "N", space: "random" },
    });
    expect(json(packs.baseDir).quests["q-tomb"].name).toBe("Old Tomb");
  });

  it("refuses a value that breaks the pack schema and writes nothing", async () => {
    const code = await codeOf(() =>
      saveEntry(packs.config, "base", "quests:q-tomb", { name: "", type: "nope" }),
    );
    expect(code).toBe("GF_PACK_INVALID");
    baseUnchanged();
  });

  it("refuses an unknown row", async () => {
    expect(await codeOf(() => saveEntry(packs.config, "base", "assets:nope", {}))).toBe(
      "GF_ROW_UNKNOWN",
    );
  });
});

describe("Extend / Override in this story", () => {
  it("extends a base character with an empty extend override", async () => {
    await applyStoryAction(packs.config, "ruined-keep", "characters:guard", "extend");
    expect(json(packs.storyDir).overrides.characters.guard).toEqual({ op: "extend", value: {} });
    const ws = await openWorkspace(packs.config, "ruined-keep");
    expect(ws.rows.find((r) => r.key === "characters:guard")).toMatchObject({
      origin: "extended",
      readOnly: false,
    });
    baseUnchanged();
  });

  it("overrides a base quest with a replace override holding a copy of the base value", async () => {
    await applyStoryAction(packs.config, "ruined-keep", "quests:q-tomb", "override");
    expect(json(packs.storyDir).overrides.quests["q-tomb"]).toEqual({
      op: "replace",
      value: { name: "Tomb", type: "tomb", place: { kingdom: "N", space: "random" } },
    });
    baseUnchanged();
  });

  it("overrides a base asset with a replace override", async () => {
    await applyStoryAction(packs.config, "ruined-keep", "assets:hall-voice", "override");
    expect(json(packs.storyDir).overrides.assets["hall-voice"]).toEqual({
      op: "replace",
      value: { type: "atomic", kind: "voice", file: "vo/hall.ogg" },
    });
  });

  it("extends a base pool by an appending story pool", async () => {
    packs.write(
      "src/bloodtower-pack-ruined-keep/pack.json",
      JSON.stringify({ ...json(packs.storyDir), assets: {} }),
    );
    await applyStoryAction(packs.config, "ruined-keep", "assets:greetings", "extend");
    expect(json(packs.storyDir).assets.greetings).toEqual({ type: "pool", refs: [] });
  });

  it("refuses to extend an atomic asset: assets other than pools can only be overridden", async () => {
    expect(
      await codeOf(() =>
        applyStoryAction(packs.config, "ruined-keep", "assets:hall-voice", "extend"),
      ),
    ).toBe("GF_EXTEND_ASSET");
  });

  it("refuses an action on a row that is not inherited from base, or in base mode", async () => {
    expect(
      await codeOf(() => applyStoryAction(packs.config, "ruined-keep", "assets:keep-bg", "extend")),
    ).toBe("GF_NOT_INHERITED");
    expect(
      await codeOf(() => applyStoryAction(packs.config, "base", "assets:hall-voice", "override")),
    ).toBe("GF_NOT_STORY");
  });
});
