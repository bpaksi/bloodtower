// @vitest-environment jsdom
// The TV's Keeper with the fixture pack's own files (#1378): each of his three lines has its
// recording, its caption and a mouth that shows. The opening plays only two of them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeeperScene } from "./KeeperScene.tsx";

const FACE = join(import.meta.dirname, "../../../../../../packs/fixture/base/assets/keeper");

let seconds = 0;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
    configurable: true,
    get: () => seconds,
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.stubGlobal("fetch", async (url: string) => {
    const file = url.split("/assets/keeper/")[1];
    if (!file?.endsWith(".json")) return { ok: false, status: 404 };
    const json: unknown = JSON.parse(readFileSync(join(FACE, file), "utf8"));
    return { ok: true, status: 200, json: async () => json };
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLMediaElement.prototype, "currentTime");
});

describe("the Keeper on the TV", () => {
  it.each([
    [0, "ts-keeper-001", "Light them if you can. The key is at the bottom. It always is."],
    [1, "ts-keeper-002", "Mind the third step. It remembers everyone who ever fell on it."],
    [2, "ts-keeper-003", "Go on, then. I'll keep the lamp lit until you're back. I always do."],
  ])("speaks line %i with its recording, caption and mouth", async (keeperLine, id, words) => {
    seconds = 0;
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(createElement(KeeperScene, { keeperLine })));
    const audio = await vi.waitFor(() => {
      const found = host.querySelector("audio");
      if (!found) throw new Error("no face yet");
      return found;
    });
    await act(async () => undefined);
    expect(audio.getAttribute("src")).toContain(`/assets/keeper/lines/${id}.m4a`);
    expect(host.querySelector("[data-board-caption]")?.textContent).toBe(`The Keeper: ${words}`);

    const { mouthCues } = JSON.parse(readFileSync(join(FACE, `lines/${id}.json`), "utf8")) as {
      mouthCues: { start: number; end: number; value: string }[];
    };
    const at = (spoken: boolean) => {
      const cue = mouthCues.find(({ value }) => (value !== "X") === spoken);
      if (!cue) throw new Error("no such cue");
      seconds = (cue.start + cue.end) / 2;
      act(() => {
        audio.dispatchEvent(new Event("seeked"));
      });
      return host.querySelector<HTMLElement>("[data-mouth]")?.style.visibility;
    };
    expect(at(true)).toBe("visible");
    expect(at(false)).toBe("hidden");

    act(() => root.unmount());
    host.remove();
  });
});
