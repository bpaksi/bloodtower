import type { RuntimePack } from "@dark-tower/pack-core";
import { planAsset, resolveSpeaker } from "@dark-tower/stage-player";
import type { StageBeatView } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import {
  pinnedStageLibrary,
  silentArrivalLibrary,
  stageLibraryFor,
  timelineNow,
} from "./StageLayer.tsx";

/* #956: the Story board's StagePlayer library from a compiled pack. */

const manifest = {
  assets: {
    "bd.north": { type: "atomic", kind: "image", file: "media/test/assets/bd north.webp" },
    "line.caption": { type: "atomic", kind: "caption", text: "The roads are closed." },
  },
  characters: { narrator: { name: "The Narrator", presentation: { default: {} } } },
} as unknown as RuntimePack;

describe("stageLibraryFor (#956)", () => {
  it("resolves media on the host's pack route, each path part encoded", () => {
    const library = stageLibraryFor("test", manifest, "http://host:4788");
    expect(library.resolveUrl?.("media/test/assets/bd north.webp")).toBe(
      "http://host:4788/packs/test/media/media/test/assets/bd%20north.webp",
    );
    expect(library.characters).toBe(manifest.characters);
  });

  it("carries no caption text: the board draws narration captions itself", () => {
    const library = stageLibraryFor("test", manifest, "");
    expect(library.assets["line.caption"]).toMatchObject({ type: "atomic", kind: "caption" });
    expect((library.assets["line.caption"] as { text?: string }).text).toBeUndefined();
    expect(library.assets["bd.north"]).toEqual(manifest.assets["bd.north"]);
  });
});

describe("silentArrivalLibrary (#1183)", () => {
  const library = stageLibraryFor(
    "test",
    {
      assets: {
        bd: { type: "atomic", kind: "image", file: "bd.webp" },
        vo: { type: "atomic", kind: "voice", file: "vo.ogg" },
        say: { type: "composite", layers: { speaker: { character: "narrator" }, voice: "vo" } },
        scene: {
          type: "chain",
          ambient: "wind",
          steps: [
            { ref: "bd", transition: "fade" },
            { ref: "say", transition: "wait" },
          ],
        },
        talk: { type: "chain", steps: [{ ref: "vo", transition: "wait" }] },
      },
      characters: {},
    } as unknown as RuntimePack,
    "",
  );

  it("keeps the picture and the sound under it, and drops the step that speaks", () => {
    const scene = silentArrivalLibrary(library, "scene").assets.scene;
    expect(scene).toEqual({
      type: "chain",
      ambient: "wind",
      steps: [{ ref: "bd", transition: "fade" }],
    });
    expect(library.assets.scene).toMatchObject({ steps: [{ ref: "bd" }, { ref: "say" }] });
  });

  it("drops a timeline's lines and mouths, and keeps one that only speaks (#1295)", () => {
    const spoken = [
      { id: "l", track: "dialogue", voice: "vo", startMs: 0, durationMs: 100 },
      { id: "m", track: "mouth", follows: "l", character: "narrator" },
    ];
    const road = { id: "p", track: "picture", ref: "bd", startMs: 0, durationMs: 900 };
    const own = {
      ...library,
      assets: {
        ...library.assets,
        both: { type: "timeline", durationMs: 900, clips: [road, ...spoken] },
        words: { type: "timeline", durationMs: 900, clips: spoken },
      } as unknown as typeof library.assets,
    };
    expect(silentArrivalLibrary(own, "both").assets.both).toMatchObject({ clips: [road] });
    expect(silentArrivalLibrary(own, "words")).toBe(own);
    expect(timelineNow(own, { seq: 4, ref: "both" })).toEqual({
      seq: 4,
      lines: true,
      picture: true,
      line: null,
    });
    // Without its lines it leaves the band to the narration.
    expect(timelineNow(silentArrivalLibrary(own, "both"), { seq: 4, ref: "both" })?.lines).toBe(
      false,
    );
    expect(timelineNow(own, { seq: 4, ref: "scene" })).toBeNull();
    expect(timelineNow(own, { seq: 4, ref: null })).toBeNull();
  });

  it("follows an ending: the next beat is silent too, and a page that opens late knows its words (#1324)", () => {
    const road = { id: "p", track: "picture", ref: "bd", startMs: 0, durationMs: 900 };
    const line = { id: "l", track: "dialogue", caption: "c", startMs: 0, durationMs: 900 };
    const own = {
      ...library,
      assets: {
        ...library.assets,
        first: {
          type: "timeline",
          durationMs: 900,
          clips: [road],
          ending: { kind: "go-to", beat: "second" },
        },
        second: { type: "timeline", durationMs: 900, clips: [road, line] },
      } as unknown as typeof library.assets,
    };
    const lines = (from: typeof own, elapsedMs?: number) =>
      timelineNow(from, { seq: 4, ref: "first" }, elapsedMs)?.lines;
    expect(lines(own)).toBe(false);
    expect(lines(own, 1_000)).toBe(true);
    const silent = silentArrivalLibrary(own, "first") as typeof own;
    expect(lines(silent, 1_000)).toBe(false);
    expect(silent.assets.first).toBe(own.assets.first);
  });

  it("leaves a scene with nothing else, one asset, and no scene at all as they are", () => {
    for (const ref of ["talk", "bd", "constructor", null]) {
      expect(silentArrivalLibrary(library, ref)).toBe(library);
    }
  });
});

/* Review B round 1: the board plays the host's draws, never a fresh bag of its own (ADR 0005). */
const pooled = {
  id: "test",
  assets: {
    "bd.a": { type: "atomic", kind: "image", file: "media/test/a.webp" },
    "bd.b": { type: "atomic", kind: "image", file: "media/test/b.webp" },
    "bd.c": { type: "atomic", kind: "image", file: "media/test/c.webp" },
    "pool.bd": {
      type: "pool",
      refs: ["bd.a", "bd.b", "bd.c"],
      mode: "shuffle-bag",
      replace: false,
    },
    "vo.line": { type: "atomic", kind: "voice", file: "media/test/line.m4a" },
    "say.warden": {
      type: "composite",
      layers: {
        backdrop: "pool.bd",
        speaker: { character: "warden", mood: "enraged" },
        voice: "vo.line",
      },
    },
    "por.1": { type: "atomic", kind: "portrait", file: "media/test/por1.png" },
    "por.2": { type: "atomic", kind: "portrait", file: "media/test/por2.png" },
    "por.3": { type: "atomic", kind: "portrait", file: "media/test/por3.png" },
    "mouth.1": { type: "atomic", kind: "mouth_set", file: "media/test/m1.png" },
    "mouth.2": { type: "atomic", kind: "mouth_set", file: "media/test/m2.png" },
    "anchor.1": { type: "atomic", kind: "image", file: "media/test/an1.png" },
    "anchor.2": { type: "atomic", kind: "image", file: "media/test/an2.png" },
  },
  characters: {
    warden: {
      name: "The Warden",
      presentation: {
        default: {
          portrait: { type: "pool", refs: ["por.1"], mode: "shuffle-bag", replace: false },
          mouths: { type: "pool", refs: ["mouth.1"], mode: "shuffle-bag", replace: false },
          anchor: { type: "pool", refs: ["anchor.1"], mode: "shuffle-bag", replace: false },
        },
        moods: {
          enraged: {
            portrait: {
              type: "pool",
              refs: ["por.2", "por.3"],
              mode: "shuffle-bag",
              replace: false,
            },
            mouths: {
              type: "pool",
              refs: ["mouth.1", "mouth.2"],
              mode: "shuffle-bag",
              replace: false,
            },
          },
        },
      },
    },
  },
} as unknown as RuntimePack;

/** The host's picks for a run of beats on the same pool: one full bag, then the next starts. */
const HOST_PICKS: StageBeatView["picks"][] = [
  ["bd.b", "por.3", "mouth.2", "anchor.1"],
  ["bd.c", "por.2", "mouth.1", "anchor.1"],
  ["bd.a", "por.3", "mouth.1", "anchor.1"],
  ["bd.c", "por.2", "mouth.2", "anchor.1"],
].map(([backdrop, portrait, mouths, anchor]) => ({
  assets: { "pool.bd": backdrop as string },
  characters: {
    warden: {
      mood: "enraged",
      portrait: portrait as string,
      mouths: mouths as string,
      anchor: anchor as string,
    },
  },
}));

describe("pinnedStageLibrary (#956, ADR 0005)", () => {
  const base = stageLibraryFor("test", pooled, "");

  it("plays the host's backdrop, portrait, mouths and anchor on every beat of a pool", () => {
    HOST_PICKS.forEach((picks, index) => {
      const library = pinnedStageLibrary(base, picks);
      // The board's own seed and variant, as StageLayer passes them: they no longer matter.
      const opts = { seed: `test:${index + 1}`, variant: 0 };
      const plan = planAsset(library, "say.warden", opts);
      expect(plan.issues).toEqual([]);
      expect(plan.steps[0]?.backdrop?.id).toBe(picks.assets["pool.bd"]);
      const speaker = resolveSpeaker(library, { character: "warden", mood: "enraged" }, opts);
      const chosen = picks.characters.warden;
      expect(speaker.speaker?.portrait?.id).toBe(chosen?.portrait);
      expect(speaker.speaker?.mouths?.id).toBe(chosen?.mouths);
      expect(speaker.speaker?.anchor?.id).toBe(chosen?.anchor);
      // The mood had its own portrait: it is not marked as fallen back.
      expect(speaker.speaker?.moodFellBack).toBe(false);
    });
  });

  it("keeps each mood's picks when a timeline has several (#1295)", () => {
    const library = pinnedStageLibrary(base, {
      assets: {},
      characters: {
        warden: {
          mood: "enraged",
          portrait: "por.3",
          mouths: "mouth.2",
          anchor: "anchor.1",
          moods: [{ mood: null, portrait: "por.1", mouths: "mouth.1", anchor: "anchor.2" }],
        },
      },
    });
    const shown = (mood?: string) => {
      const { speaker } = resolveSpeaker(library, { character: "warden", mood });
      return [speaker?.portrait?.id, speaker?.mouths?.id, speaker?.anchor?.id];
    };
    expect(shown("enraged")).toEqual(["por.3", "mouth.2", "anchor.1"]);
    expect(shown()).toEqual(["por.1", "mouth.1", "anchor.2"]);
  });

  it("without the pins the board draws its own: it does not follow the host's bag", () => {
    const own = HOST_PICKS.map(
      (_, index) =>
        planAsset(base, "say.warden", { seed: `test:${index + 1}`, variant: 0 }).steps[0]?.backdrop
          ?.id,
    );
    expect(own).not.toEqual(HOST_PICKS.map((picks) => picks.assets["pool.bd"]));
  });

  it("leaves the pack's library as it is, and an empty draw stays empty", () => {
    const library = pinnedStageLibrary(base, {
      assets: { "pool.bd": "bd.a" },
      characters: { warden: { mood: null, portrait: null, mouths: "mouth.1", anchor: null } },
    });
    expect(base.assets["pool.bd"]).toMatchObject({ refs: ["bd.a", "bd.b", "bd.c"] });
    expect(library.assets["pool.bd"]).toMatchObject({ refs: ["bd.a"] });
    const speaker = resolveSpeaker(library, { character: "warden" });
    expect(speaker.speaker?.portrait).toBeUndefined();
    expect(speaker.speaker?.mouths?.id).toBe("mouth.1");
  });
});
