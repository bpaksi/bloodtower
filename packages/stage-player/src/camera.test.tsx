// @vitest-environment jsdom
// A picture's camera move (#1029): the backdrop starts on its first keyframe and pans and zooms
// through the rest; under reduced motion it holds the first.
import type { RuntimeAsset } from "@dark-tower/pack-core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StagePlayer } from "./StagePlayer.tsx";

const move = {
  durationMs: 12000,
  keyframes: [
    { at: 0, x: 0.5, y: 0.5, zoom: 1 },
    { at: 1, x: 0, y: 1, zoom: 2 },
  ],
};

const assets: Record<string, RuntimeAsset> = {
  hall: { type: "atomic", kind: "image", file: "img/hall.png", camera: move },
  still: { type: "atomic", kind: "image", file: "img/still.png" },
};

const backdrop = () =>
  document.querySelector<HTMLImageElement>('[data-channel="backdrop"] img[data-current]');

const animate = vi.fn(() => ({ cancel: vi.fn() }));
let reduced = false;

beforeEach(() => {
  reduced = false;
  animate.mockClear();
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("reduce"),
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

const play = (ref: string, cameraMoves = true) =>
  render(
    <StagePlayer library={{ assets }} beat={{ id: "test.enter", ref }} cameraMoves={cameraMoves} />,
  );

describe("camera move", () => {
  it("animates the backdrop through its keyframes", () => {
    play("hall");
    expect(animate).toHaveBeenCalledWith(
      [
        { offset: 0, transform: "translate(0%, 0%) scale(1)" },
        { offset: 1, transform: "translate(50%, -50%) scale(2)" },
      ],
      expect.objectContaining({ duration: 12000, fill: "forwards" }),
    );
    expect(backdrop()?.style.transform).toBe("translate(0%, 0%) scale(1)");
  });

  it("holds the first keyframe under reduced motion", () => {
    reduced = true;
    play("hall");
    expect(animate).not.toHaveBeenCalled();
    expect(backdrop()?.style.transform).toBe("translate(0%, 0%) scale(1)");
  });

  it("plays no move unless the host asks for it, so the board shows the picture still", () => {
    play("hall", false);
    expect(animate).not.toHaveBeenCalled();
    expect(backdrop()?.style.transform).toBe("");
  });

  it("leaves a picture with no move alone", () => {
    play("still");
    expect(animate).not.toHaveBeenCalled();
    expect(backdrop()?.style.transform).toBe("");
  });
});
