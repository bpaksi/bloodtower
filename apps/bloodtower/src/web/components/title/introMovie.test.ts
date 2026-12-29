import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { RuntimePack } from "@dark-tower/pack-core";
import { describe, expect, it, vi } from "vitest";
import {
  createIntroBeatHandlers,
  INTRO_BEAT,
  INTRO_CAPTIONS_URL,
  INTRO_MOVIE_URL,
  introLibraryFor,
  introTimelineAction,
  pickIntroSource,
} from "./introMovie.ts";

const PUBLIC_ROOT = resolve(import.meta.dirname, "../../../../public");

const makeBaseManifest = (
  overrides: {
    assets?: RuntimePack["assets"];
    beats?: RuntimePack["beats"];
    incompleteBeats?: RuntimePack["incompleteBeats"];
  } = {},
): RuntimePack =>
  ({
    format: "pack-v3-runtime",
    id: "base",
    version: "1.0.0",
    name: "Base",
    compiledFrom: ["base"],
    characters: {},
    quests: {},
    assets: {
      tower: { type: "atomic", kind: "image", file: "media/base/tower.webp" },
      cap: {
        type: "atomic",
        kind: "caption",
        text: "(whisper) I watched. [pause 0.5] I have always watched.",
      },
      landing: {
        type: "timeline",
        durationMs: 4000,
        clips: [{ id: "lp1", track: "picture", ref: "tower", startMs: 0, durationMs: 4000 }],
        ending: { kind: "loop" },
      },
      intro: {
        type: "timeline",
        durationMs: 4000,
        clips: [
          { id: "p1", track: "picture", ref: "tower", startMs: 0, durationMs: 4000 },
          { id: "d1", track: "dialogue", caption: "cap", startMs: 500, durationMs: 2000 },
        ],
        ending: { kind: "go-to", beat: "landing" },
      },
      ...overrides.assets,
    },
    beats: overrides.beats ?? {
      story: [],
      base: [
        { id: "shell-landing", beat: "shell.landing", pool: { refs: ["landing"] } },
        { id: "shell-intro", beat: INTRO_BEAT, pool: { refs: ["intro"] } },
      ],
    },
    ...(overrides.incompleteBeats ? { incompleteBeats: overrides.incompleteBeats } : {}),
  }) as unknown as RuntimePack;

describe("landing intro movie", () => {
  it("points to static assets under /landing/ that exist on disk", () => {
    expect(INTRO_MOVIE_URL).toBe("/landing/intro.mp4");
    expect(INTRO_CAPTIONS_URL).toBe("/landing/intro.vtt");
    expect(existsSync(resolve(PUBLIC_ROOT, INTRO_MOVIE_URL.slice(1)))).toBe(true);
    expect(existsSync(resolve(PUBLIC_ROOT, INTRO_CAPTIONS_URL.slice(1)))).toBe(true);
  });

  it("introLibraryFor preserves captions cleaned through displayCaption ([pause N] and style stripped)", () => {
    const manifest = makeBaseManifest();
    const lib = introLibraryFor(manifest, "http://127.0.0.1:4788");
    const cap = lib.assets.cap;
    expect(cap?.type === "atomic" ? cap.text : undefined).toBe("I watched. I have always watched.");
  });

  it("pickIntroSource latches movie when loading, failed, missing, unfinished, incomplete, or missing first picture", () => {
    expect(pickIntroSource(null)).toEqual({ kind: "movie" });
    expect(pickIntroSource("failed")).toEqual({ kind: "movie" });

    const unbound = makeBaseManifest({ beats: { story: [], base: [] } });
    expect(
      pickIntroSource({ manifest: unbound, introLibrary: introLibraryFor(unbound, "") }),
    ).toEqual({ kind: "movie" });

    const unfinished = makeBaseManifest({
      assets: {
        tower: { type: "atomic", kind: "image", file: "media/base/tower.webp", missing: true },
      },
    });
    expect(
      pickIntroSource({ manifest: unfinished, introLibrary: introLibraryFor(unfinished, "") }),
    ).toEqual({ kind: "movie" });

    const incomplete = makeBaseManifest({ incompleteBeats: [INTRO_BEAT] });
    expect(
      pickIntroSource({ manifest: incomplete, introLibrary: introLibraryFor(incomplete, "") }),
    ).toEqual({ kind: "movie" });

    const noPicture = makeBaseManifest({
      assets: {
        intro: { type: "timeline", durationMs: 4000, clips: [] },
      },
    });
    expect(
      pickIntroSource({ manifest: noPicture, introLibrary: introLibraryFor(noPicture, "") }),
    ).toEqual({ kind: "movie" });
  });

  it("pickIntroSource selects beat with resolved painting URL (direct or pooled) when ready", () => {
    const manifest = makeBaseManifest();
    const introLibrary = introLibraryFor(manifest, "http://127.0.0.1:4788");
    const picked = pickIntroSource({ manifest, introLibrary });
    expect(picked).toEqual({
      kind: "beat",
      ref: "intro",
      landingRef: "landing",
      painting: "http://127.0.0.1:4788/packs/base/media/media/base/tower.webp",
      library: introLibrary,
    });

    // Pooled first picture resolves via planAsset.
    const pooled = makeBaseManifest({
      assets: {
        picPool: { type: "pool", refs: ["tower"], mode: "shuffle-bag", replace: false },
        intro: {
          type: "timeline",
          durationMs: 4000,
          clips: [{ id: "p1", track: "picture", ref: "picPool", startMs: 0, durationMs: 4000 }],
        },
      },
    });
    const pooledLib = introLibraryFor(pooled, "http://127.0.0.1:4788");
    expect(pickIntroSource({ manifest: pooled, introLibrary: pooledLib })).toMatchObject({
      kind: "beat",
      ref: "intro",
      painting: "http://127.0.0.1:4788/packs/base/media/media/base/tower.webp",
    });
  });

  it("introTimelineAction distinguishes fatal, go-to landing close, and continue", () => {
    expect(introTimelineAction(undefined, "landing")).toBe("fatal");
    expect(introTimelineAction({ id: "landing", over: true }, "landing")).toBe("close");
    expect(introTimelineAction({ id: "intro-part-2", over: true }, "landing")).toBe("continue");
    expect(introTimelineAction({ id: "landing", over: false }, "landing")).toBe("continue");
    expect(introTimelineAction({ id: "intro" }, undefined)).toBe("continue");
  });

  it("createIntroBeatHandlers keeps fatal error on screen even when StagePlayer fires start and end right after onTimeline(undefined)", () => {
    const onStart = vi.fn();
    const onClose = vi.fn();
    const onFatal = vi.fn();
    const handlers = createIntroBeatHandlers({
      landingRef: "landing",
      onStart,
      onClose,
      onFatal,
    });

    // Exact StagePlayer order for a ref with no timeline before React unmounts it:
    handlers.onTimeline(undefined);
    handlers.onBeatStart();
    handlers.onBeatEnd();

    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(onFatal).toHaveBeenCalledWith("no-timeline");
    expect(onStart).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("createIntroBeatHandlers guards against start/end after first-picture load failure and handles normal completion", () => {
    const onStart = vi.fn();
    const onClose = vi.fn();
    const onFatal = vi.fn();
    const failed = createIntroBeatHandlers({ landingRef: "landing", onStart, onClose, onFatal });
    failed.onPaintingError();
    failed.onBeatStart();
    failed.onBeatEnd();
    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(onFatal).toHaveBeenCalledWith("picture-load");
    expect(onStart).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    const ok = createIntroBeatHandlers({ landingRef: "landing", onStart, onClose, onFatal });
    ok.onTimeline({ id: "intro" });
    ok.onBeatStart();
    ok.onTimeline({ id: "landing", over: true });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
