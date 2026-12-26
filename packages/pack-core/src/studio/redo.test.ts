import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePacks } from "./fixtures.ts";
import { loadStudioPack, recordRedo, renderAsset } from "./index.ts";

let packs: ReturnType<typeof makePacks>;
beforeEach(() => {
  packs = makePacks();
});
afterEach(() => {
  rmSync(packs.root, { recursive: true, force: true });
});

const assetsOf = (dir: string): Record<string, Record<string, unknown>> =>
  JSON.parse(readFileSync(join(dir, "pack.json"), "utf8")).assets;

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

  it("the next take is named after the rejected ones", async () => {
    await recordRedo(await loadStudioPack(packs.base), "hall-voice-2", "slower");
    const again = await loadStudioPack(packs.base);
    const made = await renderAsset(again, "hall-voice-2", async ({ out }) =>
      writeFileSync(`${out}.wav`, "RIFF"),
    );
    expect(made.file).toBe("voice/hall-voice-2.2.wav");
    // The rejected take is still on disk.
    expect(existsSync(join(packs.base, "voice/hall-voice-2.wav"))).toBe(true);
  });

  it("refuses when pack.json was changed by someone else meanwhile", async () => {
    const pack = await loadStudioPack(packs.base);
    const file = join(packs.base, "pack.json");
    const theirs = `${readFileSync(file, "utf8")}\n`;
    writeFileSync(file, theirs);
    await expect(recordRedo(pack, "hall-voice-2", "slower")).rejects.toMatchObject({
      code: "PS-PACK-5",
    });
    expect(readFileSync(file, "utf8")).toBe(theirs);
  });
});
