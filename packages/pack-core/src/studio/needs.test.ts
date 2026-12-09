import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePacks, storyPack } from "./fixtures.ts";
import { buildJob, findNeeds, JOB_FORMAT, loadStudioPack, writeJob } from "./index.ts";

let packs: ReturnType<typeof makePacks>;
beforeEach(() => {
  packs = makePacks();
});
afterEach(() => {
  rmSync(packs.root, { recursive: true, force: true });
});

const gaps = (needs: Awaited<ReturnType<typeof findNeeds>>) =>
  needs.map((need) => `${need.gap} ${need.path}`).sort();

describe("findNeeds on a base pack", () => {
  it("finds missing media, drafts, empty pools, empty slots and moods with no voice", async () => {
    const pack = await loadStudioPack(packs.base);
    expect(gaps(await findNeeds(pack))).toEqual([
      "draft assets.hall-voice-2",
      "media-missing assets.hall-voice-1",
      "media-missing assets.sage-sad",
      "mood-voice-missing characters.sage.voice.moods.sad",
      "pool-empty assets.empty-bag",
      "pool-empty characters.sage.presentation.default.anchor",
    ]);
  });

  it("finds a file that is named but not on disk", async () => {
    rmSync(join(packs.base, "portraits/sage-portrait.png"));
    const pack = await loadStudioPack(packs.base);
    expect(gaps(await findNeeds(pack))).toContain("file-missing assets.sage-portrait");
  });

  it("never asks for media for a caption or a tower cue", async () => {
    const pack = await loadStudioPack(packs.base);
    const ids = (await findNeeds(pack)).map((need) => need.id);
    expect(ids).not.toContain("hall-line");
    expect(ids).not.toContain("rumble");
  });
});

describe("findNeeds on a story pack", () => {
  it("reports only the story's own gaps, including moods its base character lacks", async () => {
    const pack = await loadStudioPack(packs.story, { baseDir: packs.base });
    expect(gaps(await findNeeds(pack))).toEqual([
      "media-missing assets.keep-bg",
      "media-missing assets.sage-mouth",
      "mood-missing assets.keep-scene",
    ]);
  });

  it("needs the base pack folder", async () => {
    await expect(loadStudioPack(packs.story)).rejects.toMatchObject({ code: "PS-PACK-3" });
  });

  it("rejects a base folder that is not the pack the story extends", async () => {
    writeFileSync(
      join(packs.base, "pack.json"),
      JSON.stringify({ ...storyPack(), id: "other-story" }),
    );
    await expect(loadStudioPack(packs.story, { baseDir: packs.base })).rejects.toMatchObject({
      code: "PS-PACK-3",
    });
  });
});

describe("loadStudioPack", () => {
  it("rejects a folder that is not a pack-v3 source pack", async () => {
    writeFileSync(join(packs.base, "pack.json"), JSON.stringify({ format: "pack-v2" }));
    await expect(loadStudioPack(packs.base)).rejects.toMatchObject({ code: "PS-PACK-2" });
  });

  it("rejects a folder with no pack.json", async () => {
    rmSync(join(packs.base, "pack.json"));
    await expect(loadStudioPack(packs.base)).rejects.toMatchObject({ code: "PS-PACK-1" });
  });
});

describe("buildJob", () => {
  it("lists what to make, with the character, profile, mood delivery and pool for each", async () => {
    const pack = await loadStudioPack(packs.base);
    const job = buildJob(pack, await findNeeds(pack));
    expect(job.format).toBe(JOB_FORMAT);
    expect(job.pack).toEqual({ id: "base", kind: "base", version: "1.0.0" });
    expect(job.items.map((item) => item.id).sort()).toEqual(["hall-voice-1", "sage-sad"]);

    const voice = job.items.find((item) => item.id === "hall-voice-1");
    expect(voice).toMatchObject({
      kind: "voice",
      text: "Welcome. [pause 1] Sit.",
      target: "voice/hall-voice-1",
      pools: ["hall-voices"],
    });
    // Used by an angry and a sad scene: both deliveries, the sad one falling back to the base voice.
    expect(voice?.speakers).toEqual([
      {
        character: "sage",
        name: "Sage",
        profile: { race: "elf", accent: "soft northern", notes: "lore only" },
        voice: { voice: "v1", style: "sharp", pace: 1.2 },
        mood: "angry",
      },
      {
        character: "sage",
        name: "Sage",
        profile: { race: "elf", accent: "soft northern", notes: "lore only" },
        voice: { voice: "v1", style: "calm" },
        mood: "sad",
      },
    ]);

    const portrait = job.items.find((item) => item.id === "sage-sad");
    expect(portrait).toMatchObject({
      kind: "portrait",
      prompt: "an old elf, weeping",
      target: "portraits/sage-sad",
      slots: [{ character: "sage", mood: "sad", slot: "portrait" }],
    });
    expect(job.gaps.map((gap) => gap.gap)).toContain("pool-empty");
  });

  it("writes the job as JSON, whole", async () => {
    const pack = await loadStudioPack(packs.base);
    const job = buildJob(pack, await findNeeds(pack));
    const file = join(packs.root, "work", "base.studio-job.json");
    await writeJob(file, job);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(job);
  });
});
