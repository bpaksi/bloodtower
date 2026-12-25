// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CanvasProblem, CLOSE_MS, extentOf, LivingCanvas, soften } from "./canvas.ts";
import { type FakeCard, fakeCard } from "./gl.fixture.ts";
import type { Scene, SceneImage } from "./scene.ts";

const pose = { x: 0, y: 0, zoom: 1 };
const flat = { kind: "flat", pose } as const;
const box = { x: 0.4, y: 0.5, width: 0.2, height: 0.25 };
const image = (more: Partial<SceneImage> = {}): SceneImage => ({
  url: "a",
  role: "back",
  placement: flat,
  paint: [],
  over: [],
  ...more,
});
const scene = (images: SceneImage[], more: Partial<Scene> = {}): Scene => ({
  images,
  glows: [],
  ambient: 1,
  seconds: 0,
  moving: true,
  ...more,
});
const light = (id: string, mask: string) =>
  ({ id, kind: "light", strength: 1, mask, level: 1 }) as const;

let card: FakeCard;
let missing: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  card = fakeCard();
  missing = [];
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1920;
      naturalHeight = 1080;
      onload?: () => void;
      onerror?: () => void;
      set src(url: string) {
        queueMicrotask(() => (missing.includes(url) ? this.onerror?.() : this.onload?.()));
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function canvas(...files: string[]) {
  const problems: CanvasProblem[] = [];
  const made = new LivingCanvas({ onProblem: (problem) => problems.push(problem) });
  made.load(files);
  await vi.advanceTimersByTimeAsync(0);
  return { made, problems };
}

describe("a living picture's canvas (#1321)", () => {
  it("draws nothing until its images are there, then each image and each effect once", async () => {
    const { made } = await canvas();
    const sparks = {
      id: "s",
      kind: "sparks",
      strength: 1,
      placement: flat,
      place: box,
      seconds: 1,
    };
    const one = scene([image({ over: [sparks as never] }), image({ url: "b" })]);
    made.load(["a", "b"]);
    expect(made.draw(one, 1280, 720)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(made.draw(one, 1280, 720)).toBe(true);
    expect(card.count("drawArrays")).toBe(3);
    made.close();
  });

  it("draws an effect only inside its own box", async () => {
    const { made } = await canvas("a");
    const mist = {
      id: "m",
      kind: "mist",
      strength: 1,
      placement: flat,
      place: box,
      color: [1, 1, 1],
      seconds: 1,
      depth: 0,
      seed: 1,
    };
    made.draw(scene([image({ over: [mist as never] })]), 1600, 900);
    const [found] = card.calls.filter((call) => call.name === "scissor");
    // From the bottom left, with a point to spare on each side.
    expect(found?.args).toEqual([639, 224, 323, 227]);
    made.close();
  });

  it("leaves an effect out when its mask did not load, and says so once", async () => {
    missing = ["m"];
    const { made, problems } = await canvas("a", "m");
    for (let i = 0; i < 3; i += 1) {
      expect(made.draw(scene([image({ paint: [light("l", "m")] })]), 1280, 720)).toBe(true);
    }
    expect(problems).toEqual([{ kind: "picture", url: "m", why: "could not be loaded" }]);
    made.close();
  });

  it("leaves out what the card has no room for, and says so", async () => {
    card.units = 5;
    const { made, problems } = await canvas("a", "m", "n");
    const both = image({ paint: [light("l", "m"), light("k", "n")] });
    expect(made.draw(scene([both]), 1280, 720)).toBe(true);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "picture", why: expect.stringContaining("masked") });
    made.close();
  });

  it("says once that there is no graphics card, or that a shader fails", async () => {
    for (const fault of ["absent", "broken"] as const) {
      card.absent = card.broken = false;
      card[fault] = true;
      const { made, problems } = await canvas("a");
      expect(made.draw(scene([image()]), 1280, 720)).toBe(false);
      expect(made.draw(scene([image()]), 1280, 720)).toBe(false);
      expect(made.unable).toBe(true);
      expect(problems.map((one) => one.kind)).toEqual(["gpu"]);
      made.close();
    }
  });

  it("falls back when the card drops the picture", async () => {
    const { made, problems } = await canvas("a");
    made.draw(scene([image()]), 1280, 720);
    made.element.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    expect(made.unable).toBe(true);
    expect(problems.map((one) => one.kind)).toEqual(["gpu"]);
  });

  it("does not draw a picture that stands still twice", async () => {
    const { made } = await canvas("a");
    const still = scene([image()], { moving: false });
    made.draw(still, 1280, 720);
    made.draw({ ...still }, 1280, 720);
    expect(card.count("drawArrays")).toBe(1);
    made.close();
  });

  it("gives everything back when it closes, unless it is taken over in time", async () => {
    for (let i = 0; i < 50; i += 1) {
      const { made } = await canvas("a", "m");
      made.draw(scene([image({ paint: [light("l", "m")] })]), 1280, 720);
      const held = card.live.get("Texture");
      made.close();
      made.open();
      await vi.advanceTimersByTimeAsync(CLOSE_MS * 2);
      expect(card.live.get("Texture")).toBe(held);
      made.close();
      await vi.advanceTimersByTimeAsync(CLOSE_MS);
      expect(made.gone).toBe(true);
    }
    expect([...card.live.values()].every((count) => count === 0)).toBe(true);
    expect(card.contextsLost).toBe(50);
  });

  it("frees its memory when the page is left, and draws again when it is back", async () => {
    const { made } = await canvas("a");
    made.draw(scene([image()]), 1280, 720);
    window.dispatchEvent(new Event("pagehide"));
    expect(card.live.get("Texture")).toBe(0);
    expect(made.draw(scene([image()]), 1280, 720)).toBe(true);
    expect(card.live.get("Texture")).toBe(2);
    made.close();
  });
});

describe("what is read from a mask", () => {
  it("finds where the water starts and how deep it lies", () => {
    const mask = new Uint8Array(100).fill(255, 40, 80);
    expect(extentOf(mask, 10, 10)).toEqual({ top: 0.4, depth: 0.4 });
    expect(extentOf(new Uint8Array(100), 10, 10)).toEqual({ top: 0, depth: 1 });
  });

  it("softens a mask, and keeps its brightest point full", () => {
    const mask = new Uint8Array(400);
    mask[210] = 255;
    const soft = soften(mask, 20, 20, 1);
    expect(soft[210]).toBe(255);
    expect(soft[211]).toBeGreaterThan(0);
    expect(soft[0]).toBe(0);
  });
});
