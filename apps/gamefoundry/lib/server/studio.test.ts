// Asset-studio actions from Gamefoundry (needs, render, redo) and the author's Approve, with the
// DEC-384 guardrail: render and redo only ever make drafts, and only a confirmed Approve makes
// an asset final. Story mode never writes the base pack.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Renderer } from "@dark-tower/pack-core/studio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GfError } from "../errors.ts";
import { APPROVE_CONFIRM, approveAsset } from "./approve.ts";
import { studioNeeds, studioRedo, studioRender } from "./studio.ts";
import { makeTestPacks, type TestPacks } from "./test-packs.ts";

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

/** A renderer that writes a tiny file with the kind's first extension. */
const fakeRenderer: Renderer = async (request) => {
  writeFileSync(`${request.out}${request.extensions[0]}`, "take");
};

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

describe("studio render", () => {
  it("records every new take as a draft, never final (DEC-384)", async () => {
    const result = await studioRender(packs.config, "base", {}, fakeRenderer);
    expect(result.failed).toEqual([]);
    expect(result.made.map((made) => made.id).sort()).toEqual(
      ["gate-sfx", "hall-voice", "sage-mouth"].sort(),
    );
    for (const { id, file } of result.made) {
      expect(asset(packs.baseDir, id)).toMatchObject({ status: "draft", file });
    }
    // hall-voice had no status (final, R-AST-ORG-7); its new take is a draft.
    expect(asset(packs.baseDir, "hall-voice").status).toBe("draft");
  });

  it("renders only the story's assets in story mode and leaves base alone", async () => {
    const result = await studioRender(packs.config, "ruined-keep", {}, fakeRenderer);
    expect(result.made.map((made) => made.id)).toEqual(["keep-bg"]);
    expect(asset(packs.storyDir, "keep-bg").status).toBe("draft");
    baseUnchanged();
  });

  it("refuses to render with no renderer, but a dry run needs none", async () => {
    expect(await codeOf(() => studioRender(packs.config, "base"))).toBe("GF_RENDERER_MISSING");
    const dry = await studioRender(packs.config, "base", { dryRun: true });
    expect(dry.made).toEqual([]);
    expect(dry.skipped.length).toBeGreaterThan(0);
    baseUnchanged();
  });

  it("reports and logs a failed asset with its code and goes on", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await studioRender(packs.config, "base", { only: "voice" }, async () => {
      throw new Error("engine down");
    });
    expect(result.made).toEqual([]);
    expect(result.failed).toContainEqual({
      id: "hall-voice",
      code: "PS-RENDER-2",
      message: "engine down",
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("PS-RENDER-2 hall-voice"));
  });
});

describe("studio redo", () => {
  it("needs the final flag for a final asset, then leaves it a draft with the take rejected", async () => {
    const code = await codeOf(() => studioRedo(packs.config, "base", "sage-portrait", "too dark"));
    expect(code).toBe("GF_STUDIO");
    const result = await studioRedo(packs.config, "base", "sage-portrait", "too dark", {
      final: true,
    });
    expect(result).toEqual({ id: "sage-portrait", rejected: "img/sage.png", wasFinal: true });
    expect(asset(packs.baseDir, "sage-portrait")).toEqual({
      type: "atomic",
      kind: "portrait",
      status: "draft",
      redo: "too dark",
      rejects: ["img/sage.png"],
    });
  });

  it("refuses a base asset in story mode (GF_BASE_READONLY)", async () => {
    expect(
      await codeOf(() =>
        studioRedo(packs.config, "ruined-keep", "sage-portrait", "x", { final: true }),
      ),
    ).toBe("GF_BASE_READONLY");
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

describe("approve to final (DEC-384)", () => {
  it("refuses without the author's explicit confirmation", async () => {
    for (const confirm of [undefined, true, "yes", "FINAL"]) {
      expect(
        await codeOf(() => approveAsset(packs.config, "base", "assets:sage-mouth", confirm)),
      ).toBe("GF_APPROVE_CONFIRM");
    }
    baseUnchanged();
  });

  it("approves a draft with a file when the author confirms", async () => {
    await approveAsset(packs.config, "base", "assets:sage-mouth", APPROVE_CONFIRM);
    expect(asset(packs.baseDir, "sage-mouth").status).toBe("final");
  });

  it("refuses an asset that is not a draft or has no file", async () => {
    expect(
      await codeOf(() =>
        approveAsset(packs.config, "base", "assets:sage-portrait", APPROVE_CONFIRM),
      ),
    ).toBe("GF_NOT_EDITABLE");
    expect(
      await codeOf(() => approveAsset(packs.config, "base", "assets:gate-sfx", APPROVE_CONFIRM)),
    ).toBe("GF_NOT_EDITABLE");
  });

  it("keeps base read-only in story mode and approves the story's own draft", async () => {
    expect(
      await codeOf(() =>
        approveAsset(packs.config, "ruined-keep", "assets:sage-mouth", APPROVE_CONFIRM),
      ),
    ).toBe("GF_BASE_READONLY");
    baseUnchanged();
    await studioRender(packs.config, "ruined-keep", {}, fakeRenderer);
    await approveAsset(packs.config, "ruined-keep", "assets:keep-bg", APPROVE_CONFIRM);
    expect(asset(packs.storyDir, "keep-bg").status).toBe("final");
    baseUnchanged();
  });

  it("refuses a prototype-named row key", async () => {
    expect(
      await codeOf(() => approveAsset(packs.config, "base", "assets:constructor", APPROVE_CONFIRM)),
    ).toBe("GF_ROW_UNKNOWN");
  });
});
