// Lip-sync timing (#1031): an older voice take's `line.json` sits beside its audio file.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePacks } from "./fixtures.ts";
import {
  lineTimingFile,
  loadStudioPack,
  parseLineJson,
  type Renderer,
  renderAsset,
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

const line = (patch: Record<string, unknown> = {}) => ({
  lineId: "hall-voice-2",
  text: "Mind the step.",
  audio: "hall-voice-2.wav",
  cues: [
    { time: 0, shape: "REST" },
    { time: 0.2, shape: "AH" },
  ],
  words: [{ word: "Mind", start: 0, end: 0.3 }],
  captionTiming: "whisper",
  ...patch,
});

/** A renderer that writes the audio and, when the request asks for one, `timing`. */
const speaks =
  (timing: unknown): Renderer =>
  async (request) => {
    writeFileSync(`${request.out}${request.extensions[0]}`, "take");
    if (timing !== undefined && request.timing !== undefined) {
      writeFileSync(request.timing, typeof timing === "string" ? timing : JSON.stringify(timing));
    }
  };

describe("parseLineJson", () => {
  it("accepts a line.json", () => {
    expect(parseLineJson(line())).toEqual(line());
  });

  it.each([
    ["an unknown mouth shape", { cues: [{ time: 0, shape: "XX" }] }],
    [
      "cues out of order",
      {
        cues: [
          { time: 1, shape: "AH" },
          { time: 1, shape: "REST" },
        ],
      },
    ],
    ["a word that ends before it starts", { words: [{ word: "a", start: 2, end: 1 }] }],
    ["bad pause markup", { text: "Wait [pause" }],
    ["cues on a caption-only line", { audio: null, captionTiming: "fallback" }],
    ["whisper timing on a caption-only line", { audio: null, cues: [] }],
    ["no line id", { lineId: "" }],
  ])("refuses %s (PS-LINE-1)", (_, patch) => {
    expect(() => parseLineJson(line(patch))).toThrow(
      expect.objectContaining({ code: "PS-LINE-1" }),
    );
  });
});

describe("voice renders and line.json", () => {
  const timingPath = (file: string) => join(packs.base, lineTimingFile(file));

  it("asks a voice render for timing beside the take and reports it", async () => {
    const pack = await loadStudioPack(packs.base);
    const result = await renderAsset(pack, "hall-voice-2", speaks(line()));
    expect(result.timing).toBe("voice/hall-voice-2.2.line.json");
    expect(JSON.parse(readFileSync(timingPath(result.file), "utf8"))).toEqual(line());
    expect(assetsOf(packs.base)["hall-voice-2"]?.file).toBe(result.file);
  });

  it("asks no picture render for timing", async () => {
    const pack = await loadStudioPack(packs.base);
    let asked: string | undefined = "unset";
    await renderAsset(pack, "sage-sad", async (request) => {
      asked = request.timing;
      writeFileSync(`${request.out}.png`, "take");
    });
    expect(asked).toBeUndefined();
  });

  it("keeps a take the renderer gave no timing, and says so", async () => {
    const pack = await loadStudioPack(packs.base);
    const result = await renderAsset(pack, "hall-voice-2", speaks(undefined));
    expect(result.timing).toBeUndefined();
    expect(existsSync(timingPath(result.file))).toBe(false);
  });

  it("changes nothing when the timing is invalid (PS-LINE-1)", async () => {
    const before = readFileSync(join(packs.base, "pack.json"), "utf8");
    const pack = await loadStudioPack(packs.base);
    await expect(renderAsset(pack, "hall-voice-2", speaks("{ half"))).rejects.toMatchObject({
      code: "PS-LINE-1",
    });
    expect(readFileSync(join(packs.base, "pack.json"), "utf8")).toBe(before);
    expect(existsSync(join(packs.base, "voice/hall-voice-2.2.ogg"))).toBe(false);
    expect(existsSync(join(packs.base, "voice/hall-voice-2.2.line.json"))).toBe(false);
  });

  it("never writes over an earlier take's timing", async () => {
    mkdirSync(join(packs.base, "voice"), { recursive: true });
    writeFileSync(join(packs.base, "voice/hall-voice-2.2.line.json"), "earlier");
    const pack = await loadStudioPack(packs.base);
    const result = await renderAsset(pack, "hall-voice-2", speaks(line()));
    expect(result.file).toBe("voice/hall-voice-2.3.ogg");
    expect(readFileSync(join(packs.base, "voice/hall-voice-2.2.line.json"), "utf8")).toBe(
      "earlier",
    );
  });
});
