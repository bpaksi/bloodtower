import type { BeatContext, RuntimePack, TimelineClip } from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { stageBeatSchema } from "../../protocols/v2/index.ts";
import { FIXTURE_PACKS_DIR } from "../pack/fixture.ts";
import { scanPacks } from "../pack/runtime.ts";
import { createBeatResolver } from "./stageBeat.ts";

/*
 * #952: the Story board's Beat payload, resolved from the compiled fixture story (story bindings
 * first, then the base pack's, by scope specificity) and flattened into persistent channels and
 * the stage. Media URLs point at the pack's media route.
 */

const scan = scanPacks(FIXTURE_PACKS_DIR);
const manifestOf = (id: string): RuntimePack => {
  const pack = scan.packs.find((item) => item.id === id);
  if (!pack) throw new Error(`the fixture has no compiled pack ${id}`);
  return pack.manifest;
};
const story = manifestOf("test");

const resolve = (beat: string, context: BeatContext, seed = "seed") =>
  createBeatResolver(seed).resolve(story, { beat, context });

describe("story to base resolution (#952)", () => {
  it("loads the fixture with no issue: a base pack and a story compiled over it", () => {
    expect(scan.issues).toEqual([]);
    expect(scan.packs.map((pack) => [pack.id, pack.kind])).toEqual([
      ["base", "base"],
      ["dracula", "story"],
      ["test", "story"],
    ]);
    expect(story.compiledFrom.length).toBeGreaterThan(1);
  });

  it("a story binding wins on a first visit to its space, with its chain's beds and transitions", () => {
    const { view, issues } = resolve("space.arrive", {
      space: "N-egans-end",
      kingdom: "N",
      first_visit: true,
    });
    expect(issues).toEqual([]);
    expect(view).toMatchObject({ layer: "story", binding: "egans-end-first", packId: "test" });
    expect(view.backdrop).toMatch(/^\/packs\/test\/media\/.+bd\.egans-end/);
    expect(view.ambient).toMatch(/^\/packs\/test\/media\//);
    expect(view.transitions).toEqual(["fade", "wait"]);
    expect(view.stage.speaker?.character).toBe("narrator");
    // The story extends the base narrator: its name comes from the story's override.
    expect(view.stage.speaker?.name).toBe("The Narrator");
    expect(view.stage.voice).toMatch(/chapter-card\.01~vo-01/);
    expect(view.stage.captions.length).toBeGreaterThan(0);
    expect(stageBeatSchema.safeParse(view).success).toBe(true);
  });

  it("falls back to the base pack, choosing the more specific scope", () => {
    const revisit = resolve("space.arrive", {
      space: "N-egans-end",
      kingdom: "E",
      terrain: "mountains",
      first_visit: false,
    });
    expect(revisit.view).toMatchObject({ layer: "base", binding: "arrive-mountains" });
    const plain = resolve("space.arrive", { space: "E-somewhere", kingdom: "E" });
    expect(plain.view).toMatchObject({ layer: "base", binding: "arrive-any" });
  });

  it("a North village on first visit plays the story's herald; a citadel plays the base's", () => {
    const village = resolve("building.enter", {
      building_type: "village",
      kingdom: "N",
      first_visit: true,
    });
    expect(village.view).toMatchObject({ layer: "story", binding: "herald-village" });
    expect(village.view.music).toMatch(/^\/packs\/test\/media\//);
    const citadel = resolve("building.enter", { building_type: "citadel", kingdom: "N" });
    expect(citadel.view).toMatchObject({ layer: "base", binding: "enter-citadel" });
  });

  it("a named boss speaks with its own portrait, mouths and anchor", () => {
    const { view } = resolve("boss.reveal", { boss: "warden", first_visit: true });
    expect(view.binding).toBe("warden-reveal");
    expect(view.stage.speaker).toMatchObject({ character: "warden", name: "The Warden" });
    expect(view.stage.speaker?.portrait).toMatch(/por\.warden/);
    expect(view.stage.speaker?.mouths).toMatch(/mouth\.warden/);
    expect(view.stage.speaker?.anchor).toBeTruthy();
    const enraged = resolve("boss.phase_change", { boss: "warden", mood: "enraged" });
    expect(enraged.view.binding).toBe("warden-phase");
  });

  it("an override replaces a base asset: the story's battle-start sound", () => {
    const { view } = resolve("battle.start", {});
    expect(view.layer).toBe("base");
    expect(view.stage.sfx).toMatch(/\/media\/test\/.*snd\.battle_start/);
  });

  it("an appended pool cycles through every variant before one repeats (shuffle bag)", () => {
    const resolver = createBeatResolver("listen-seed");
    const drawn = [0, 1].map(
      () => resolver.resolve(story, { beat: "dungeon.listen.quiet", context: {} }).view.stage.sfx,
    );
    expect(new Set(drawn).size).toBe(2);
  });

  it("gives a timeline's draws and nothing that would show at once (#1295)", () => {
    const { view, issues } = resolve("space.arrive", { space: "N-fivepint", first_visit: true });
    expect(issues).toEqual([]);
    expect(stageBeatSchema.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      ref: "tl.crossroads",
      backdrop: null,
      ambient: null,
      music: null,
      transitions: [],
      stage: { speaker: null, voice: null, captions: [], towerCue: null },
    });
    expect(Object.keys(view.picks.assets)).toEqual(["pool.crossroads-road"]);
    // One mood, so the view has no word an older board page would refuse.
    expect(view.picks.characters).toEqual({
      warden: {
        mood: "enraged",
        portrait: "por.warden~enraged",
        mouths: "mouth.warden~enraged",
        anchor: "anchor.warden",
      },
    });
  });

  const timelineOf = (clips: TimelineClip[], more: RuntimePack["assets"] = {}) => {
    const pack: RuntimePack = {
      ...story,
      assets: {
        ...story.assets,
        ...more,
        "tl.crossroads": { type: "timeline", durationMs: 20_000, clips },
      },
    };
    const { view, issues } = createBeatResolver("seed").resolve(pack, {
      beat: "space.arrive",
      context: { space: "N-fivepint", first_visit: true },
    });
    return { view: stageBeatSchema.parse(view), issues };
  };
  const says = (id: string, character: string, mood?: string): TimelineClip[] => [
    { id, track: "dialogue", caption: "cap.crossroads", startMs: 0, durationMs: 100 },
    { id: `${id}-mouth`, track: "mouth", follows: id, character, ...(mood ? { mood } : {}) },
  ];

  it("draws for every beat its ending leads to, so the board never has to ask (#1324)", () => {
    const pack: RuntimePack = {
      ...story,
      assets: {
        ...story.assets,
        "tl.crossroads": {
          type: "timeline",
          durationMs: 1_000,
          clips: [],
          ending: { kind: "go-to", beat: "tl.next" },
        },
        "tl.next": {
          type: "timeline",
          durationMs: 1_000,
          clips: [
            { id: "p", track: "picture", ref: "pool.crossroads-road", startMs: 0, durationMs: 900 },
            ...says("a", "warden", "enraged"),
          ],
          ending: { kind: "go-to", beat: "tl.gone" },
        },
      },
    };
    const { view, issues, timeline } = createBeatResolver("seed").resolve(pack, {
      beat: "space.arrive",
      context: { space: "N-fivepint", first_visit: true },
    });
    expect(timeline).toBe("tl.crossroads");
    expect(Object.keys(view.picks.assets)).toEqual(["pool.crossroads-road"]);
    expect(view.picks.characters.warden).toMatchObject({ portrait: "por.warden~enraged" });
    expect(issues).toEqual(["tl.next ends in tl.gone, which is no beat of this pack"]);
  });

  it("keeps the picks of each mood a speaker has in a timeline", () => {
    const { view, issues } = timelineOf([
      ...says("a", "warden", "enraged"),
      ...says("b", "warden"),
      ...says("c", "warden"),
    ]);
    expect(issues).toEqual([]);
    expect(view.picks.characters.warden).toMatchObject({
      mood: "enraged",
      portrait: "por.warden~enraged",
      moods: [{ mood: null, portrait: "por.warden", mouths: "mouth.warden" }],
    });
  });

  it("says what a timeline is missing, and still plays the rest", () => {
    const { view, issues } = timelineOf([
      { id: "p", track: "picture", ref: "gone", startMs: 0, durationMs: 100 },
      ...says("a", "nobody"),
    ]);
    expect(view.ref).toBe("tl.crossroads");
    expect(issues).toEqual([
      "asset gone is not in the pack",
      "character nobody is not in the pack",
    ]);
  });

  it("stays inside what the view holds, and says what it left to the board", () => {
    const ids = Array.from({ length: 70 }, (_, index) => `pool.many-${index}`);
    const pools = Object.fromEntries(
      ids.map((id) => [
        id,
        { type: "pool", refs: ["snd.warden-phase"], mode: "random", replace: false },
      ]),
    ) as RuntimePack["assets"];
    const { view, issues } = timelineOf(
      ids.map((ref, index) => ({
        id: `s${index}`,
        track: "effects",
        ref,
        startMs: index * 100,
        durationMs: 100,
      })),
      pools,
    );
    expect(Object.keys(view.picks.assets)).toHaveLength(64);
    expect(issues).toHaveLength(6);
  });

  it("an empty pool plays nothing and is not an error; an unbound beat keeps the board as it is", () => {
    const silent = resolve("battle.hit", {});
    expect(silent.view.binding).toBe("battle-hit");
    expect(silent.view.stage.sfx).toBeNull();
    expect(silent.view.stage.voice).toBeNull();
    const none = resolve("no.such.beat", {});
    expect(none.view.ref).toBeNull();
    expect(none.view.binding).toBeNull();
  });

  it("is deterministic: the same seed draws the same sequence", () => {
    const run = (seed: string) => {
      const resolver = createBeatResolver(seed);
      return Array.from(
        { length: 4 },
        () => resolver.resolve(story, { beat: "finale.ending", context: {} }).view.backdrop,
      );
    };
    expect(run("same")).toEqual(run("same"));
  });
});

describe("the host's draws on the payload (Review B round 1, ADR 0005)", () => {
  const fileOf = (id: string | null | undefined) => {
    const asset = id && Object.hasOwn(story.assets, id) ? story.assets[id] : undefined;
    return asset?.type === "atomic" ? asset.file : undefined;
  };

  it("names each pool's variant, and it is the one the payload's media show", () => {
    const resolver = createBeatResolver("picks-seed");
    const drawn = [0, 1, 2, 3].map(() => {
      const { view } = resolver.resolve(story, { beat: "dungeon.listen.quiet", context: {} });
      const pick = view.picks.assets["pool.listen"];
      expect(pick).toBeDefined();
      expect(view.stage.sfx?.endsWith(fileOf(pick) as string)).toBe(true);
      return pick;
    });
    // A shuffle bag of two: each pair of beats plays both before either repeats.
    expect(new Set(drawn.slice(0, 2)).size).toBe(2);
    expect(new Set(drawn.slice(2, 4)).size).toBe(2);
  });

  it("names the speaker's portrait, mouth set and anchor, matching the payload's URLs", () => {
    const { view } = resolve("boss.reveal", { boss: "warden", first_visit: true });
    const chosen = view.picks.characters.warden;
    expect(chosen).toBeDefined();
    expect(view.stage.speaker?.portrait?.endsWith(fileOf(chosen?.portrait) as string)).toBe(true);
    expect(view.stage.speaker?.mouths?.endsWith(fileOf(chosen?.mouths) as string)).toBe(true);
    expect(view.stage.speaker?.anchor?.endsWith(fileOf(chosen?.anchor) as string)).toBe(true);
    expect(stageBeatSchema.safeParse(view).success).toBe(true);
  });
});
