import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_LINE_IDS } from "../../engine/loops/game/boardLines.ts";
import { outcomeLineId } from "../../engine/loops/game/outcomeLine.ts";
import { initialShellState } from "../../engine/loops/session/state.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { project } from "../../engine/views/project.ts";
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
      { id: "dracula", title: "The Count of Vellmoor", focus: false },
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
