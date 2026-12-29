import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveBeat, runtimePackSchema } from "../index.ts";
import { type CompileOptions, compilePack } from "./index.ts";

/** A PNG header with the given size: enough for the compiler's size reader. */
const png = (width: number, height: number): Buffer => {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "latin1");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
};

let root: string;
const write = (path: string, data: string | Buffer): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), data);
};
const writePack = (dir: string, pack: object): void =>
  write(`${dir}/pack.json`, JSON.stringify(pack));

const basePack = () => ({
  format: "pack-v3",
  kind: "base",
  id: "base",
  version: "1.0.0",
  name: "Base",
  board: {
    spaces: {
      "N-keep": {
        kingdom: "N",
        terrain: "hills",
        region: "REG-01",
        neighbours: [{ to: "N-ford", slot: "E" }],
      },
      "N-ford": { kingdom: "N", terrain: "grasslands" },
    },
    region_labels: [{ id: "REG-01", name: "The Northern Reach" }],
    river_crossings: [{ from: "N-keep", to: "N-ford" }],
    draft_note: "base layout",
  },
  assets: {
    "hills-bg": { type: "atomic", kind: "image", file: "img/hills.png" },
    "spare-bg": { type: "atomic", kind: "image", file: "img/spare.png" },
  },
  beats: [
    {
      id: "arrive-any",
      beat: "space.arrive",
      pool: { refs: ["hills-bg"] },
      notes: "base default",
    },
  ],
});

const storyPack = () => ({
  format: "pack-v3",
  kind: "story",
  id: "ruined-keep",
  extends: "base",
  version: "0.1.0",
  name: "The Ruined Keep",
  playable: true,
  tagline: "A keep in ruins.",
  engine_min: "1.0.0",
  players: { min: 1, max: 4 },
  day: { move_roll: { dice: "2d4", floor: 2, modifiers: false } },
  setup: [{ id: "lay-tokens", label: "Lay the keep tokens." }],
  first_move: { line: "Tomas waits at the well.", ipad: "Enter the village, or walk." },
  game: { start: { effects: [{ kind: "set-flag", flag: "began" }] } },
  chapters: [
    {
      id: "ch-one",
      index: 1,
      kingdoms: ["N"],
      quests: [{ id: "q-keep", quest_type: "ruins", place: { space: "N-keep", type: "wild" } }],
    },
  ],
  seals: [{ id: "seal-one", name: "The First Seal", voice: "seal-one-vo" }],
  tower: { unlock: { chapter_opens: 1 } },
  board: {
    spaces: { "N-gate": { kingdom: "N", terrain: "hills", notes: "story space" } },
    region_labels: [{ id: "REG-01", name: "The Reach, Ruined" }],
    river_crossings: [{ from: "N-gate", to: "N-keep" }],
  },
  assets: {
    "keep-bg": { type: "atomic", kind: "image", file: "img/keep.png" },
    "seal-one-vo": { type: "atomic", kind: "voice", file: "vo/seal-one.ogg" },
  },
  beats: [
    {
      id: "arrive-keep",
      beat: "space.arrive",
      scope: { space: "N-keep" },
      guard: { chapter: "ch-one" },
      pool: { refs: ["keep-bg"] },
      notes: "the first time they see it",
    },
  ],
});

const opts = (over: Partial<CompileOptions> = {}): CompileOptions => ({
  sourceDir: join(root, "src/base"),
  outDir: join(root, "out"),
  ...over,
});
const storyOpts = (): CompileOptions =>
  opts({ sourceDir: join(root, "src/story"), baseDir: join(root, "src/base") });
const manifestOf = (id: string) =>
  runtimePackSchema.parse(JSON.parse(readFileSync(join(root, "out", id, "manifest.json"), "utf8")));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pack-campaign-"));
  writePack("src/base", basePack());
  write("src/base/img/hills.png", png(1920, 1080));
  write("src/base/img/spare.png", png(1920, 1080));
  writePack("src/story", storyPack());
  write("src/story/img/keep.png", png(1920, 1080));
  write("src/story/vo/seal-one.ogg", "OggS voice");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("compiling campaign data, board extras and beats", () => {
  it("carries the board extras and base beats of a standalone base pack, without notes", async () => {
    const result = await compilePack(opts());
    expect(result.errors).toEqual([]);
    const manifest = manifestOf("base");
    expect(manifest.board?.region_labels).toEqual([{ id: "REG-01", name: "The Northern Reach" }]);
    expect(manifest.board?.river_crossings).toEqual([{ from: "N-keep", to: "N-ford" }]);
    expect(manifest.board?.draft_note).toBe("base layout");
    expect(manifest.board?.spaces["N-keep"]?.neighbours).toEqual([{ to: "N-ford", slot: "E" }]);
    expect(manifest.beats).toEqual({
      story: [],
      base: [
        {
          id: "arrive-any",
          beat: "space.arrive",
          scope: {},
          pool: { refs: ["hills-bg"], mode: "shuffle-bag" },
        },
      ],
    });
  });

  it("carries a story's campaign fields, merged board and both beat layers", async () => {
    const result = await compilePack(storyOpts());
    expect(result.errors).toEqual([]);
    const manifest = manifestOf("ruined-keep");
    const story = storyPack();
    const kept = ["playable", "tagline", "engine_min", "players", "day"] as const;
    for (const key of [...kept, "setup", "first_move"] as const) {
      expect(manifest[key]).toEqual(story[key]);
    }
    expect(manifest.chapters?.[0]?.quests[0]?.id).toBe("q-keep");
    expect(manifest.seals).toEqual(story.seals);
    expect(manifest.game?.start?.effects).toHaveLength(1);
    expect(Object.keys(manifest.board?.spaces ?? {})).toEqual(["N-keep", "N-ford", "N-gate"]);
    // The story's label replaces the base label with the same id; crossings add.
    expect(manifest.board?.region_labels).toEqual([{ id: "REG-01", name: "The Reach, Ruined" }]);
    expect(manifest.board?.river_crossings).toHaveLength(2);
    expect(manifest.board?.draft_note).toBe("base layout");
    expect(manifest.beats.story.map((b) => b.id)).toEqual(["arrive-keep"]);
    expect(manifest.beats.base.map((b) => b.id)).toEqual(["arrive-any"]);
    expect(JSON.stringify(manifest.beats)).not.toContain("notes");
  });

  it("carries a story's objectives and pieces, and refuses a line that is no caption", async () => {
    const story = storyPack();
    const lines = ["now", "tower", "before", "after", "last"];
    const caption = (text: string) => ({ type: "atomic", kind: "caption", text });
    const ladder = {
      ...story,
      assets: {
        ...story.assets,
        ...Object.fromEntries(lines.map((id) => [id, caption(`The ${id} line.`)])),
        days: caption("{days} days left."),
        off: caption("Take the piece off {place}."),
      },
      route: { required: ["q-keep"], detours: [], unlock_quest: "q-keep" },
      objectives: {
        current: [{ quest: "q-keep", line: "now" }],
        tower: "tower",
        side: [],
        goal: { before: "before", after: "after", changes_after: "q-keep" },
        clues: [],
        timer: { days_left: "days", last_day: "last" },
      },
      pieces: {
        quests: [{ quest: "q-keep", piece: "dungeon-token" }],
        place: [],
        remove: { done: "off", expired: "off", tower: "off" },
      },
    };
    writePack("src/story", ladder);
    const result = await compilePack(storyOpts());
    expect(result.errors).toEqual([]);
    const manifest = manifestOf("ruined-keep");
    expect(manifest.objectives).toEqual(ladder.objectives);
    expect(manifest.pieces).toEqual(ladder.pieces);

    writePack("src/story", {
      ...ladder,
      objectives: { ...ladder.objectives, tower: "keep-bg" },
    });
    const bad = await compilePack(storyOpts());
    expect(bad.ok).toBe(false);
    expect(bad.errors).toContainEqual(expect.objectContaining({ path: "objectives.tower" }));
  });

  it("feeds a compiled pack's beats straight into resolveBeat, story before base", async () => {
    await compilePack(storyOpts());
    const { beats } = manifestOf("ruined-keep");
    const draw = { seed: "seed-1", drawCount: 0 };
    const atKeep = resolveBeat(beats, "space.arrive", { space: "N-keep", chapter: "ch-one" }, draw);
    expect(atKeep).toMatchObject({ layer: "story", ref: "keep-bg" });
    const elsewhere = resolveBeat(beats, "space.arrive", { space: "N-ford" }, draw);
    expect(elsewhere).toMatchObject({ layer: "base", ref: "hills-bg" });
    expect(resolveBeat(beats, "day.dawn", {}, draw)).toBeUndefined();
  });

  it("rejects a binding whose asset the story suppressed", async () => {
    writePack("src/story", {
      ...storyPack(),
      overrides: { assets: { "hills-bg": { op: "suppress" } } },
    });
    const result = await compilePack(storyOpts());
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual(
      expect.objectContaining({
        rule: "P2-2",
        code: "pack-missing-ref",
        path: "beats.base.0.pool.refs.0",
      }),
    );
  });

  it("rejects an unknown beat while reading the source pack", async () => {
    const story = storyPack();
    writePack("src/story", { ...story, beats: [{ ...story.beats[0], beat: "constructor" }] });
    const result = await compilePack(storyOpts());
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      expect.objectContaining({ rule: "P2-2", path: "beats.0.beat" }),
    ]);
  });

  it("rejects an unknown seal voice and a Tower unlock naming no chapter", async () => {
    writePack("src/story", {
      ...storyPack(),
      seals: [{ id: "seal-one", name: "One", voice: "constructor" }],
      tower: { unlock: { chapter_opens: 7 } },
    });
    const result = await compilePack(storyOpts());
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "pack-missing-ref", path: "seals.0.voice" }),
        expect.objectContaining({ rule: "P2-2", path: "tower.unlock" }),
      ]),
    );
  });

  it("lints chapter quests: one quest per space across chapters and top-level quests", async () => {
    writePack("src/story", {
      ...storyPack(),
      quests: {
        "q-raid": { name: "Raid", type: "fortress", place: { kingdom: "N", space: "N-keep" } },
      },
    });
    const result = await compilePack(storyOpts());
    expect(result.errors).toContainEqual(
      expect.objectContaining({ rule: "P2-1", path: "quests.q-raid.place.space" }),
    );
  });

  it("lints a chapter quest that names a top-level quest as that quest", async () => {
    const raid = { name: "Raid", type: "fortress", place: { kingdom: "N", space: "N-ford" } };
    const chapter = { id: "ch-one", index: 1, kingdoms: ["N"], quests: [{ id: "q-raid" }] };
    writePack("src/story", { ...storyPack(), chapters: [chapter], quests: { "q-raid": raid } });
    const ok = await compilePack(storyOpts());
    expect(ok.errors).toEqual([]);
    expect(manifestOf("ruined-keep").chapters?.[0]?.quests).toEqual([{ id: "q-raid" }]);
  });

  it("rejects two chapter-listed top-level quests on one space (P2-1)", async () => {
    const at = (space: string) => ({ name: "Q", type: "cave", place: { kingdom: "N", space } });
    const chapter = (id: string, index: number, quest: string) => ({
      id,
      index,
      kingdoms: ["N"],
      quests: [{ id: quest }],
    });
    writePack("src/story", {
      ...storyPack(),
      chapters: [chapter("ch-one", 1, "q-a"), chapter("ch-two", 2, "q-b")],
      quests: { "q-a": at("N-ford"), "q-b": at("N-ford") },
    });
    const result = await compilePack(storyOpts());
    expect(result.errors).toEqual([
      expect.objectContaining({ rule: "P2-1", path: "chapters.1.quests.0.place.space" }),
    ]);
  });
});
