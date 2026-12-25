// @vitest-environment jsdom
// A mouth that talks in a picture (#1279): its place, its map, and when it stays closed.
import type { Presentation, RuntimeAsset, Talk } from "@dark-tower/pack-core";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeCard } from "./living/gl.fixture.ts";
import type { StageLibrary } from "./plan.ts";
import { TimelinePlayer } from "./TimelinePlayer.tsx";
import { beat, line, picture } from "./timeline.fixture.ts";

const pool = (...refs: string[]) => ({
  type: "pool" as const,
  refs,
  mode: "shuffle-bag" as const,
  replace: false,
});
const tomas: Presentation = {
  default: { portrait: pool("face"), mouths: pool(), anchor: pool() },
  moods: {},
};
const place: Talk = { x: 0.5, y: 0.4, width: 0.04, tilt: -6, chin: 0.5, mouths: "tomas-mouths" };
const map = {
  sha256: "0".repeat(64),
  seconds: 4,
  shapes: [
    { shape: "X", start: 0, end: 0.5 },
    { shape: "D", start: 0.5, end: 2 },
    { shape: "H", start: 2, end: 4 },
  ],
};
const layer = (name: string, travel: number, more = {}) => ({
  name,
  file: `${name}.webp`,
  travel,
  ...more,
});
const STACK = [layer("back", 0), layer("road", 0.2), layer("near", 0.3)];

type Setup = {
  talk?: Partial<Talk> | null;
  voice?: object;
  picture?: object;
  frames?: 4 | 8;
};
const library = ({ talk = {}, voice = {}, picture = {}, frames = 8 }: Setup = {}): StageLibrary => {
  const assets: Record<string, object> = {
    "img-a": {
      kind: "image",
      file: "a.webp",
      ...(talk === null ? {} : { talks: { tomas: { ...place, ...talk } } }),
      ...picture,
    },
    "img-b": { kind: "image", file: "b.webp" },
    "vo-one": { kind: "voice", file: "one.wav", mouth_map: "one.json", ...voice },
    "cap-one": { kind: "caption", text: "Winter." },
    "tomas-mouths": { kind: "mouth_set", file: "mouths.png", frames },
    face: { kind: "portrait", file: "face.png" },
  };
  return {
    assets: Object.fromEntries(
      Object.entries(assets).map(([id, more]) => [id, { type: "atomic", ...more }]),
    ) as unknown as Record<string, RuntimeAsset>,
    characters: { tomas: { presentation: tomas } },
    resolveUrl: (file) => `/p/${file}`,
  };
};
const talks = { id: "m", track: "mouth", follows: "one", character: "tomas" };
const TOMAS = beat(10_000, picture("a", 0, 10_000), line("one", 1000, 4000), talks);

let answer: () => Response;
const asked: string[] = [];
beforeEach(() => {
  asked.length = 0;
  answer = () => Response.json(map);
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return answer();
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The desk at one moment: paused, so the clock says where the voice is. */
const at = async (ms: number, lib = library(), timeline = TOMAS, more = {}) => {
  const errors: string[] = [];
  const view = render(
    <TimelinePlayer
      timeline={timeline}
      library={lib}
      playing={false}
      atMs={ms}
      onError={(message, code) => errors.push(`${code} ${message}`)}
      {...more}
    />,
  );
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  return { errors, view };
};
const mouth = () => document.querySelector<HTMLElement>(".stage-talk");
/** Which mouth shows, or nothing when it is closed. */
const shown = () =>
  mouth()?.style.opacity === "1" ? Number(mouth()?.dataset.mouthFrame) : undefined;

describe("a mouth in a scene", () => {
  it("follows the recording's map, on its place in the picture, with no portrait over it", async () => {
    const { errors } = await at(2000);
    expect(asked).toEqual(["/p/one.json"]);
    expect(shown()).toBe(3);
    expect(mouth()?.style).toMatchObject({ left: "50%", top: "40%", width: "4%" });
    expect(mouth()?.style.transform).toContain("rotate(-6deg)");
    expect(mouth()?.parentElement?.style.clipPath).toBe("inset(0 0 50% 0)");
    const strip = mouth()?.querySelector("img");
    expect(strip?.getAttribute("src")).toBe("/p/mouths.png");
    expect(strip?.style).toMatchObject({ width: "800%", transform: "translateX(-37.5%)" });
    expect(document.querySelector(".stage-speaker")).toBeNull();
    expect(errors).toEqual([]);
  });

  it("goes on to the next shape, and closes before and after its line", async () => {
    for (const [ms, frame] of [
      [500, undefined],
      [1200, 0],
      [3500, 7],
      [5500, undefined],
    ] as const) {
      await at(ms);
      expect(shown(), `${ms} ms`).toBe(frame);
      cleanup();
    }
  });

  it("stays closed on another speaker's words, and while nobody has set the times", async () => {
    const parts = [
      { who: "narrator", startMs: 0, endMs: 1500 },
      { who: "tomas", startMs: 1500, endMs: 4000 },
    ];
    await at(2000, library({ voice: { parts } }));
    expect(shown()).toBeUndefined();
    cleanup();
    await at(2600, library({ voice: { parts } }));
    expect(shown()).toBe(3);
    cleanup();
    await at(2600, library({ voice: { parts: parts.map(({ who }) => ({ who })) } }));
    expect(shown()).toBeUndefined();
  });

  it("stays closed without a map, turned off, waiting for a look, or still for this line", async () => {
    await at(2000, library({ voice: { mouth_map: undefined } }));
    expect(shown()).toBeUndefined();
    for (const talk of [{ off: true }, { check: true }, { mouths: undefined }]) {
      cleanup();
      await at(2000, library({ talk }));
      expect(shown()).toBeUndefined();
      expect(document.querySelector(".stage-speaker")).toBeNull();
    }
    cleanup();
    const still = beat(
      10_000,
      picture("a", 0, 10_000),
      { ...line("one", 1000, 4000), still: true },
      talks,
    );
    await at(2000, library(), still);
    expect(shown()).toBeUndefined();
  });

  it("says so when a map cannot be read, and keeps the mouth closed", async () => {
    answer = () => new Response("no", { status: 404 });
    const { errors } = await at(2000);
    expect(errors).toEqual([expect.stringContaining("STAGE_VOICE_TIMING")]);
    expect(shown()).toBeUndefined();
  });

  it("plays an old set of four", async () => {
    await at(3500, library({ frames: 4 }));
    expect(shown()).toBe(1);
    expect(mouth()?.querySelector("img")?.style.width).toBe("400%");
  });

  it("moves with its image of a stack, under the nearer ones, at both ends of a movement", async () => {
    const lib = library({ talk: { image: 1 }, picture: { stack: STACK } });
    const moved = beat(
      10_000,
      picture("a", 0, 10_000),
      { id: "go", track: "camera", picture: "a", fit: true, move: "drift-right" },
      line("one", 0, 10_000),
      talks,
    );
    const places = new Set<string>();
    for (const ms of [0, 4000, 9999]) {
      await at(ms, lib, moved);
      const all = [...(document.querySelector(".stage-picture")?.children ?? [])] as HTMLElement[];
      expect(all.map((el) => el.className || el.getAttribute("src"))).toEqual([
        "/p/back.webp",
        "/p/road.webp",
        "stage-carrier",
        "/p/near.webp",
      ]);
      expect(all[2]?.style.transform).toBe(all[1]?.style.transform);
      places.add(all[2]?.style.transform ?? "");
      cleanup();
    }
    expect(places.size).toBe(3);
    // Held still, as for a person who asked for less motion, it is on its place too.
    await at(4000, lib, moved, { reducedMotion: true });
    const [, road, carrier] = [...(document.querySelector(".stage-picture")?.children ?? [])];
    expect((carrier as HTMLElement).style.transform).toBe((road as HTMLElement).style.transform);
  });

  it("shows the portrait only for somebody who is nowhere in the picture", async () => {
    await at(2000, library({ talk: null }));
    expect(document.querySelector(".stage-speaker")).not.toBeNull();
    cleanup();
    // The next picture has no place for them, and the line is over: no portrait comes up.
    const two = beat(
      10_000,
      picture("a", 0, 6000),
      picture("b", 6000, 4000),
      line("one", 1000, 4000),
      talks,
    );
    await at(7000, library(), two);
    expect(document.querySelector(".stage-speaker")).toBeNull();
  });

  it("asks again when a corrected word gives the recording another map", async () => {
    const { view } = await at(2000);
    const next = library({ voice: { mouth_map: "two.json" } });
    answer = () => Response.json({ ...map, shapes: [{ shape: "G", start: 0, end: 4 }] });
    view.rerender(<TimelinePlayer timeline={TOMAS} library={next} playing={false} atMs={2000} />);
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
    expect(asked).toEqual(["/p/one.json", "/p/two.json"]);
    expect(shown()).toBe(6);
  });
});

describe("a mouth in a living picture", () => {
  const mist = { id: "fog", track: "visual", kind: "mist", picture: "a" };
  const foggy = beat(10_000, picture("a", 0, 10_000), mist, line("one", 1000, 4000), talks);
  const lib = () => library({ talk: { image: 1 }, picture: { stack: STACK } });

  it("is on the whole painting when there is no graphics card", async () => {
    fakeCard().absent = true;
    await at(2000, lib(), foggy);
    expect(shown()).toBe(3);
    const all = [...(document.querySelector(".stage-picture")?.children ?? [])];
    expect(all.map((el) => el.className || el.getAttribute("src"))).toEqual([
      "/p/a.webp",
      "stage-carrier",
      "stage-living",
    ]);
    vi.restoreAllMocks();
  });

  it("has its strip fetched for the graphics card before it opens", async () => {
    fakeCard();
    const wanted: string[] = [];
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 1600;
        naturalHeight = 900;
        onload?: () => void;
        set src(url: string) {
          wanted.push(url);
          queueMicrotask(() => this.onload?.());
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1280);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(720);
    await at(500, lib(), foggy);
    expect(wanted).toContain("/p/mouths.png");
    expect(document.querySelector(".stage-living[data-drawn]")).not.toBeNull();
    expect(shown()).toBeUndefined();
    cleanup();
    vi.restoreAllMocks();
  });
});

describe("a mouth placed on a portrait", () => {
  it("is drawn on it, and wins over the older set and anchor", async () => {
    const lib = library({ talk: null });
    Object.assign(lib.assets.face as object, { talks: { tomas: place } });
    await at(2000, lib);
    expect(document.querySelector(".stage-speaker .stage-face")?.getAttribute("data-fit")).toBe(
      "contain",
    );
    expect(shown()).toBe(3);
    expect(document.querySelector(".stage-mouth")).toBeNull();
  });
});
