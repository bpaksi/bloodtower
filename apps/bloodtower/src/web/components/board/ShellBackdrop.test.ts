import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BACKGROUND_BEATS, type RuntimePack, sourcePackSchema } from "@dark-tower/pack-core";
import { planAsset } from "@dark-tower/stage-player";
import type { LogPayload } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPageLogSocket } from "../../lib/pageLog.ts";
import { Standby } from "../device/Standby.tsx";
import { KeeperSeal, reportKeeperPortraitError } from "../title/TitleScreen.tsx";
import { BoardBackdrop, GLOW_BEATS, nextTowerGlowState } from "./BoardBackdrop.tsx";
import { BoardBackdropV4 } from "./BoardFrame.tsx";
import { glowLibrary } from "./GlowPainting.tsx";
import { KEEPER_BASE_URL, keeperBaseUrl } from "./keeperLines.ts";
import {
  type PlayShell,
  playShellBeat,
  type Shell,
  ShellBackdrop,
  shellBeat,
} from "./ShellBackdrop.tsx";
import {
  isStagePlaying,
  setStagePlaying,
  stageLibraryFor,
  subscribeStagePlaying,
} from "./StageLayer.tsx";
import { TowerStill } from "./StartupBoard.tsx";

const WEB = resolve(import.meta.dirname, "../..");
const REPO = resolve(WEB, "../../../..");

/** The fixture's base pack, in the shape its compiled manifest has. */
const fixture = (): RuntimePack => {
  const text = readFileSync(join(REPO, "packs/fixture/base/pack.json"), "utf8");
  const source = sourcePackSchema.parse(JSON.parse(text));
  if (source.kind !== "base") throw new Error("not a base pack");
  return {
    ...source,
    beats: { story: [], base: source.beats },
  } as unknown as RuntimePack;
};
const packOf = (manifest: RuntimePack) => ({
  manifest,
  library: stageLibraryFor("base", manifest, "http://host"),
});

describe("the beat behind a page (#1330, #1331)", () => {
  it("is the base pack's timeline, with the address of its first picture", () => {
    const pack = packOf(fixture());
    expect(BACKGROUND_BEATS.map((id) => shellBeat(pack, id))).toEqual(
      ["beat.landing", "beat.tv-waiting", "beat.tv-connected", "beat.tv-idle"].map((ref) => ({
        ref,
        painting: "http://host/packs/base/media/assets/painting.shell.webp",
      })),
    );
  });

  it("is missing in a base pack from before, which is no error", () => {
    const manifest = fixture();
    manifest.beats.base = manifest.beats.base.filter(({ beat }) => !beat.startsWith("shell."));
    expect(shellBeat(packOf(manifest), "shell.landing")).toEqual({
      why: "the base pack binds nothing to shell.landing",
    });
  });

  it("draws nothing while loading, an accessible warning with code without a beat, and else the player", () => {
    const draw = (shell: Shell) =>
      renderToStaticMarkup(createElement(ShellBackdrop, { shell, beat: "shell.landing" }));
    expect(draw({ kind: "loading" })).toBe(
      '<div class="bt-shell-backdrop" aria-hidden="true" data-shell="loading" data-beat="shell.landing"></div>',
    );
    const unbound = draw({ kind: "missing", failed: false });
    expect(unbound).toContain('class="bt-shell-missing"');
    expect(unbound).toContain('data-shell-missing="unbound"');
    expect(unbound).toContain("BT-SHELL-NONE");
    expect(unbound).not.toContain('aria-hidden="true"');
    const failed = draw({ kind: "missing", failed: true });
    expect(failed).toContain('data-shell-missing="failed"');
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("BT-SHELL-LOAD");
    const { library } = packOf(fixture());
    const beat = draw({
      kind: "beat",
      library,
      ref: "beat.landing",
      painting: "/p.webp",
      onPaintingError: () => {},
    });
    expect(beat).toContain('src="/p.webp"');
    expect(beat).toContain("stage-player");
    expect(beat).not.toContain("bt-shell-missing");
  });

  it("renders TowerStill and Standby loading, beat, and missing-pack warning states (#1361)", () => {
    const { library } = packOf(fixture());
    const beatShell: Shell = {
      kind: "beat",
      library,
      ref: "beat.tv-waiting",
      painting: "/packs/base/media/assets/painting.shell.webp",
      onPaintingError: () => {},
    };
    const loadingTower = renderToStaticMarkup(
      createElement(TowerStill, { shell: { kind: "loading" } }),
    );
    expect(loadingTower).toContain("bt-tower-still-loading");
    expect(loadingTower).not.toContain("Base pack artwork unavailable");

    const beatTower = renderToStaticMarkup(createElement(TowerStill, { shell: beatShell }));
    expect(beatTower).toContain('src="/packs/base/media/assets/painting.shell.webp"');

    const missingTower = renderToStaticMarkup(
      createElement(TowerStill, { shell: { kind: "missing", failed: true } }),
    );
    expect(missingTower).toContain('data-tower-still-missing="failed"');
    expect(missingTower).toContain("BT-SHELL-LOAD");

    const beatStandby = renderToStaticMarkup(
      createElement(Standby, { kind: "waiting-tv", shell: beatShell }),
    );
    expect(beatStandby).toContain('class="bt-standby-art-img"');
    expect(beatStandby).toContain('src="/packs/base/media/assets/painting.shell.webp"');
    expect(beatStandby).not.toContain("data-standby-missing");

    const missingStandby = renderToStaticMarkup(
      createElement(Standby, { kind: "waiting-tv", shell: { kind: "missing", failed: false } }),
    );
    expect(missingStandby).toContain('data-standby-missing="unbound"');
    expect(missingStandby).toContain("BT-SHELL-NONE");
  });

  it("resolves post-story TV backdrop (base default and story override) and pauses when covered (#1365)", () => {
    const baseManifest = fixture();
    const basePack = packOf(baseManifest);
    expect(playShellBeat(basePack)).toEqual({
      ref: "beat.tv-idle",
      painting: "http://host/packs/base/media/assets/painting.shell.webp",
      source: "base",
    });

    // Story pack overrides shell.play with its own beat.
    const storySource = sourcePackSchema.parse(
      JSON.parse(readFileSync(join(REPO, "packs/fixture/story/pack.json"), "utf8")),
    );
    if (storySource.kind !== "story") throw new Error("not a story pack");
    const mergedStory = {
      ...baseManifest,
      id: storySource.id,
      assets: { ...baseManifest.assets, ...storySource.assets },
      beats: { story: storySource.beats, base: baseManifest.beats.base },
    } as unknown as RuntimePack;
    const storyPack = {
      manifest: mergedStory,
      library: stageLibraryFor(storySource.id, mergedStory, "http://host"),
    };
    expect(playShellBeat(storyPack)).toEqual({
      ref: "beat.story-play",
      painting: "http://host/packs/test/media/assets/bd.egans-end.webp",
      source: "story",
    });

    // Active play backdrop renders ShellBackdrop and pauses when an inner stage beat is playing.
    const storyShell: PlayShell = {
      kind: "beat",
      source: "story",
      library: storyPack.library,
      ref: "beat.story-play",
      painting: "http://host/packs/test/media/assets/bd.egans-end.webp",
      onPaintingError: () => {},
    };
    const running = renderToStaticMarkup(
      createElement(BoardBackdropV4, { shell: storyShell, paused: false }),
    );
    expect(running).toContain('data-play-backdrop="story"');
    expect(running).toContain('data-play-backdrop-paused="false"');
    expect(running).toContain('data-beat="shell.play"');
    expect(running).not.toContain('data-paused="true"');

    const paused = renderToStaticMarkup(
      createElement(BoardBackdropV4, { shell: storyShell, paused: true }),
    );
    expect(paused).toContain('data-play-backdrop="story"');
    expect(paused).toContain('data-play-backdrop-paused="true"');
    expect(paused).toContain('data-paused="true"');

    // StageLayer's stagePlaying store tracks inner stage beat playback and notifies listeners.
    const seen: boolean[] = [];
    const unsubscribe = subscribeStagePlaying(() => seen.push(isStagePlaying()));
    try {
      expect(isStagePlaying()).toBe(false);
      setStagePlaying(true);
      expect(isStagePlaying()).toBe(true);
      setStagePlaying(false);
      expect(isStagePlaying()).toBe(false);
      expect(seen).toEqual([true, false]);
    } finally {
      unsubscribe();
      setStagePlaying(false);
    }

    // Unbound / loading falls back cleanly to geometric BoardBackdropV4; load failure shows alert.
    const fallback = renderToStaticMarkup(
      createElement(BoardBackdropV4, { shell: { kind: "missing", failed: false } }),
    );
    expect(fallback).toContain('data-play-backdrop="fallback"');
    expect(fallback).toContain("bt-v4-map");
    expect(fallback).not.toContain("BT-SHELL-LOAD");

    const failed = renderToStaticMarkup(
      createElement(BoardBackdropV4, { shell: { kind: "missing", failed: true } }),
    );
    expect(failed).toContain('data-play-backdrop="failed"');
    expect(failed).toContain("BT-SHELL-LOAD");
    expect(failed).toContain('role="alert"');
  });
});

describe("reading the base pack", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const answer = (...bodies: (() => Response)[]) => {
    const fetched = vi.fn(async () =>
      (bodies.shift() ?? (() => new Response("", { status: 500 })))(),
    );
    vi.stubGlobal("fetch", fetched);
    return fetched;
  };

  it("asks once and keeps the answer, with one library for the page's life", async () => {
    const fetched = answer(() => Response.json(fixture()));
    const { knownBasePack, loadBasePack } = await import("../../lib/basePack.ts");
    expect(knownBasePack()).toBeNull();
    const [one, two] = await Promise.all([loadBasePack(), loadBasePack()]);
    expect(two.library).toBe(one.library);
    expect((await loadBasePack()).library).toBe(one.library);
    expect(knownBasePack()).toBe(one);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched).toHaveBeenCalledWith("/packs/base/manifest.json", expect.anything());
  });

  it("says why it could not, and asks again for the next page that needs it", async () => {
    answer(
      () => new Response("", { status: 404 }),
      () => new Response("{ not json"),
      () => Response.json({}),
      () => Response.json(fixture()),
    );
    const { knownBasePack, loadBasePack } = await import("../../lib/basePack.ts");
    await expect(loadBasePack()).rejects.toThrow(/answered 404/u);
    await expect(loadBasePack()).rejects.toThrow(/JSON/u);
    await expect(loadBasePack()).rejects.toThrow(/no compiled pack/u);
    expect(knownBasePack()).toBeNull();
    await expect(loadBasePack()).resolves.toBeDefined();
  });
});

describe("the TV's background follows the Tower (#878)", () => {
  it("waits, flares once on connect, stays idle when connected already, and waits again", () => {
    expect(nextTowerGlowState(false, false, "dim")).toBe("dim");
    expect(nextTowerGlowState(false, true, "dim")).toBe("flare");
    expect(nextTowerGlowState(true, true, "flare")).toBe("flare");
    expect(nextTowerGlowState(true, true, "ready")).toBe("ready");
    expect(nextTowerGlowState(true, true, "dim")).toBe("ready");
    expect(nextTowerGlowState(true, false, "ready")).toBe("dim");
    expect(nextTowerGlowState(true, false, "flare")).toBe("dim");
    // The page loaded again, and the host has not answered yet: no second flare when it does.
    expect(nextTowerGlowState(undefined, undefined, "dim")).toBe("dim");
    expect(nextTowerGlowState(undefined, true, "dim")).toBe("ready");
    expect(nextTowerGlowState(true, undefined, "ready")).toBe("ready");
    expect(GLOW_BEATS).toEqual({
      dim: "shell.waiting",
      flare: "shell.connected",
      ready: "shell.idle",
    });
  });

  it("starts at waiting or idle, never at the flare", () => {
    const html = (towerConnected: boolean) =>
      renderToStaticMarkup(createElement(BoardBackdrop, { towerConnected }));
    expect(html(false)).toContain('data-beat="shell.waiting"');
    expect(html(true)).toContain('data-beat="shell.idle"');
  });
});

it("a glow mask is a beat of one picture and one light", () => {
  const plan = planAsset(glowLibrary("/cover.webp", "/glow.webp"), "beat");
  expect(plan.issues).toEqual([]);
  expect(plan.timeline?.timeline).toMatchObject({
    clips: [{ track: "picture" }, { track: "visual", kind: "light", mask: "mask" }],
    ending: { kind: "loop" },
  });
});

it("the TV lantern wavers smoothly, and small glows keep their steps (#1335)", () => {
  const css = readFileSync(join(WEB, "components/board/board.css"), "utf8");
  expect(css).toMatch(
    /\.is-lit \.bt-v4-lantern-flame,[^}]*animation: bt-v4-flicker 4\.6s ease-in-out/u,
  );
  expect(css).not.toMatch(/bt-v4-flicker[^;]*steps/u);
  expect(css).toMatch(/bt-candle [^;]*steps\(/u);
});

it("resolves base-pack Keeper and bats URLs from the compiled base pack (#1362, #1364)", () => {
  expect(KEEPER_BASE_URL).toBe("/packs/base/media/media/base/assets/keeper/");
  expect(keeperBaseUrl("http://host")).toBe(
    "http://host/packs/base/media/media/base/assets/keeper/",
  );

  // SSR renders nothing until mount (avoids hydration mismatch under pnpm dev).
  expect(
    renderToStaticMarkup(
      createElement(KeeperSeal, { src: null, broken: false, onError: () => {} }),
    ),
  ).toBe("");
  const loadedKeeper = renderToStaticMarkup(
    createElement(KeeperSeal, {
      src: `${keeperBaseUrl("http://host")}portrait.png`,
      broken: false,
      onError: () => {},
    }),
  );
  expect(loadedKeeper).toContain(
    'src="http://host/packs/base/media/media/base/assets/keeper/portrait.png"',
  );

  // Missing Keeper portrait renders a warning badge and logs keeper-portrait.
  const brokenKeeper = renderToStaticMarkup(
    createElement(KeeperSeal, { src: null, broken: true, onError: () => {} }),
  );
  expect(brokenKeeper).toContain('data-keeper-portrait-missing=""');
  expect(brokenKeeper).toContain("BT-KEEPER-LOAD");
  const logged: LogPayload[] = [];
  const clear = setPageLogSocket((entry) => {
    logged.push(entry);
    return true;
  });
  try {
    reportKeeperPortraitError();
    expect(logged).toHaveLength(1);
    expect(logged[0]?.code).toBe("keeper-portrait");
  } finally {
    clear();
  }

  const manifest = fixture();
  expect(stageLibraryFor("base", manifest, "http://host").batsUrl).toBe(
    "http://host/packs/base/media/assets/bats/bats.json",
  );
  const withoutBats = { ...manifest, assets: { ...manifest.assets } };
  delete withoutBats.assets["data.bats"];
  expect(stageLibraryFor("story", withoutBats, "http://host").batsUrl).toBe(
    "http://host/packs/base/media/media/base/assets/bats/bats.json",
  );
});

it("the flicker, mist, bat code, legacy landing stills, and moved app media are gone (#1335, #72, #1361-#1364)", () => {
  const gone =
    /bt-title-window-flicker|bt-window-flicker|bt-window-flare|bt-motion-flicker|bt-packed-glow-flicker|bt-window-glow|bt-title-mist|bt-title-bats|TitleMist|InkBats|window-mask|window-glow|window-silhouette|tower-mask|\/landing\/hero\.webp|\/landing\/title-hero\.jpg|\/avatars\/keeper\/|\/audio\/signature\/|\/landing\/bats/u;
  const files = ["app", "components", "lib", "styles"].flatMap((folder) =>
    readdirSync(join(WEB, folder), { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(tsx?|css)$/u.test(file) && !/\.test\.tsx?$/u.test(file))
      .map((file) => join(WEB, folder, file)),
  );
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => gone.test(readFileSync(file, "utf8")))).toEqual([]);
});
