import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assetIdSchema, type RuntimeAsset, type RuntimePack } from "@dark-tower/pack-core";
import { planAsset, type StageLibrary } from "@dark-tower/stage-player";
import type { BattleScene, StageRoomView, TombScene } from "bloodtower-protocols";
import { describe, expect, it } from "vitest";
import { atmosphereLibrary } from "./LivePicture.tsx";
import { battleRoomOf, foeInRoom, roomPictureOf, tombRoomOf, towerRoomOf } from "./roomPicture.ts";
import {
  drawnByPanel,
  holdStagePlaying,
  isStagePlaying,
  PANEL_COVER,
  roomBedsNow,
  type StageBed,
  setStagePlaying,
  soundOnlyBeat,
  stageLibraryFor,
  stepBedsOf,
} from "./StageLayer.tsx";
import { tombFacing } from "./TombBoard.tsx";

const span = { startMs: 0, durationMs: 900 };
const clips = [
  { id: "p", track: "picture", ref: "pool.bd", ...span, foeSlot: {} },
  { id: "c", track: "camera", picture: "p", move: "rise" },
  { id: "v", track: "visual", picture: "p", kind: "mist" },
  { id: "l", track: "dialogue", voice: "vo", ...span },
  { id: "m", track: "mouth", follows: "l", character: "keeper" },
  { id: "a", track: "ambience", ref: "wind", ...span },
  { id: "s", track: "music", ref: "song", ...span },
  { id: "e", track: "effects", ref: "drip", ...span },
  { id: "t", track: "tower", ref: "bell", ...span },
];
const bare = { id: "p", track: "picture", ref: "bd.1", ...span };
const library = {
  assets: {
    "bd.1": { type: "atomic", kind: "image", file: "one.webp" },
    "bd.2": { type: "atomic", kind: "image", file: "two.webp" },
    "pool.bd": { type: "pool", refs: ["bd.1", "bd.2"] },
    "pool.room": { type: "pool", refs: ["room", "bare"] },
    room: {
      type: "timeline",
      durationMs: 900,
      clips,
      ending: { kind: "go-to", beat: "after" },
    },
    after: { type: "timeline", durationMs: 900, clips, ending: { kind: "loop" } },
    bare: { type: "timeline", durationMs: 900, clips: [bare] },
    heard: { type: "timeline", durationMs: 900, clips: [clips[5]] },
    "foe.level-2~cutout": { type: "atomic", kind: "image", file: "raider.webp" },
  } as unknown as Record<string, RuntimeAsset>,
  resolveUrl: (file: string) => `/packs/test/media/${file}`,
} satisfies StageLibrary;

const room = (over: Partial<StageRoomView> = {}): StageRoomView => ({
  seq: 7,
  packId: "test",
  beat: "dungeon.corridor",
  ref: "room",
  picks: { assets: { "pool.bd": "bd.2" }, characters: {} },
  clock: { elapsedMs: 40 },
  ...over,
});
const tracksOf = (from: StageLibrary, id: string) => {
  const asset = from.assets[id];
  return asset?.type === "timeline" ? asset.clips.map((clip) => clip.track) : null;
};

describe("one scene, two players: a panel draws it and the stage sounds it", () => {
  it("gives the panel pictures only, in every beat its ending leads to, with the host's draw", () => {
    const picture = roomPictureOf(library, room());
    if (!picture) throw new Error("There is no picture.");
    for (const id of ["room", "after"]) {
      expect(tracksOf(picture.library, id)).toEqual(["picture", "camera", "visual"]);
    }
    expect(picture).toMatchObject({ ref: "room", still: "/packs/test/media/two.webp" });
    const drawn = room({
      ref: "pool.room",
      picks: { assets: { "pool.room": "bare" }, characters: {} },
    });
    expect(roomPictureOf(library, drawn)).toMatchObject({ ref: "bare", foeSlot: false });
    expect(roomPictureOf(library, room({ ref: "heard" }))).toBeNull();
    expect(roomPictureOf(library, room({ ref: "bd.1" }))).toBeNull();
  });

  it("knows every picture the player will draw, through pools in pools (#1412)", () => {
    const picture = { id: "q", track: "picture", ref: "outer", startMs: 900, durationMs: 900 };
    const nested = {
      ...library,
      assets: {
        ...library.assets,
        outer: { type: "pool", refs: ["bd.1", "inner"] },
        inner: { type: "pool", refs: ["bd.1", "bd.2"] },
        "pool.outer": { type: "pool", refs: ["pool.room"] },
        reveal: { type: "timeline", durationMs: 1_800, clips: [bare, picture] },
        "pool.room": { type: "pool", refs: ["room", "reveal"] },
      } as unknown as Record<string, RuntimeAsset>,
    };
    const assets = { outer: "inner", inner: "bd.2", "pool.outer": "pool.room" };
    const drawn = roomPictureOf(
      nested,
      room({
        ref: "pool.outer",
        picks: { assets: { ...assets, "pool.room": "reveal" }, characters: {} },
      }),
    );
    expect(drawn).toMatchObject({
      ref: "reveal",
      pictures: ["/packs/test/media/one.webp", "/packs/test/media/two.webp"],
    });
  });

  it("gives the stage the sound, the lines and the Tower's clips only", () => {
    const { library: heard, ref } = soundOnlyBeat(library, "room");
    expect(ref).toBe("room");
    for (const id of ["room", "after"]) {
      expect(tracksOf(heard, id)).toEqual([
        "picture",
        "dialogue",
        "ambience",
        "music",
        "effects",
        "tower",
      ]);
    }
  });

  it("puts black in place of the pictures, and every library knows it: it is still on the stage as the next beat comes on", () => {
    const real = stageLibraryFor("test", { assets: library.assets } as unknown as RuntimePack, "");
    const beat = soundOnlyBeat(real, "room").library.assets.room;
    const [cover] = beat?.type === "timeline" ? beat.clips : [];
    const black = cover?.track === "picture" ? real.assets[cover.ref] : undefined;
    const file = black?.type === "atomic" ? (black.file ?? "") : "";
    expect(real.resolveUrl?.(file)).toMatch(/^data:image/);
    expect(real.resolveUrl?.("one.webp")).toBe("/packs/test/media/one.webp");
  });

  it("lets the picture before it go for a beat of steps too, and for one with nothing bound", () => {
    const steps = {
      ...library,
      assets: {
        ...library.assets,
        vo: { type: "atomic", kind: "voice", file: "vo.wav" },
        wind: { type: "atomic", kind: "ambient", file: "wind.wav" },
        fight: { type: "chain", steps: [{ ref: "vo", transition: "cut" }], ambient: "wind" },
      } as unknown as Record<string, RuntimeAsset>,
    };
    const played = (ref: string | null) => {
      const real = stageLibraryFor("test", { assets: steps.assets } as unknown as RuntimePack, "");
      const beat = soundOnlyBeat(real, ref);
      const { steps: plan, issues } = planAsset(beat.library, beat.ref);
      expect(issues).toEqual([]);
      expect(plan[0]).toMatchObject({ backdrop: { id: PANEL_COVER }, durationMs: 0 });
      return plan;
    };
    expect(played("fight")[0]?.ambient?.id).toBe("wind");
    expect(played("fight")[1]?.voice?.id).toBe("vo");
    expect(played("vo")[1]?.voice?.id).toBe("vo");
    expect(played(null)).toHaveLength(1);
    // A pack's own asset can never have the cover's name.
    expect(assetIdSchema.safeParse(PANEL_COVER).success).toBe(false);
  });

  it("rests the TV's own bed only while a room's really sounds (#1409)", () => {
    const own = (id: string, sounds = true): StageBed => ({ id, kept: false, sounds });
    const kept = (id: string, sounds = true): StageBed => ({ id, kept: true, sounds });
    const rests = (...beats: [string, ...StageBed[]][]) => {
      let held: ReadonlyMap<string, boolean> = new Map();
      let sounds = false;
      for (const [beat, ...beds] of beats) ({ held, sounds } = roomBedsNow(held, beat, beds));
      return sounds;
    };
    const corridor: [string, StageBed] = ["dungeon.corridor", own("wind")];
    expect(rests(corridor)).toBe(true);
    // Its own bed is still to come, or is over.
    expect(rests(["dungeon.corridor", own("wind", false)])).toBe(false);
    expect(rests(corridor, ["dungeon.corridor", own("wind", false)])).toBe(false);
    // It sounds on under a fight's end, also one whose own bed comes later: until that one starts.
    expect(rests(corridor, ["battle.victory", kept("wind"), own("song", false)])).toBe(true);
    expect(rests(corridor, ["battle.victory", kept("wind"), own("wind", false)])).toBe(true);
    expect(rests(corridor, ["battle.victory", kept("wind", false), own("song")])).toBe(false);
    // Between two elements of the same bed neither sounds, and it is a room's again after.
    expect(rests(corridor, ["day.end", kept("wind", false)], ["day.end", kept("wind")])).toBe(true);
    // The road's bed is not a room's, also when it sounds on into one.
    expect(rests(["space.arrive", own("birds")])).toBe(false);
    expect(rests(["space.arrive", own("birds")], ["tower.door", kept("birds")])).toBe(false);
    expect(rests(corridor, ["dungeon.exit", kept("wind", false)])).toBe(false);
  });

  it("gives a sound to the beat whose steps bring it, though the beat before had the same (#1409)", () => {
    const steps = {
      assets: {
        wind: { type: "atomic", kind: "ambient", file: "wind.wav" },
        vo: { type: "atomic", kind: "voice", file: "vo.wav" },
        tomb: { type: "chain", steps: [{ ref: "vo", transition: "cut" }], ambient: "wind" },
      } as unknown as Record<string, RuntimeAsset>,
    };
    const covered = soundOnlyBeat(steps, "tomb");
    const brings = stepBedsOf(covered.library, covered.ref).slice(0, 1).flat();
    expect(brings).toEqual(["wind"]);
    expect(stepBedsOf(library, "room")).toEqual([]);
    expect(stepBedsOf(library, null)).toEqual([]);
    // One that a later step brings is named at that step, and not before.
    const late = {
      assets: {
        ...steps.assets,
        end: {
          type: "chain",
          steps: ["vo", "wind"].map((ref) => ({ ref, transition: "cut" })),
        },
      } as unknown as Record<string, RuntimeAsset>,
    };
    expect(stepBedsOf(late, "end")).toEqual([[], ["wind"]]);

    const fading: StageBed = { id: "wind", kept: true, sounds: false };
    const heard: StageBed = { id: "wind", kept: true, sounds: true };
    const own: StageBed = { id: "wind", kept: false, sounds: true };
    const road = roomBedsNow(new Map(), "space.arrive", [own]).held;
    // The road's fades out beside the Tomb's, or one element goes on for both.
    for (const beds of [[heard, fading], [fading, heard], [heard]]) {
      const tomb = roomBedsNow(road, "dungeon.enter", beds, brings);
      expect(tomb.sounds).toBe(true);
      // And it stays the Tomb's under a beat that brings none.
      expect(roomBedsNow(tomb.held, "battle.victory", [heard]).sounds).toBe(true);
      // Back on the road it is the road's again.
      expect(roomBedsNow(tomb.held, "space.arrive", beds, brings).sounds).toBe(false);
    }
    // A corridor's own bed is a room's, whichever comes first, while the road's fades.
    for (const beds of [
      [own, fading],
      [fading, own],
    ]) {
      const corridor = roomBedsNow(road, "dungeon.corridor", beds);
      expect(corridor.sounds).toBe(true);
      expect(roomBedsNow(corridor.held, "battle.victory", [heard]).sounds).toBe(true);
    }
  });

  it("does so for the crawls and the battles, and leaves every other beat whole", () => {
    for (const beat of ["dungeon.trap", "tower.door", "battle.start", "boss.phase_change"]) {
      expect(drawnByPanel(beat), beat).toBe(true);
    }
    for (const beat of ["space.arrive", "chapter.start", "battle.victory", "finale.ending"]) {
      expect(drawnByPanel(beat), beat).toBe(false);
    }
  });
});

describe("a view never wears another view's picture", () => {
  const tomb = (view: TombScene["view"], kind?: "pit" | "falling-rocks") =>
    ({ view, trap: kind ? { kind } : null }) as unknown as TombScene;

  it("in the Tomb", () => {
    expect(tombRoomOf(tomb("corridors"), room())).not.toBeNull();
    expect(tombRoomOf(tomb("battle"), room())).not.toBeNull();
    expect(tombRoomOf(tomb("exit"), room())).toBeNull();
    const pit = room({ beat: "dungeon.trap", phase: "pit" });
    expect(tombRoomOf(tomb("trap", "pit"), pit)).toBe(pit);
    expect(tombRoomOf(tomb("trap", "falling-rocks"), pit)).toBeNull();
    expect(tombRoomOf(tomb("corridors"), pit)).toBeNull();
    expect(tombRoomOf(tomb("corridors"), undefined)).toBeNull();
    // The skull is asked about in the room where the item was taken.
    const signet = room({ beat: "dungeon.signet" });
    expect(tombRoomOf(tomb("skull"), signet)).toBe(signet);
    expect(tombRoomOf(tomb("skull"), pit)).toBeNull();
  });

  it("in the Tower, on the level it is about", () => {
    const door = room({ beat: "tower.door", phase: "basement" });
    expect(towerRoomOf({ view: "door", levelName: "basement" }, door)).toBe(door);
    expect(towerRoomOf({ view: "battle", levelName: "basement" }, door)).toBe(door);
    expect(towerRoomOf({ view: "door", levelName: "main" }, door)).toBeNull();
    expect(towerRoomOf({ view: "shrine", levelName: "basement" }, door)).toBeNull();
    // Straight from a shrine into a fight: the room they came from stays behind the foe.
    const shrine = room({ beat: "tower.shrine", phase: "basement" });
    expect(towerRoomOf({ view: "battle", levelName: "basement" }, shrine)).toBe(shrine);
    expect(towerRoomOf({ view: "door", levelName: "basement" }, shrine)).toBeNull();
    const approach = room({ beat: "finale.approach" });
    expect(towerRoomOf({ view: "door", levelName: "basement" }, approach)).toBe(approach);
  });

  it("in the Warden's fight, in the phase he is in now", () => {
    const boss = { phase: 2 } as BattleScene["foe"]["boss"];
    const first = { phase: 1 } as BattleScene["foe"]["boss"];
    const change = (phase: string) => room({ beat: "boss.phase_change", phase });
    expect(battleRoomOf({ boss }, change("2"))).not.toBeNull();
    expect(battleRoomOf({ boss }, change("3"))).toBeNull();
    expect(battleRoomOf({ boss: first }, room({ beat: "boss.reveal", phase: "1" }))).not.toBeNull();
    // Back with his wounds: a reveal cannot be bound by phase, so his phase's painting shows.
    expect(battleRoomOf({ boss }, room({ beat: "boss.reveal", phase: "2" }))).toBeNull();
    expect(battleRoomOf({ boss }, room({ beat: "tower.warden.arrive", phase: "2" }))).toBeNull();
    expect(battleRoomOf({}, room({ beat: "battle.start" }))).not.toBeNull();
    expect(battleRoomOf({}, room())).toBeNull();
  });
});

describe("the foe that stands in the room (#1411)", () => {
  const foe = (over: object = {}) =>
    ({ id: "raiders", level: 2, ...over }) as unknown as BattleScene["foe"];
  const picture = roomPictureOf(library, room());

  it("is the pack's transparent picture of the level he fights at", () => {
    expect(foeInRoom(foe(), picture, false)).toEqual({ id: "raiders", ref: "foe.level-2~cutout" });
    expect(foeInRoom(foe({ level: 1, as: 2 }), picture, false)?.ref).toBe("foe.level-2~cutout");
  });

  it("is nobody without that picture, a place for it, or a room; nor for a boss or a guardian", () => {
    expect(foeInRoom(foe({ level: 3 }), picture, false)).toBeNull();
    expect(foeInRoom(foe(), roomPictureOf(library, room({ ref: "bare" })), false)).toBeNull();
    expect(foeInRoom(foe(), null, false)).toBeNull();
    expect(foeInRoom(foe({ boss: { phase: 1 } }), picture, false)).toBeNull();
    expect(foeInRoom(foe(), picture, true)).toBeNull();
  });
});

describe("the living picture", () => {
  it("is mist over the painting, with sparks where asked, and has no sound", () => {
    const kinds = (sparks: boolean) => {
      const beat = atmosphereLibrary("a.webp", sparks).assets.beat;
      return beat?.type === "timeline"
        ? beat.clips.map((clip) => (clip.track === "visual" ? clip.kind : clip.track))
        : null;
    };
    expect(kinds(false)).toEqual(["picture", "mist"]);
    expect(kinds(true)).toEqual(["picture", "mist", "sparks"]);
  });

  it("rests the backdrop until the last picture in the frame is gone (#1403)", () => {
    const first = holdStagePlaying();
    const second = holdStagePlaying();
    setStagePlaying(true);
    first();
    setStagePlaying(false);
    expect(isStagePlaying()).toBe(true);
    second();
    expect(isStagePlaying()).toBe(false);
  });
});

describe("the way the party faces on the floor plan (#1409)", () => {
  type Room = TombScene["rooms"][number];
  const cell = (number: number, x: number, y: number, doors: Room["doors"], current = false) => ({
    number,
    x,
    y,
    doors,
    current,
  });
  const ways = (...open: string[]) =>
    ["left", "ahead", "right"].map((direction) => ({
      direction,
      open: open.includes(direction),
    })) as unknown as TombScene["corridors"];
  const exit = { x: 3, y: 0, current: false };

  it("is the side of the door they came in by", () => {
    const rooms = [cell(1, 1, 3, ["north"]), cell(2, 1, 2, ["east"]), cell(3, 2, 2, [], true)];
    expect(tombFacing({ rooms, exit, corridors: ways() })).toBe("east");
    const out = [cell(1, 3, 1, ["north"])];
    expect(tombFacing({ rooms: out, exit: { ...exit, current: true }, corridors: ways() })).toBe(
      "north",
    );
  });

  it("at the entrance is read from the open ways, and unknown when they do not say", () => {
    const at = (doors: Room["doors"]) => [cell(1, 0, 3, doors, true)];
    expect(tombFacing({ rooms: at(["north"]), exit, corridors: ways("ahead") })).toBe("north");
    expect(tombFacing({ rooms: at(["north"]), exit, corridors: ways("left") })).toBe("east");
    expect(tombFacing({ rooms: at(["north"]), exit, corridors: ways() })).toBeNull();
  });
});

describe("the TV shows and never commands (#1412)", () => {
  it("no panel of it names a Tower command: the Tower's cues are the host's", () => {
    const panels = readdirSync(import.meta.dirname).filter((file) =>
      /(?<!\.test)\.tsx?$/.test(file),
    );
    expect(panels.length).toBeGreaterThan(10);
    for (const file of panels) {
      expect(readFileSync(join(import.meta.dirname, file), "utf8"), file).not.toContain(
        "capabilityId",
      );
    }
  });
});
