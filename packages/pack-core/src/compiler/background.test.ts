// Decision 0007: the backgrounds of the game's own pages belong to the base pack (BG-1), and each is
// one timeline of pictures and effects (BG-2).
import { describe, expect, it } from "vitest";
import {
  BACKGROUND_BEATS,
  type BackgroundBeatId,
  backgroundBeat,
  INTRO_BEAT,
  introBeat,
  PLAY_BACKDROP_BEAT,
  playBackdropBeat,
  type RuntimePack,
  sourcePackSchema,
} from "../index.ts";
import { backgroundIssues } from "./checks.ts";

const picture = { id: "p1", track: "picture", ref: "tower", startMs: 0, durationMs: 4000 };
const light = { id: "e1", track: "visual", picture: "p1", kind: "light", mask: "glass" };
const beat = (clips: object[] = [], ending: object = { kind: "loop" }) => ({
  type: "timeline",
  durationMs: 4000,
  clips: [picture, light, ...clips],
  ending,
});
const bind = (id: string, ...refs: string[]) => ({
  id: id.replace(".", "-"),
  beat: id,
  pool: { refs },
});
const ASSETS = {
  tower: { type: "atomic", kind: "image", file: "tower.webp" },
  glass: { type: "atomic", kind: "image", file: "glass.webp", mask_of: "tower" },
  other: { type: "atomic", kind: "image", file: "other.webp" },
  bell: { type: "atomic", kind: "sfx", file: "bell.mp3" },
  idle: beat(),
  connected: beat([], { kind: "go-to", beat: "idle" }),
};
const BEATS = [
  bind("shell.landing", "idle"),
  bind("shell.connected", "connected"),
  bind("shell.idle", "idle"),
];
const base = (assets: object = {}, beats: object[] = BEATS) => {
  const parsed = sourcePackSchema.parse({
    format: "pack-v3",
    kind: "base",
    id: "base",
    version: "1.0.0",
    name: "Base",
    assets: { ...ASSETS, ...assets },
    beats,
  });
  if (parsed.kind !== "base") throw new Error("not a base");
  return parsed;
};
const story = (more: object) =>
  sourcePackSchema.parse({
    format: "pack-v3",
    kind: "story",
    id: "tale",
    version: "1.0.0",
    name: "Tale",
    extends: "base",
    ...more,
  });
const ofBase = (assets?: object, beats?: object[]) =>
  backgroundIssues(base(assets, beats), undefined).map((one) => one.message);
const ofStory = (more: object) =>
  backgroundIssues(story(more), base()).map((one) => `${one.rule} ${one.path}`);
const swap = (id: string) => ({
  overrides: { assets: { [id]: { op: "replace", value: ASSETS.other } } },
});

describe("BG-1: a story leaves the game's backgrounds alone", () => {
  it("lets a story change what no background shows, and bind its own beats including shell.play", () => {
    const beats = [bind("space.arrive", "own"), bind(PLAY_BACKDROP_BEAT, "own")];
    expect(ofStory({ ...swap("other"), assets: { own: ASSETS.other }, beats })).toEqual([]);
  });

  it("refuses a story that binds one", () => {
    const more = { assets: { own: ASSETS.other }, beats: [bind("shell.landing", "own")] };
    expect(ofStory(more)).toEqual(["BG-1 beats.0"]);
  });

  it.each(["tower", "glass", "idle", "connected"])("refuses a story that replaces %s", (id) => {
    expect(ofStory(swap(id))).toEqual([`BG-1 overrides.assets.${id}`]);
  });

  it("refuses a story that takes one away", () => {
    const more = { overrides: { assets: { glass: { op: "suppress" } } } };
    expect(ofStory(more)).toEqual(["BG-1 overrides.assets.glass"]);
  });
});

describe("BG-2: a background is one timeline of pictures and effects", () => {
  it("takes one that is, and one with none bound", () => {
    expect(ofBase()).toEqual([]);
    expect(ofBase({}, [])).toEqual([]);
  });

  it("refuses two bindings, two beats, none, a guard, a picture, and a beat without one", () => {
    expect(ofBase({}, [...BEATS, { ...bind("shell.idle", "idle"), id: "again" }])).toEqual([
      "BG-2: again: shell.idle is bound twice, and it has one beat.",
    ]);
    expect(ofBase({}, [bind("shell.idle", "idle", "connected")])[0]).toContain("names 2");
    expect(ofBase({}, [bind("shell.idle")])[0]).toContain("names 0");
    expect(ofBase({}, [{ ...bind("shell.idle", "idle"), guard: { flag: "f" } }])[0]).toContain(
      "before a game has flags",
    );
    for (const guard of [{ chapter: "one" }, { first_visit: true }]) {
      expect(() => ofBase({}, [{ ...bind("shell.idle", "idle"), guard }])).toThrow("P2-1");
    }
    const sound = { id: "s1", track: "effects", ref: "bell", startMs: 0, durationMs: 100 };
    const bare = { ...beat(), clips: [sound] };
    expect(ofBase({ bare }, [bind("shell.idle", "bare")])).toContain(
      "BG-2: shell-idle: bare has no picture.",
    );
    expect(ofBase({}, [bind("shell.idle", "tower")])).toEqual([
      "BG-2: shell-idle: tower is no timeline.",
    ]);
  });

  it("refuses a pool as its picture", () => {
    const pool = { type: "pool", refs: ["tower"] };
    const idle = { ...beat(), clips: [{ ...picture, ref: "some" }] };
    expect(ofBase({ some: pool, idle }, [bind("shell.idle", "idle")])[0]).toContain(
      "some is a pool",
    );
  });

  it.each(["tower", "effects"])(
    "refuses a %s clip, also in the beat its ending goes to",
    (track) => {
      const clip = { id: "s1", track, startMs: 0, durationMs: 500, ref: "bell" };
      const messages = ofBase({ idle: beat([clip]) }, [bind("shell.connected", "connected")]);
      expect(messages).toEqual([
        `BG-2: shell-connected: idle has a ${track} clip. A background has pictures and effects only.`,
      ]);
    },
  );
});

describe("backgroundBeat", () => {
  const pack = (assets?: object, beats?: object[]) => {
    const source = base(assets, beats);
    return {
      assets: source.assets,
      beats: { story: [], base: source.beats },
    } as unknown as RuntimePack;
  };

  it("names the timeline of a page, for the ids of the registry that are the base's alone", () => {
    expect(backgroundBeat(pack(), "shell.connected")).toEqual({ ref: "connected" });
    expect(BACKGROUND_BEATS).toHaveLength(4);
  });

  it("says why there is none", () => {
    const why = (beats: object[]) => backgroundBeat(pack({}, beats), "shell.idle").why;
    expect(why([])).toContain("binds nothing");
    expect(why([bind("shell.idle", "tower")])).toContain("which is no beat");
  });

  it("never reads the story's bindings", () => {
    const both = pack({}, []);
    const story = pack().beats.base;
    expect(
      BACKGROUND_BEATS.map(
        (id: BackgroundBeatId) => backgroundBeat({ ...both, beats: { story, base: [] } }, id).ref,
      ),
    ).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe("playBackdropBeat (#1365)", () => {
  const pack = (assets: object = {}, beats: { story?: object[]; base?: object[] } = {}) => {
    const source = base(assets, beats.base ?? []);
    return {
      assets: source.assets,
      beats: {
        story: beats.story ?? [],
        base: source.beats,
      },
    } as unknown as RuntimePack;
  };

  it("resolves story binding first, then falls back to base", () => {
    const storyBeat = beat();
    const withBoth = pack(
      { "story-beat": storyBeat },
      {
        story: [bind(PLAY_BACKDROP_BEAT, "story-beat")],
        base: [bind(PLAY_BACKDROP_BEAT, "idle")],
      },
    );
    expect(playBackdropBeat(withBoth)).toEqual({ ref: "story-beat", source: "story" });

    const baseOnly = pack({}, { base: [bind(PLAY_BACKDROP_BEAT, "idle")] });
    expect(playBackdropBeat(baseOnly)).toEqual({ ref: "idle", source: "base" });
  });

  it("reports why when unbound or pointing at a non-timeline", () => {
    expect(playBackdropBeat(pack()).why).toContain("neither the story nor the base pack binds");
    expect(
      playBackdropBeat(pack({}, { story: [bind(PLAY_BACKDROP_BEAT, "tower")] })).why,
    ).toContain("which is no beat");
    expect(playBackdropBeat(pack({}, { base: [bind(PLAY_BACKDROP_BEAT, "tower")] })).why).toContain(
      "which is no beat",
    );
  });
});

describe("shell.intro (#1333): BG-1, BG-2, and introBeat", () => {
  const voice = { type: "atomic", kind: "voice", file: "vo.ogg" };
  const caption = { type: "atomic", kind: "caption", text: "I left a light on." };
  const music = { type: "atomic", kind: "music", file: "bed.ogg" };
  const cue = { type: "atomic", kind: "tower_cue", cue: "flare" };
  const introLine = {
    id: "d1",
    track: "dialogue",
    startMs: 500,
    durationMs: 2000,
    voice: "vo",
    caption: "cap",
  };
  const introMusic = { id: "m1", track: "music", ref: "bed", startMs: 0, durationMs: 4000 };
  const introSfx = { id: "s1", track: "effects", ref: "bell", startMs: 1000, durationMs: 500 };
  const introTimeline = (clips: object[] = [introLine, introMusic, introSfx], ending?: object) => ({
    type: "timeline",
    durationMs: 4000,
    clips: [picture, light, ...clips],
    ...(ending ? { ending } : {}),
  });

  const introBase = (assets: object = {}, beats: object[] = []) =>
    base(
      {
        vo: voice,
        cap: caption,
        bed: music,
        cue,
        intro: introTimeline(),
        ...assets,
      },
      [...BEATS, ...beats],
    );

  it("BG-1 refuses a story that binds shell.intro or overrides an asset it reaches", () => {
    const withIntro = introBase({}, [bind(INTRO_BEAT, "intro")]);
    const storyBind = story({ assets: { own: ASSETS.other }, beats: [bind(INTRO_BEAT, "own")] });
    expect(backgroundIssues(storyBind, withIntro).map((i) => `${i.rule} ${i.path}`)).toEqual([
      "BG-1 beats.0",
    ]);
    const storyOverride = story({
      overrides: { assets: { vo: { op: "replace", value: voice } } },
    });
    expect(backgroundIssues(storyOverride, withIntro).map((i) => `${i.rule} ${i.path}`)).toEqual([
      "BG-1 overrides.assets.vo",
    ]);
  });

  it("BG-2 allows dialogue, music, ambience, effects, hold ending, and go-to shell.landing", () => {
    const holdIssues = backgroundIssues(introBase({}, [bind(INTRO_BEAT, "intro")]), undefined);
    expect(holdIssues).toEqual([]);

    const goToLanding = introTimeline([introLine, introMusic, introSfx], {
      kind: "go-to",
      beat: "idle",
    });
    const goToIssues = backgroundIssues(
      introBase({ intro: goToLanding }, [bind(INTRO_BEAT, "intro")]),
      undefined,
    );
    expect(goToIssues).toEqual([]);
  });

  it("BG-2 refuses tower clips, looping intro, and non-landing cycles", () => {
    const withTower = introTimeline([
      { id: "t1", track: "tower", ref: "cue", startMs: 0, durationMs: 500 },
    ]);
    const towerMsg = backgroundIssues(
      introBase({ intro: withTower }, [bind(INTRO_BEAT, "intro")]),
      undefined,
    ).map((i) => i.message);
    expect(towerMsg).toEqual([
      "BG-2: shell-intro: intro has a tower clip. shell.intro cannot drive the Tower.",
    ]);

    const looping = introTimeline([], { kind: "loop" });
    const loopMsg = backgroundIssues(
      introBase({ intro: looping }, [bind(INTRO_BEAT, "intro")]),
      undefined,
    ).map((i) => i.message);
    expect(loopMsg).toEqual([
      "BG-2: shell-intro: intro loops. shell.intro must end with hold or go-to shell.landing.",
    ]);

    const partA = introTimeline([], { kind: "go-to", beat: "part-b" });
    const partB = introTimeline([], { kind: "go-to", beat: "part-a" });
    const cycleMsg = backgroundIssues(
      introBase({ "part-a": partA, "part-b": partB }, [bind(INTRO_BEAT, "part-a")]),
      undefined,
    ).map((i) => i.message);
    expect(cycleMsg).toEqual([
      "BG-2: shell-intro: shell.intro loops through part-a and never ends. End with hold or go-to shell.landing.",
    ]);
  });

  it("introBeat resolves ready, unfinished (including speaker pools and incompleteBeats), missing, and ignores story", () => {
    const makeRuntime = (
      assets: object = {},
      beats: object[] = [bind("shell.landing", "idle"), bind(INTRO_BEAT, "intro")],
      extra: Partial<RuntimePack> = {},
    ): RuntimePack => {
      const parsed = sourcePackSchema.parse({
        format: "pack-v3",
        kind: "base",
        id: "base",
        version: "1.0.0",
        name: "Base",
        assets: {
          ...ASSETS,
          vo: voice,
          cap: caption,
          bed: music,
          cue,
          intro: introTimeline(),
          ...assets,
        },
        characters: extra.characters ?? {},
        beats: [],
      });
      if (parsed.kind !== "base") throw new Error("not a base");
      return {
        assets: parsed.assets,
        characters: parsed.characters,
        beats: { story: [], base: beats },
        ...(extra.incompleteBeats ? { incompleteBeats: extra.incompleteBeats } : {}),
      } as unknown as RuntimePack;
    };

    /** As the dev compile marks a file that is not there. */
    const withGone = (pack: RuntimePack, id: string): RuntimePack => ({
      ...pack,
      assets: { ...pack.assets, [id]: { ...pack.assets[id], missing: true } as never },
    });

    expect(introBeat(makeRuntime())).toEqual({ kind: "ready", ref: "intro", landingRef: "idle" });
    expect(introBeat(makeRuntime({}, []))).toMatchObject({ kind: "missing" });

    // Story binding is never read.
    const storyOnly = {
      ...makeRuntime({}, []),
      beats: { story: [bind(INTRO_BEAT, "intro")], base: [] },
    } as unknown as RuntimePack;
    expect(introBeat(storyOnly)).toMatchObject({ kind: "missing" });

    // A missing atomic asset reached by intro triggers fallback; an old status does not.
    expect(introBeat(withGone(makeRuntime(), "vo"))).toMatchObject({
      kind: "unfinished",
      ref: "intro",
      pieces: ["vo"],
    });
    expect(introBeat(makeRuntime({ vo: { ...voice, status: "draft" } }))).toMatchObject({
      kind: "ready",
    });

    // A missing piece in shell.landing does NOT block shell.intro when intro goes to shell.landing.
    const landingMissing = makeRuntime({
      other: ASSETS.other,
      idle: {
        type: "timeline",
        durationMs: 4000,
        clips: [{ id: "lp", track: "picture", ref: "other", startMs: 0, durationMs: 4000 }],
        ending: { kind: "loop" },
      },
      intro: introTimeline([], { kind: "go-to", beat: "idle" }),
    });
    expect(introBeat(withGone(landingMissing, "other"))).toEqual({
      kind: "ready",
      ref: "intro",
      landingRef: "idle",
    });

    // incompleteBeats marker from compiler (e.g., dropped empty mask) triggers fallback.
    expect(introBeat(makeRuntime({}, undefined, { incompleteBeats: [INTRO_BEAT] }))).toMatchObject({
      kind: "unfinished",
      ref: "intro",
    });

    // A missing character portrait referenced via mouth clip triggers fallback.
    const withMouth = introTimeline([
      introLine,
      { id: "mo1", track: "mouth", follows: "d1", character: "keeper" },
    ]);
    const keeper = {
      name: "Keeper",
      voice: { voice: "v", moods: {} },
      presentation: {
        default: {
          portrait: { type: "pool", refs: ["kp"], mode: "shuffle-bag", replace: false },
          mouths: { type: "pool", refs: [], mode: "shuffle-bag", replace: false },
          anchor: { type: "pool", refs: [], mode: "shuffle-bag", replace: false },
        },
        moods: {},
      },
    };
    const noPortrait = makeRuntime(
      {
        intro: withMouth,
        kp: { type: "atomic", kind: "portrait", file: "kp.png" },
      },
      undefined,
      { characters: { keeper } as unknown as RuntimePack["characters"] },
    );
    expect(introBeat(withGone(noPortrait, "kp"))).toMatchObject({
      kind: "unfinished",
      pieces: ["kp"],
    });

    // Empty portrait pool is unfinished unless the speaker's mouth is placed on the picture itself.
    const emptyPortraitKeeper = {
      ...keeper,
      presentation: {
        default: {
          portrait: { type: "pool", refs: [], mode: "shuffle-bag", replace: false },
          mouths: { type: "pool", refs: [], mode: "shuffle-bag", replace: false },
          anchor: { type: "pool", refs: [], mode: "shuffle-bag", replace: false },
        },
        moods: {},
      },
    };
    expect(
      introBeat(
        makeRuntime({ intro: withMouth }, undefined, {
          characters: { keeper: emptyPortraitKeeper } as unknown as RuntimePack["characters"],
        }),
      ),
    ).toMatchObject({ kind: "unfinished", pieces: ["character:keeper"] });

    // Mouth placed directly on the picture: empty portrait pool is NOT unfinished.
    const talkingTower = {
      ...ASSETS.tower,
      talks: { keeper: { x: 0.4, y: 0.4, width: 0.1 } },
    };
    expect(
      introBeat(
        makeRuntime({ tower: talkingTower, intro: withMouth }, undefined, {
          characters: { keeper: emptyPortraitKeeper } as unknown as RuntimePack["characters"],
        }),
      ),
    ).toEqual({ kind: "ready", ref: "intro", landingRef: "idle" });
  });
});
