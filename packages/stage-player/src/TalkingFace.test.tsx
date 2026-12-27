// @vitest-environment jsdom
// The Keeper's face (#1336) against what asset-studio's player showed for the same timing files.
// `keeper-letters.fixture.json` was written with that player (0.5.0) before it went: for each of his
// lines the cues, and the mouth just before, at and after every edge.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { avatarManifestSchema, rhubarbSchema } from "./avatar.ts";
import recorded from "./keeper-letters.fixture.json";
import { shapeAt } from "./lipsync.ts";
import { TalkingFace } from "./TalkingFace.tsx";

type Row = [number, number, string];
const lines = Object.entries(recorded) as unknown as [
  string,
  { cues: Row[]; letters: [number, string][] },
][];
const rhubarb = (cues: Row[]) => ({
  metadata: { soundFile: "a.wav", duration: 9 },
  mouthCues: cues.map(([start, end, value]) => ({ start, end, value })),
});
const manifest = (id: string, text = "Go on. [pause 0.5] I'll wait.") =>
  avatarManifestSchema.parse({
    id,
    name: "The Keeper",
    portrait: "portrait.png",
    anchor: "anchor.json",
    mouths: Object.fromEntries(
      [..."XABCDEFGH"].map((s) => [s, `mouths/${s === "H" ? "B" : s}.png`]),
    ),
    lines: ["one", "two"].map((line_id) => ({
      line_id,
      text,
      audio: `${line_id}.m4a`,
      timing: `${line_id}.json`,
    })),
  });

let clock: { currentTime: number; paused: boolean; ended: boolean };
let frames: (() => void)[];
let play: Mock<() => Promise<void>>;
let answers: (url: string) => unknown;
const asked = vi.fn();
beforeEach(() => {
  clock = { currentTime: 0, paused: false, ended: false };
  frames = [];
  play = vi.fn(async () => undefined);
  asked.mockClear();
  answers = () => rhubarb([[0, 1, "D"]]);
  for (const key of ["currentTime", "paused", "ended"] as const)
    Object.defineProperty(HTMLMediaElement.prototype, key, {
      configurable: true,
      get: () => clock[key],
    });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => play());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.stubGlobal("requestAnimationFrame", (step: () => void) => frames.push(step));
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
  vi.stubGlobal("fetch", async (url: string) => {
    asked(url);
    const answer = answers(url);
    return { ok: answer !== undefined, status: 404, json: async () => answer };
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const key of ["currentTime", "paused", "ended"])
    Reflect.deleteProperty(HTMLMediaElement.prototype, key);
});

const show = async (id: string, props: Partial<Parameters<typeof TalkingFace>[0]> = {}) => {
  const face = manifest(id);
  const onError = vi.fn();
  const onEnd = vi.fn();
  const at = (lineId: string) => (
    <TalkingFace
      manifest={face}
      lineId={lineId}
      baseUrl={`/${id}`}
      onError={onError}
      onEnd={onEnd}
      {...props}
    />
  );
  const view = render(at("one"));
  await act(async () => undefined);
  const figure = () => view.container.querySelector("figure") as HTMLElement;
  const audio = () => view.container.querySelector("audio") as HTMLAudioElement;
  return {
    ...view,
    onError,
    onEnd,
    audio,
    figure,
    line: async (lineId: string) => {
      view.rerender(at(lineId));
      await act(async () => undefined);
    },
    letter: () => figure().dataset.letter,
    /** The mouth pictures on show. */
    mouths: () =>
      [...figure().querySelectorAll<HTMLElement>("img[aria-hidden]")]
        .filter((img) => img.style.visibility === "visible")
        .map((img) => img.getAttribute("src")),
    go: (seconds: number) => {
      clock.currentTime = seconds;
      act(() => {
        for (const step of frames.splice(0)) step();
      });
    },
  };
};

describe("the Keeper's mouth", () => {
  it.each(lines)("is as asset-studio's player had it in %s", (_, { cues, letters }) => {
    const read = rhubarbSchema
      .parse(rhubarb(cues))
      .mouthCues.map(({ start, end, value }) => ({ time: start, end, shape: value }));
    expect(letters.map(([seconds]) => [seconds, shapeAt(read, seconds, "X")])).toEqual(letters);
  });

  it("follows the sound, rests between cues, and once the sound has ended", async () => {
    answers = () =>
      rhubarb([
        [0.5, 1, "D"],
        [2, 9, "H"],
      ]);
    const face = await show("gaps");
    expect(face.letter()).toBe("X");
    expect(face.mouths()).toEqual(["/gaps/mouths/X.png"]);
    fireEvent.playing(face.audio());
    const seen = [0, 0.5, 0.99, 1, 1.5, 2].map((seconds) => {
      face.go(seconds);
      return face.letter();
    });
    expect(seen).toEqual(["X", "D", "D", "X", "X", "H"]);
    expect(face.mouths()).toEqual(["/gaps/mouths/B.png"]);

    // Its clock may stand inside the last cue.
    clock.ended = true;
    fireEvent.ended(face.audio());
    expect(face.letter()).toBe("X");
    expect(face.onEnd).toHaveBeenCalledOnce();
    expect(face.onError).not.toHaveBeenCalled();
  });

  it("starts a new line from rest, on the same audio element", async () => {
    const face = await show("next");
    const audio = face.audio();
    fireEvent.playing(audio);
    expect(face.letter()).toBe("D");
    clock.paused = true;
    await face.line("two");
    expect(face.audio()).toBe(audio);
    expect(audio.getAttribute("src")).toBe("/next/two.m4a");
    expect(face.letter()).toBe("X");
    expect(play).toHaveBeenCalledTimes(2);
  });
});

describe("its timing files", () => {
  it("are read once for the page", async () => {
    (await show("once")).unmount();
    expect(asked.mock.calls.flat()).toEqual(["/once/one.json", "/once/two.json"]);
    const again = await show("once");
    expect(asked).toHaveBeenCalledTimes(2);
    fireEvent.playing(again.audio());
    expect(again.letter()).toBe("D");
  });

  it.each([
    ["missing", undefined, "HTTP 404"],
    [
      "out of order",
      rhubarb([
        [0, 2, "D"],
        [1, 3, "A"],
      ]),
      "before cue 0 ends",
    ],
  ])("say so when one is %s, and are tried again by the next face", async (name, bad, why) => {
    const id = name.replaceAll(" ", "-");
    answers = (url) => (url.endsWith("one.json") ? bad : rhubarb([[0, 1, "D"]]));
    const face = await show(id);
    expect(face.onError).toHaveBeenCalledOnce();
    expect(face.onError.mock.calls[0]?.[0].message).toContain("timing for one could not be loaded");
    expect(face.onError.mock.calls[0]?.[0].message).toContain(why);
    face.unmount();
    answers = () => rhubarb([[0, 1, "D"]]);
    const again = await show(id);
    expect(again.onError).not.toHaveBeenCalled();
    fireEvent.playing(again.audio());
    expect(again.letter()).toBe("D");
  });
});

describe("its sound", () => {
  it("asks for a tap when the browser wants one", async () => {
    play.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    const face = await show("tap");
    fireEvent.click(face.getByRole("button", { name: "Play The Keeper" }));
    await act(async () => undefined);
    expect(face.queryByRole("button")).toBeNull();
    expect(play).toHaveBeenCalledTimes(2);
    expect(face.onError).not.toHaveBeenCalled();
  });

  it("says what went wrong, and nothing for a line that was stopped", async () => {
    play.mockRejectedValueOnce(new DOMException("stopped", "AbortError"));
    const face = await show("sound");
    expect(face.onError).not.toHaveBeenCalled();
    fireEvent.error(face.audio());
    expect(face.onError.mock.calls[0]?.[0].message).toContain("audio could not be played");
    await face.line("three");
    expect(face.onError.mock.calls[1]?.[0].message).toContain('"three" is not in manifest');
  });

  it("has its caption beside it, without the pause", async () => {
    const face = await show("caption");
    expect(face.container.querySelector("figcaption")?.textContent).toBe("Go on. I'll wait.");
    expect(face.figure().dataset.talkingAvatar).toBe("caption");
  });
});

describe("a face's manifest", () => {
  const good = JSON.parse(JSON.stringify(manifest("keeper")));
  it.each([
    ["a path out of the folder", { portrait: "../x.png" }],
    ["an address", { portrait: "https://a.example/x.png" }],
    ["a mouth that is missing", { mouths: { X: "x.png" } }],
    ["a line twice", { lines: [good.lines[0], good.lines[0]] }],
    ["a mouth mode that nothing draws", { mouthMode: "overlay" }],
  ])("refuses %s", (_, patch) => {
    expect(avatarManifestSchema.safeParse(good).success).toBe(true);
    expect(avatarManifestSchema.safeParse({ ...good, ...patch }).success).toBe(false);
  });
});
