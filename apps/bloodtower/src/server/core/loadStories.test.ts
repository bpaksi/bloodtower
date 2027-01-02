import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_LINE_IDS } from "../../engine/loops/game/boardLines.ts";
import { outcomeLineId } from "../../engine/loops/game/outcomeLine.ts";
import { initialShellState } from "../../engine/loops/session/state.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { project } from "../../engine/views/project.ts";
import { COLD_OPEN_MOMENTS, type ColdOpenMomentId } from "../../protocols/opening.ts";
import { compileEditedFixture, FIXTURE_PACKS_DIR, unvoiceStoryLines } from "../pack/fixture.ts";
import { loadStoryCatalog } from "./loadStories.ts";

const packsDir = FIXTURE_PACKS_DIR;

const pickStoryDoors = (catalog: ReturnType<typeof loadStoryCatalog>) => {
  const state = initialShellState({ sessionId: "s", seed: "seed", stories: catalog.stories });
  state.screen = "pick-story";
  return project(projectShellView(state), { kind: "device", deviceId: "ipad-0" }).doors;
};

describe("The drawn tie's voice (#463, C5/09 tie.again)", () => {
  it("is a packed clip in packs/test, and the drawn beat names it", () => {
    const story = loadStoryCatalog(packsDir).stories.find((item) => item.card.id === "test");
    const narration = story?.play?.narration;
    expect(narration?.clips).toContain("finale-tie.again~vo-01");
    const end = { outcome: "won", sceneId: "win", chapter: 3 } as Parameters<
      typeof outcomeLineId
    >[1];
    expect(outcomeLineId(narration, end, null, "drawn")).toBe("finale-tie.again~vo-01");
  });
});

describe("#463 the board's other voiced lines", () => {
  const story = loadStoryCatalog(packsDir).stories.find((item) => item.card.id === "test");
  it("are the ten lines packs/test packs as final, and each is a packed clip", () => {
    expect([...BOARD_LINE_IDS].sort()).toEqual(
      [
        "lock.opening~vo-01",
        "lock.walked-away~vo-01",
        "last-stand.opening~vo-01",
        "last-stand.fight-won~vo-01",
        "ambush.fight-won~vo-01",
        "boss.opening~vo-01",
        "board.phase~vo-01",
        "board.falls~vo-01",
        "last-choice.line~vo-01",
        "tie.line~vo-01",
      ].sort(),
    );
    const narration = story?.play?.narration;
    for (const id of BOARD_LINE_IDS) {
      expect(narration?.lines, id).toContain(id);
      expect(narration?.clips, id).toContain(id);
    }
  });
  it("leaves a line out of the clips when the pack has no voice for it", async () => {
    const edited = await compileEditedFixture(({ test }) => {
      unvoiceStoryLines(test, ["tie.line~vo-01"]);
    });
    try {
      const narration = loadStoryCatalog(edited.packsDir).stories.find(
        (item) => item.card.id === "test",
      )?.play?.narration;
      expect(narration?.lines).toContain("tie.line~vo-01");
      expect(narration?.clips).not.toContain("tie.line~vo-01");
      expect(narration?.clips).toContain("last-choice.line~vo-01");
    } finally {
      edited.remove();
    }
  });
});

describe("Pick story doors (C2-14, EV-03), from compiled pack-v3 packs (#952)", () => {
  const copyFixture = () => {
    const root = mkdtempSync(join(tmpdir(), "pick-story-doors-"));
    for (const id of ["base", "test"]) {
      cpSync(join(packsDir, id), join(root, id), { recursive: true });
    }
    return root;
  };

  it("has one door per story pack, the base pack is not a door, the unready story not playable, and no load error", () => {
    const catalog = loadStoryCatalog(packsDir);
    expect(catalog.issues).toEqual([]);
    expect(catalog.packs.map((pack) => [pack.id, pack.kind])).toEqual([
      ["base", "base"],
      ["dracula", "story"],
      ["test", "story"],
    ]);
    expect(catalog.stories.map((story) => [story.card.id, story.card.playable])).toEqual([
      ["dracula", false],
      ["test", true],
    ]);
    expect(pickStoryDoors(catalog)).toEqual([
      { id: "dracula", title: "The Count of Vellmoor", focus: false, playable: false },
      { id: "test", title: "The Ruined Keep", focus: true },
    ]);
  });

  it("reports a malformed manifest with its folder and keeps the other doors", () => {
    const root = copyFixture();
    try {
      mkdirSync(join(root, "broken"));
      writeFileSync(join(root, "broken", "manifest.json"), "{ not json\n");
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories.map((story) => story.card.id)).toEqual(["test"]);
      expect(catalog.issues.length).toBeGreaterThan(0);
      expect(catalog.issues.every((item) => item.file.includes("broken"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a manifest the runtime schema refuses instead of dropping it silently", () => {
    const root = copyFixture();
    try {
      const manifest = join(root, "test", "manifest.json");
      const pack = JSON.parse(readFileSync(manifest, "utf8"));
      writeFileSync(manifest, JSON.stringify({ ...pack, id: "Bad_Id" }));
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories).toEqual([]);
      expect(catalog.issues.some((item) => item.file.includes("test"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports an uncompiled or pack-v2 folder, and skips an empty one quietly", () => {
    const root = copyFixture();
    try {
      mkdirSync(join(root, "empty-door"));
      mkdirSync(join(root, "old-v2"));
      writeFileSync(join(root, "old-v2", "pack.yaml"), "pack_id: old-v2\n");
      mkdirSync(join(root, "source-only"));
      writeFileSync(join(root, "source-only", "pack.json"), "{}\n");
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories.map((story) => story.card.id)).toEqual(["test"]);
      expect(catalog.issues.some((item) => item.file.includes("old-v2"))).toBe(true);
      expect(catalog.issues.some((item) => item.file.includes("source-only"))).toBe(true);
      expect(catalog.issues.some((item) => item.file.includes("empty-door"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a packed media file that is missing (A1-19)", () => {
    const root = copyFixture();
    try {
      const manifest = JSON.parse(readFileSync(join(root, "test", "manifest.json"), "utf8"));
      const file = Object.values(manifest.assets as Record<string, { file?: string }>).find(
        (asset) => typeof asset.file === "string",
      )?.file;
      expect(file).toBeDefined();
      rmSync(join(root, "test", file as string));
      const catalog = loadStoryCatalog(root);
      expect(catalog.issues.some((item) => item.rule === "A1-19")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a story's shared start, first-move line and setup manifest (#1166, #1114, #1168)", () => {
  const ASSIGNMENTS = ["N", "E", "S", "W"].map((kingdom, index) => ({
    hero: `hero-${"abcd"[index]}`,
    kingdom,
  }));
  const setup = {
    markers: { placed: [{ space: "N-egans-end", count: 1 }], held: 2 },
    skulls: { in_play: 22, spare: 2 },
    box: ["all cards"],
  };

  it("reach the play data, and one list replaces the pack's steps", async () => {
    const first_move = { line: "Look up.", ipad: "Then choose." };
    const start = { mode: "all-same", space: "N-egans-end", assignments: ASSIGNMENTS };
    const edited = await compileEditedFixture(({ test }) =>
      Object.assign(test, { start, setup, first_move }),
    );
    try {
      const catalog = loadStoryCatalog(edited.packsDir);
      expect(catalog.issues).toEqual([]);
      const story = catalog.stories.find((item) => item.card.id === "test");
      expect(story?.play).toMatchObject({ start, firstMove: first_move });
      expect(story?.setup?.map((step) => step.id)).toEqual(["game-list"]);
      expect(story?.setupManifest).toEqual(setup);
    } finally {
      edited.remove();
    }
  });

  it("the older start and steps load as they did", () => {
    const story = loadStoryCatalog(packsDir).stories.find((item) => item.card.id === "test");
    expect(story?.play?.start).toEqual({
      mode: "one-per-kingdom-citadel",
      assignments: ASSIGNMENTS,
    });
    expect(story?.play?.firstMove).toBeUndefined();
    expect(story?.setupManifest).toBeUndefined();
    expect(story?.setup?.map((step) => step.id)).toEqual(["seals-and-skulls", "place-heroes"]);
  });

  it("a compiled pack that starts on a space the Board lacks is Not ready, and says why", () => {
    const root = mkdtempSync(join(tmpdir(), "start-nowhere-"));
    try {
      for (const id of ["base", "test"])
        cpSync(join(packsDir, id), join(root, id), { recursive: true });
      const path = join(root, "test", "manifest.json");
      const manifest = JSON.parse(readFileSync(path, "utf8"));
      manifest.start = { mode: "all-same", space: "N-nowhere", assignments: ASSIGNMENTS };
      manifest.board.spaces["N-nowhere"] = structuredClone(manifest.board.spaces["N-egans-end"]);
      writeFileSync(path, JSON.stringify(manifest));
      const catalog = loadStoryCatalog(root);
      expect(catalog.issues.map((item) => item.message)).toContain(
        'P2-1: story test starts on "N-nowhere", which is not on the Board, so it is listed as Not ready.',
      );
      expect(catalog.stories[0]?.card.playable).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("forwards compiled pack rumours into story.play.rumours (#1147)", () => {
    const root = mkdtempSync(join(tmpdir(), "story-rumours-"));
    try {
      for (const id of ["base", "test"])
        cpSync(join(packsDir, id), join(root, id), { recursive: true });
      const path = join(root, "test", "manifest.json");
      const manifest = JSON.parse(readFileSync(path, "utf8"));
      manifest.rumours = {
        detours: { shrine: "Loaded shrine rumour." },
        fallback: "Loaded fallback rumour.",
      };
      writeFileSync(path, JSON.stringify(manifest));
      const story = loadStoryCatalog(root).stories.find((item) => item.card.id === "test");
      expect(story?.play?.rumours).toEqual(manifest.rumours);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("#1416 a top-level quest's dungeon block", () => {
  it("reaches the chapter quest the engine reads, and lint checks it there", async () => {
    const dungeon = { type: "tomb", effects: { done: [{ kind: "set-flag", flag: "deep" }] } };
    let questId = "";
    const edited = await compileEditedFixture(({ test }) => {
      const chapters = test.chapters as Array<{ quests: Array<{ id: string }> }>;
      questId = chapters[0]?.quests[0]?.id ?? "";
      const quests = (test.quests ?? {}) as Record<string, object>;
      test.quests = {
        ...quests,
        [questId]: {
          name: "The Deep",
          type: "tomb",
          place: { kingdom: "N", space: "random" },
          dungeon,
        },
      };
      const entry = chapters[0]?.quests[0] as Record<string, unknown>;
      entry.quest_type = "tomb";
    });
    try {
      const story = loadStoryCatalog(edited.packsDir).stories.find(
        (item) => item.card.id === "test",
      );
      const quest = story?.play?.quests.chapters[0]?.quests.find((row) => row.id === questId);
      expect(quest?.dungeon).toEqual(dungeon);
    } finally {
      edited.remove();
    }
  });
});

describe("the cold open's words come from the pack (DEC-1038, #1384)", () => {
  const caption = (text: string) => ({ type: "atomic", kind: "caption", text, status: "final" });
  const words = Object.fromEntries(COLD_OPEN_MOMENTS.map((id, index) => [id, `Beat ${index}.`]));
  const captions = (ids: readonly string[]) =>
    Object.fromEntries(
      ids.map((id) => [`${id}.caption`, caption(words[id as ColdOpenMomentId] ?? "")]),
    );

  /** The fixture's story with these cold open captions, as `id`. */
  const load = async (ids: readonly string[], id = "test") => {
    const edited = await compileEditedFixture(({ test }) => {
      Object.assign(test.assets as object, captions(ids));
    });
    try {
      if (id !== "test") {
        const folder = join(edited.packsDir, "test");
        const path = join(folder, "manifest.json");
        const manifest = JSON.parse(readFileSync(path, "utf8")) as { id: string };
        writeFileSync(path, JSON.stringify({ ...manifest, id }));
        renameSync(folder, join(edited.packsDir, id));
      }
      const catalog = loadStoryCatalog(edited.packsDir);
      const story = catalog.stories.find((item) => item.card.id === id);
      return {
        opening: story?.play?.opening,
        issues: catalog.issues.filter((issue) => issue.rule === "cold-open"),
      };
    } finally {
      edited.remove();
    }
  };

  it("all four captions make the cold open, for any story", async () => {
    expect(await load(COLD_OPEN_MOMENTS)).toEqual({ opening: words, issues: [] });
    expect(await load(COLD_OPEN_MOMENTS, "ruined-keep")).toEqual({ opening: words, issues: [] });
  });

  it("a story with none keeps the stair, and says nothing", async () => {
    expect(await load([])).toEqual({ opening: "stair", issues: [] });
  });

  it.each([
    ["the Ruined Keep with none", [], "ruined-keep"],
    ["the Ruined Keep with one missing", COLD_OPEN_MOMENTS.slice(1), "ruined-keep"],
    ["another story with only some", COLD_OPEN_MOMENTS.slice(0, 2), "test"],
  ])("%s plays no opening and reports the pack", async (_name, ids, id) => {
    const loaded = await load(ids, id);
    expect(loaded.opening).toBe("none");
    expect(loaded.issues).toHaveLength(1);
    expect(loaded.issues[0]?.message).toContain("no caption for cold-open.");
  });
});
