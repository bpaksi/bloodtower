import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BOARD_LINE_IDS } from "../../engine/loops/game/boardLines.ts";
import { outcomeLineId } from "../../engine/loops/game/outcomeLine.ts";
import { initialShellState } from "../../engine/loops/session/state.ts";
import { projectShellView } from "../../engine/loops/session/view.ts";
import { project } from "../../engine/views/project.ts";
import { loadStoryCatalog } from "./loadStories.ts";

const packsDir = join(import.meta.dirname, "../../../../../packs");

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
  it("leaves a line out of the clips when the pack has no file for it", () => {
    const dir = mkdtempSync(join(tmpdir(), "bt-board-lines-"));
    try {
      for (const id of ["base", "test", "dracula"]) {
        cpSync(join(packsDir, id), join(dir, id), { recursive: true });
      }
      // A local `assets:pack` run may leave an index that names the file; this copy has none.
      rmSync(join(dir, "test", "assets", "index.json"), { force: true });
      const file = join(dir, "test", "pack.yaml");
      const text = readFileSync(file, "utf8");
      const edited = text.replace(
        /status: final(, speaker: narrator, text: "A tie\. Vote once more\."), path: [^}]*\}/,
        "status: placeholder$1}",
      );
      expect(edited).not.toBe(text);
      writeFileSync(file, edited);
      const narration = loadStoryCatalog(dir).stories.find((item) => item.card.id === "test")?.play
        ?.narration;
      expect(narration?.lines).toContain("tie.line~vo-01");
      expect(narration?.clips).not.toContain("tie.line~vo-01");
      expect(narration?.clips).toContain("last-choice.line~vo-01");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Pick story doors (C2-14, EV-03)", () => {
  it("has one door per story pack, Dracula not playable, and no load error", () => {
    const catalog = loadStoryCatalog(packsDir);
    expect(catalog.issues).toEqual([]);
    expect(catalog.stories.map((story) => [story.card.id, story.card.playable])).toEqual([
      ["dracula", false],
      ["test", true],
    ]);
    expect(pickStoryDoors(catalog)).toEqual([
      { id: "dracula", title: "The Count of Vellmoor", focus: false },
      { id: "test", title: "The Ruined Keep", focus: true },
    ]);
  });

  it("reports a malformed pack with its id and keeps the other doors", () => {
    const root = mkdtempSync(join(tmpdir(), "pick-story-doors-"));
    try {
      for (const id of ["base", "test", "dracula"]) {
        cpSync(join(packsDir, id), join(root, id), { recursive: true });
      }
      mkdirSync(join(root, "broken"));
      writeFileSync(join(root, "broken", "pack.yaml"), "`not yaml\n");
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories.map((story) => story.card.id)).toEqual(["dracula", "test"]);
      expect(pickStoryDoors(catalog)?.map((door) => door.id)).toEqual(["dracula", "test"]);
      expect(catalog.issues.length).toBeGreaterThan(0);
      expect(
        catalog.issues.every((item) => item.file.includes("broken") || item.file === "pack.yaml"),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a pack whose id cannot be a door instead of dropping it silently", () => {
    const root = mkdtempSync(join(tmpdir(), "pick-story-doors-"));
    try {
      for (const id of ["base", "test"]) {
        cpSync(join(packsDir, id), join(root, id), { recursive: true });
      }
      const manifest = join(root, "test", "pack.yaml");
      const original = readFileSync(manifest, "utf8");
      writeFileSync(manifest, original.replace(/^pack_id: .*$/m, "pack_id: Bad_Id"));
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories).toEqual([]);
      expect(catalog.issues.some((item) => item.path === "pack_id")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a non-format-2 pack that cannot be read instead of dropping it silently", () => {
    const root = mkdtempSync(join(tmpdir(), "pick-story-doors-"));
    try {
      for (const id of ["base", "test"]) {
        cpSync(join(packsDir, id), join(root, id), { recursive: true });
      }
      mkdirSync(join(root, "empty-door"));
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories.map((story) => story.card.id)).toEqual(["test"]);
      expect(catalog.issues.length).toBeGreaterThan(0);
      expect(catalog.issues.some((item) => item.file.includes("empty-door"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
