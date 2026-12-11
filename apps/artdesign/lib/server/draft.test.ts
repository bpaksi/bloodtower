// Drop-in and brainstormed assets: always drafts (DEC-384), story mode writes only the story pack,
// ids are checked against everything the pack can see, and a failed pack write leaves no file.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AUTHORING_FILE } from "../authoring.ts";
import { GfError } from "../errors.ts";
import { addDraftAsset } from "./draft.ts";
import { makeTestPacks, png, type TestPacks } from "./test-packs.ts";

let packs: TestPacks;
let baseBefore: string;
beforeEach(() => {
  packs = makeTestPacks();
  baseBefore = readFileSync(join(packs.baseDir, "pack.json"), "utf8");
});
afterEach(() => packs.cleanup());

const json = (dir: string, file = "pack.json") => JSON.parse(readFileSync(join(dir, file), "utf8"));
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

const image = { name: "Ghost Knight.PNG", bytes: new Uint8Array(png(32, 32)) };

describe("addDraftAsset", () => {
  it("saves a dropped file as a draft with its tags in the sidecar", async () => {
    const result = await addDraftAsset(packs.config, "base", {
      id: "ghost-knight",
      kind: "portrait",
      file: image,
      tags: { tags: ["undead", "armour"], character: "guard", mood: "angry", caption: "A ghost" },
    });
    expect(result).toEqual({ id: "ghost-knight", file: "portraits/ghost-knight.png" });
    expect(json(packs.baseDir).assets["ghost-knight"]).toEqual({
      type: "atomic",
      kind: "portrait",
      status: "draft",
      file: "portraits/ghost-knight.png",
    });
    expect(existsSync(join(packs.baseDir, "portraits/ghost-knight.png"))).toBe(true);
    expect(json(packs.baseDir, AUTHORING_FILE).tags["ghost-knight"]).toEqual({
      tags: ["undead", "armour"],
      character: "guard",
      mood: "angry",
      caption: "A ghost",
    });
  });

  it("is a draft even when the request smuggles a status", async () => {
    await addDraftAsset(packs.config, "base", {
      id: "line-2",
      kind: "caption",
      text: "Hail.",
      status: "final",
    } as never);
    expect(json(packs.baseDir).assets["line-2"].status).toBe("draft");
  });

  it("appends a brainstormed variant to the story's own pool, leaving base alone", async () => {
    await addDraftAsset(packs.config, "ruined-keep", {
      id: "keep-greet-2",
      kind: "caption",
      text: "Who goes there?",
      pool: "assets:greetings",
    });
    const story = json(packs.storyDir);
    expect(story.assets["keep-greet-2"]).toMatchObject({ kind: "caption", status: "draft" });
    expect(story.assets.greetings.refs).toEqual(["keep-bg", "keep-greet-2"]);
    baseUnchanged();
  });

  it("refuses an id the pack already sees, base included", async () => {
    expect(
      await codeOf(() =>
        addDraftAsset(packs.config, "ruined-keep", { id: "sage-portrait", kind: "portrait" }),
      ),
    ).toBe("GF_ASSET_EXISTS");
    baseUnchanged();
  });

  it("refuses a wrong extension, a bad id, a prototype id and a caption with no text", async () => {
    const bad = [
      { id: "x", kind: "voice" as const, file: image },
      { id: "../escape", kind: "image" as const },
      { id: "Bad Id", kind: "image" as const },
      { id: "line", kind: "caption" as const },
      { id: "cue", kind: "tower_cue" as const },
    ];
    for (const input of bad) {
      expect(await codeOf(() => addDraftAsset(packs.config, "base", input))).toBe(
        "GF_DROP_INVALID",
      );
    }
    // `constructor` is a valid id; `own()` keeps it from matching Object.prototype.
    await addDraftAsset(packs.config, "base", { id: "constructor", kind: "sfx" });
    expect(json(packs.baseDir).assets.constructor).toMatchObject({ status: "draft" });
  });

  it("refuses an inherited base row as the pool in story mode and writes nothing", async () => {
    expect(
      await codeOf(() =>
        addDraftAsset(packs.config, "ruined-keep", {
          id: "new-one",
          kind: "portrait",
          file: image,
          pool: "assets:sage-portrait",
        }),
      ),
    ).toBe("GF_BASE_READONLY");
    expect(json(packs.storyDir).assets["new-one"]).toBeUndefined();
    expect(existsSync(join(packs.storyDir, "portraits/new-one.png"))).toBe(false);
    baseUnchanged();
  });
});
