import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { storyPackSchema } from "../../../protocols/pack-v2/story.ts";
import { loadStoryCatalog } from "../../core/loadStories.ts";
import { lintBuildSet, lintPackRoot, lintPath } from "../../scripts/packLint.ts";
import { formatPackV2Issues, loadPackV2Dir } from "./load.ts";

const repoRoot = join(import.meta.dirname, "../../../../../../");
const packsV2 = join(repoRoot, "packs");
const basePack = join(packsV2, "base");
const testPack = join(packsV2, "test");

const tempPacksV2 = () => {
  const root = mkdtempSync(join(tmpdir(), "pack-v2-root-"));
  const storyDir = join(root, "test");
  cpSync(testPack, storyDir, { recursive: true });
  cpSync(basePack, join(root, "base"), { recursive: true });
  return { root, storyDir };
};

describe("pack format v2 lint", () => {
  it("loads the base content pack with 60 board spaces", () => {
    const result = loadPackV2Dir(basePack, packsV2);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "base-content") return;
    expect(result.pack.heroes).toHaveLength(6);
    expect(result.pack.board.spaces).toHaveLength(60);
    expect(result.pack.quest_types.map((q) => q.id)).toEqual([
      "tomb",
      "cave",
      "encampment",
      "fortress",
      "ruins",
      "shrine",
    ]);
  });

  it("loads the Proving Grounds story against base content", () => {
    const result = loadPackV2Dir(testPack, packsV2);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== "story") return;
    expect(result.pack.day.move_roll).toEqual({ dice: "2d4", floor: 2, modifiers: false });
    expect(result.pack.start.assignments).toHaveLength(4);
    expect(result.base.pack_id).toBe("base");
  });

  it("passes pack:lint for packs/test", () => {
    const report = lintPath("packs/test", repoRoot);
    expect(report.exitCode).toBe(0);
    expect(report.lines[0]).toContain("OK test");
  });

  it("refuses an unknown manifest key (no code in packs)", () => {
    const { root, storyDir } = tempPacksV2();
    try {
      const manifest = join(storyDir, "pack.yaml");
      const text = readFileSync(manifest, "utf8");
      writeFileSync(manifest, `${text}\nrun: eval("hack")\n`);
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((item) => item.rule === "P2-1")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("says why spaces lose their region when pack.yaml has region labels with no id", () => {
    const root = mkdtempSync(join(tmpdir(), "pack-v2-"));
    try {
      const base = join(root, "base");
      cpSync(basePack, base, { recursive: true });
      const manifest = join(base, "pack.yaml");
      writeFileSync(
        manifest,
        readFileSync(manifest, "utf8").replace(
          "  spaces: []",
          "  region_labels:\n    - {name: The Great Woods}\n  spaces: []",
        ),
      );
      const result = loadPackV2Dir(base, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const cause = result.issues.find((item) => item.file === "pack.yaml");
      expect(cause?.rule).toBe("P2-2");
      expect(cause?.path).toBe("board.region_labels");
      expect(cause?.message).toMatch(/no id/);
      expect(cause?.message).toMatch(/board\/spaces\.json/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses an effect outside the fixed set", () => {
    const { root, storyDir } = tempPacksV2();
    try {
      const manifest = join(storyDir, "pack.yaml");
      const text = readFileSync(manifest, "utf8").replace("kind: set-flag", "kind: run-script");
      writeFileSync(manifest, text);
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((item) => item.rule === "P2-1")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    ["names none", "", /names no Tower unlock/],
    [
      "names two",
      "tower:\n  unlock: {chapter_quests_done: 3, quest_done: the-lock}",
      /exactly one/,
    ],
    ["names a chapter it has not", "tower:\n  unlock: {chapter_quests_done: 9}", /chapter 9/],
  ])("DEC-645: refuses a playable story whose Tower unlock %s", (_name, block, message) => {
    const { root, storyDir } = tempPacksV2();
    try {
      const manifest = join(storyDir, "pack.yaml");
      const text = readFileSync(manifest, "utf8");
      const edited = text.replace("tower:\n  unlock: {chapter_quests_done: 3}", block);
      expect(edited).not.toBe(text);
      writeFileSync(manifest, edited);
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.map((item) => item.message).join("\n")).toMatch(message);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("loads a story that also has markdown notes with backticks", () => {
    const { root, storyDir } = tempPacksV2();
    try {
      writeFileSync(
        join(storyDir, "CONVERSION-NOTES.md"),
        "# Notes\n\n`script.yaml` is generated by `python3 scripts/dracula-pack-convert.py` from `a...\n",
      );
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("validates only pack.yaml when playable is false", () => {
    const { root, storyDir } = tempPacksV2();
    try {
      const manifest = join(storyDir, "pack.yaml");
      const text = readFileSync(manifest, "utf8").replace("playable: true", "playable: false");
      writeFileSync(manifest, text);
      writeFileSync(join(storyDir, "CONVERSION-NOTES.md"), "`script.yaml`\n");
      writeFileSync(join(storyDir, "script.yaml"), ":\n  - [\n");
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a stray file that is not markdown and not pack data", () => {
    const { root, storyDir } = tempPacksV2();
    try {
      writeFileSync(join(storyDir, "notes.txt"), "not a pack file");
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((item) => item.file === "notes.txt")).toBe(true);
      expect(result.issues.some((item) => item.message.includes("CONVERSION-NOTES"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const withAsset = (yaml: string) => {
    const { root, storyDir } = tempPacksV2();
    const manifest = join(storyDir, "pack.yaml");
    const text = readFileSync(manifest, "utf8").replace(/\nassets:[\s\S]*$/, `\n${yaml.trim()}\n`);
    writeFileSync(manifest, text);
    return { root, storyDir };
  };

  it("fails a non-placeholder still whose path is not on disk", () => {
    const { root, storyDir } = withAsset(`
assets:
  - {id: still.hall, type: still, target: storyboard, status: final, path: assets/missing-hall.png}
`);
    try {
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(
        result.issues.some((item) => item.rule === "P2-2" && item.path.includes("still.hall")),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("warns, and still loads, when a placeholder still has no file", () => {
    const { root, storyDir } = withAsset(`
assets:
  - {id: still.hall, type: still, target: storyboard, status: placeholder}
`);
    try {
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.warnings.some((item) => item.rule === "W-asset")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails a non-placeholder audio path that is not on disk", () => {
    const { root, storyDir } = withAsset(`
assets:
  - {id: vo.narrator, type: line, target: storyboard, status: final, path: audio/narrator.m4a}
`);
    try {
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(
        result.issues.some((item) => item.rule === "P2-2" && item.file === "audio/narrator.m4a"),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("loads a non-placeholder audio asset when the file is in the pack", () => {
    const { root, storyDir } = withAsset(`
assets:
  - {id: vo.narrator, type: line, target: storyboard, status: final, path: audio/narrator.m4a}
`);
    try {
      mkdirSync(join(storyDir, "audio"), { recursive: true });
      writeFileSync(join(storyDir, "audio", "narrator.m4a"), "x");
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a pack.yaml that starts with a backtick instead of dropping the door", () => {
    const root = mkdtempSync(join(tmpdir(), "pack-catalog-"));
    try {
      const broken = join(root, "test");
      cpSync(testPack, broken, { recursive: true });
      writeFileSync(join(broken, "pack.yaml"), "`not yaml\n");
      mkdirSync(join(root, "notes"));
      writeFileSync(
        join(root, "notes", "pack.yaml"),
        "pack_id: notes\ntitle: Notes\nversion: 0.1.0\nengine_min: 0.1.0\nplayable: false\n",
      );
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories.map((story) => story.card.id)).toEqual(["notes"]);
      expect(catalog.stories[0]?.card.playable).toBe(false);
      expect(catalog.stories[0]?.card.cover).toBeNull();
      expect(catalog.issues.some((item) => item.file === "pack.yaml" && item.rule === "P2-1")).toBe(
        true,
      );
      expect(catalog.issues.some((item) => item.message.includes("format: 2"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a base pack board the play content cannot read instead of dropping it", () => {
    const root = mkdtempSync(join(tmpdir(), "pack-catalog-"));
    try {
      // A base pack with its spaces inline in pack.yaml and no board/spaces.json: the pack loads,
      // but the play content reads the board from the file.
      const base = join(root, "inline-base");
      cpSync(join(packsV2, "base"), base, { recursive: true });
      const board = readFileSync(join(base, "board", "spaces.json"), "utf8");
      rmSync(join(base, "board"), { recursive: true });
      const spaces = JSON.stringify((JSON.parse(board) as { spaces: unknown }).spaces);
      const regions = JSON.stringify(
        (JSON.parse(board) as { region_labels: unknown }).region_labels,
      );
      writeFileSync(
        join(base, "pack.yaml"),
        readFileSync(join(packsV2, "base", "pack.yaml"), "utf8")
          .replace("pack_id: base", "pack_id: inline-base")
          .replace("  spaces: []", `  region_labels: ${regions}\n  spaces: ${spaces}`),
      );
      const story = join(root, "test");
      cpSync(testPack, story, { recursive: true });
      writeFileSync(
        join(story, "pack.yaml"),
        readFileSync(join(testPack, "pack.yaml"), "utf8").replace(
          "base_pack: base",
          "base_pack: inline-base",
        ),
      );
      const catalog = loadStoryCatalog(root);
      expect(catalog.stories.map((s) => s.card.id)).toEqual(["test"]);
      expect(catalog.defaultPlay).toBeNull();
      expect(catalog.issues).toContainEqual(
        expect.objectContaining({ rule: "P2-1", file: "inline-base/board/spaces.json" }),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not report CONVERSION-NOTES when the host loads the repo packs", () => {
    const catalog = loadStoryCatalog(join(repoRoot, "packs"));
    expect(catalog.issues.filter((item) => item.file.includes("CONVERSION-NOTES"))).toEqual([]);
    const testStory = catalog.stories.find((story) => story.card.id === "test");
    const dracula = catalog.stories.find((story) => story.card.id === "dracula");
    expect(testStory?.card.playable).toBe(true);
    // The card reads `cover:` (#650 item 5), not a hardcoded cover.png.
    expect(testStory?.card.cover).toBe("/packs/test/assets/painting.cover.webp");
    expect(dracula?.card.playable).toBe(false);
    expect(dracula?.card.title).toBe("The Count of Vellmoor");
    expect(dracula?.card.players).toBeNull();
    expect(dracula?.card.cover).toBe("/packs/dracula/assets/cover.png");
    expect(testStory?.setup.map((step) => step.id)).toEqual(["seals-and-skulls", "place-heroes"]);
    expect(testStory?.setup.map((step) => step.label)).toEqual([
      "Place the seals on the tower and load the skulls into the chute.",
      "Stand each hero on their start building.",
    ]);
    expect(testStory?.card.title).toBe("The Ruined Keep");
    expect(testStory?.card.tagline).toBe(
      "Raiders have closed the roads around Greyford. The herald asks for help.",
    );
  });

  it("shows a playable pack's cover: file on Pick Story, and no cover without one (#650 item 5)", () => {
    const root = mkdtempSync(join(tmpdir(), "pack-story-cover-"));
    try {
      cpSync(join(packsV2, "base"), join(root, "base"), { recursive: true });
      cpSync(join(packsV2, "test"), join(root, "test"), { recursive: true });
      // #649: the old cover.png is gone; the card reads `cover:` only.
      expect(existsSync(join(root, "test", "assets", "cover.png"))).toBe(false);
      const card = () =>
        loadStoryCatalog(root).stories.find((story) => story.card.id === "test")?.card;
      expect(card()?.cover).toBe("/packs/test/assets/painting.cover.webp");
      const manifest = join(root, "test", "pack.yaml");
      writeFileSync(
        manifest,
        readFileSync(manifest, "utf8").replace("cover: assets/painting.cover.webp\n", ""),
      );
      expect(card()?.playable).toBe(true);
      expect(card()?.cover).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("lints every door under the configured packs folder", () => {
    const report = lintBuildSet(repoRoot);
    expect(report.exitCode).toBe(0);
    expect(report.lines.some((line) => line.startsWith("OK test "))).toBe(true);
    expect(report.lines.some((line) => line.startsWith("OK base "))).toBe(true);
    expect(report.lines.some((line) => line.startsWith("OK dracula "))).toBe(true);
  });

  it("fails the build walk when any door fails", () => {
    const root = mkdtempSync(join(tmpdir(), "pack-doors-"));
    try {
      const bad = join(root, "bad");
      mkdirSync(bad);
      writeFileSync(join(bad, "pack.yaml"), "format: 2\nkind: story\n");
      const report = lintPackRoot(root, repoRoot);
      expect(report.exitCode).not.toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails a metadata-only pack whose cover file is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "pack-cover-"));
    try {
      cpSync(join(repoRoot, "packs", "dracula"), dir, { recursive: true });
      rmSync(join(dir, "assets", "cover.png"));
      const result = loadPackV2Dir(dir);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((item) => item.rule === "P2-2" && item.path === "cover")).toBe(
        true,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses a flag read that is never set", () => {
    const { root, storyDir } = tempPacksV2();
    try {
      const manifest = join(storyDir, "pack.yaml");
      const text = readFileSync(manifest, "utf8").replace(
        "flag: proving-grounds-open",
        "flag: never-written",
      );
      writeFileSync(manifest, text);
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((item) => item.rule === "P2-3")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

type Loaded = Extract<ReturnType<typeof loadPackV2Dir>, { ok: true; kind: "story" }>;

const loadKeep = (): Loaded["pack"] => {
  const result = loadPackV2Dir(testPack, packsV2);
  if (!result.ok || result.kind !== "story") {
    throw new Error(`test pack did not load: ${JSON.stringify(result)}`);
  }
  return result.pack;
};

const questsOf = (pack: Loaded["pack"]) => pack.chapters.flatMap((c) => c.quests);

describe("The Ruined Keep pack (C3-03)", () => {
  it("EV-02 ruined keep skeleton: three chapters, six quests, DEC-662's places and kingdoms", () => {
    const pack = loadKeep();
    expect(pack.title).toBe("The Ruined Keep");
    expect(pack.pack_id).toBe("test");
    expect(pack.chapters.map((c) => ({ id: c.id, index: c.index, kingdoms: c.kingdoms }))).toEqual([
      { id: "the-roads", index: 1, kingdoms: ["N"] },
      { id: "the-keep", index: 2, kingdoms: ["N", "E"] },
      { id: "the-tower", index: 3, kingdoms: ["N", "E", "S", "W"] },
    ]);
    expect(pack.chapters.map((c) => c.quests.map((q) => q.id))).toEqual([
      ["herald", "ambush"],
      ["barrow", "shrine"],
      ["lock", "last-stand"],
    ]);
    expect(questsOf(pack)).toHaveLength(6);
    const place = (id: string) => questsOf(pack).find((q) => q.id === id)?.place;
    expect(place("herald")).toEqual({ space: "N-egans-end", type: "village" });
    expect(place("ambush")).toEqual({ space: "N-muted-forest", type: "wild" });
    expect(place("barrow")?.space).toBe("E-utars-barrows");
    // The schema's place type is village or wild only, so a sanctuary is the building's "village" side.
    expect(place("shrine")).toEqual({ space: "E-greater-tombstones", type: "village" });
    expect(place("lock")?.space).toBe("S-howling-desert");
    expect(place("last-stand")?.space).toBe("W-the-grass-sea");
    // The Barrow is the one Tomb; the five others are plain scenes with no quest_type.
    expect(questsOf(pack).map((q) => q.quest_type ?? null)).toEqual([
      null,
      null,
      "tomb",
      null,
      null,
      null,
    ]);
    const sceneQuests = questsOf(pack).filter((q) => q.quest_type === undefined);
    expect(sceneQuests.every((q) => q.scene !== undefined)).toBe(true);
    // Each place sits on the board space DEC-662 names (building read from the base board).
    const board = JSON.parse(readFileSync(join(basePack, "board", "spaces.json"), "utf8")) as {
      spaces: Array<{ id: string; name: string; building?: string }>;
    };
    const spaceOf = (id: string) => board.spaces.find((s) => s.id === place(id)?.space);
    expect(spaceOf("herald")?.building).toBe("village");
    expect(spaceOf("shrine")?.building).toBe("sanctuary");
    expect(spaceOf("ambush")?.name).toBe("Muted Forest");
    expect(spaceOf("lock")?.name).toBe("Howling Desert");
    expect(spaceOf("last-stand")?.name).toBe("The Grass Sea");
  });

  it("DEC-692: Ambush pays a toll and fights; the Last Stand fights a foe the pack does not name", () => {
    const pack = loadKeep();
    const scene = (id: string) => pack.scenes?.find((s) => s.id === id);
    const ambush = scene("ambush");
    expect(ambush?.options.map((o) => o.id)).toEqual(["fight", "pay-the-toll"]);
    expect(ambush?.options[1]?.cost).toEqual({ kind: "toll" });
    expect(ambush?.options[0]?.effects.some((e) => e.kind === "battle")).toBe(true);
    const last = scene("last-stand");
    expect(last?.options.some((o) => o.effects.some((e) => e.kind === "battle"))).toBe(true);
    // DEC-647: the schema has no foe field on a battle effect, so the engine draws the level-3 foe.
    for (const option of last?.options ?? []) {
      for (const effect of option.effects) {
        if (effect.kind === "battle") expect(Object.keys(effect)).toEqual(["kind"]);
      }
    }
    // Hit points and corruption appear only as costs; the one cost in the pack is the toll.
    const costs = (pack.scenes ?? []).flatMap((s) => s.options.map((o) => o.cost?.kind ?? null));
    expect(costs.filter((k) => k !== null)).toEqual(["toll"]);
  });

  it("EV-07 ruined keep items: three items, each from its own quest", () => {
    const pack = loadKeep();
    expect(pack.items).toEqual([
      expect.objectContaining({
        id: "tomas-map",
        from: { quest: "herald", option: "take-the-job" },
      }),
      expect.objectContaining({ id: "signet", from: { quest: "barrow" } }),
      expect.objectContaining({
        id: "oath-blade",
        from: { quest: "shrine", option: "pray-at-the-altar" },
      }),
    ]);
    const optionsNeeding = (pack.scenes ?? []).flatMap((s) =>
      s.options.filter((o) => o.needs_item !== undefined).map((o) => `${s.id}/${o.id}`),
    );
    expect(optionsNeeding).toEqual(["lock/turn-the-signet"]);
    const lock = pack.scenes?.find((s) => s.id === "lock");
    expect(lock?.options.find((o) => o.id === "turn-the-signet")?.needs_item).toBe("signet");
    // C4/07 EV-05: exactly two options, and Walk away is free and leaves The Lock open (DEC-654).
    expect(lock?.options.map((o) => o.id)).toEqual(["turn-the-signet", "walk-away"]);
    expect(lock?.options[1]).toEqual({
      id: "walk-away",
      label: "Walk away",
      effects: [{ kind: "leave" }],
    });
    // Given only where DEC-672, DEC-673 say; the Signet comes from the Tomb game, not a scene.
    const givers = (pack.scenes ?? []).flatMap((s) =>
      s.options.flatMap((o) =>
        o.effects.flatMap((e) => (e.kind === "item" ? [`${s.id}/${o.id}:${e.item}`] : [])),
      ),
    );
    expect(givers.sort()).toEqual([
      "herald/take-the-job:tomas-map",
      "shrine/pray-at-the-altar:oath-blade",
    ]);
  });

  it("EV-04 the endings branch on a flag set by the Tower's last choice", () => {
    const pack = loadKeep();
    const tower = pack.chapters.find((c) => c.id === "the-tower");
    expect(tower?.end?.effects.length).toBeGreaterThan(0);
    const choice = pack.scenes?.find((s) => s.id === "tower-end");
    expect(choice?.options).toHaveLength(2);
    const flagsSet = (choice?.options ?? []).map((o) =>
      o.effects.flatMap((e) => (e.kind === "flag" ? [e.flag] : [])),
    );
    expect(flagsSet.every((f) => f.length === 1)).toBe(true);
    const [a, b] = flagsSet.flat();
    expect(a).not.toBe(b);
    const win = pack.endings?.win ?? [];
    expect(win).toHaveLength(2);
    expect(win.map((l) => l.when)).toEqual([
      { type: "flag", flag: a, value: true },
      { type: "flag", flag: b, value: true },
    ]);
    expect(pack.endings?.loss.map((l) => l.way).sort()).toEqual([
      "buildings",
      "corruption",
      "skulls",
    ]);
  });

  interface RawOption {
    id: string;
    cost?: unknown;
    effects: unknown[];
  }
  interface RawDoc {
    scenes: Array<{ id: string; options: RawOption[] }>;
    endings: { win: Array<Record<string, unknown>>; loss: unknown[] };
  }
  interface ZodDef {
    type?: string;
    shape?: Record<string, unknown>;
    element?: unknown;
    options?: unknown[];
    getter?: () => unknown;
    in?: unknown;
    innerType?: unknown;
  }

  const withScenes = (edit: (doc: RawDoc) => void) => {
    const { root, storyDir } = tempPacksV2();
    const manifest = join(storyDir, "pack.yaml");
    const doc = parseYaml(readFileSync(manifest, "utf8"));
    edit(doc);
    writeFileSync(manifest, stringifyYaml(doc));
    return { root, storyDir };
  };

  it("EV-03 a copy of The Ambush with a fourth effect fails lint, naming the option", () => {
    const { root, storyDir } = withScenes((doc) => {
      const ambush = doc.scenes.find((s) => s.id === "ambush");
      const toll = ambush?.options.find((o) => o.id === "pay-the-toll");
      if (!toll) throw new Error("no toll option");
      toll.effects = [
        { kind: "flag", flag: "f1" },
        { kind: "flag", flag: "f2" },
        { kind: "flag", flag: "f3" },
        { kind: "flag", flag: "f4" },
      ];
    });
    try {
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((i) => i.message.includes("pay-the-toll"))).toBe(true);
      expect(formatPackV2Issues(result.issues).join("\n")).toContain("pay-the-toll");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("EV-03 a copy of The Ambush with an item as its cost fails lint, naming the option", () => {
    const { root, storyDir } = withScenes((doc) => {
      const ambush = doc.scenes.find((s) => s.id === "ambush");
      const toll = ambush?.options.find((o) => o.id === "pay-the-toll");
      if (!toll) throw new Error("no toll option");
      toll.cost = { kind: "item", item: "signet" };
    });
    try {
      const result = loadPackV2Dir(storyDir, root);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.issues.some((i) => i.message.includes("pay-the-toll"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("EV-04 a win line with no condition, or a missing loss way, fails lint", () => {
    const noCond = withScenes((doc) => {
      delete doc.endings.win[0]?.when;
    });
    const noLoss = withScenes((doc) => {
      doc.endings.loss.pop();
    });
    try {
      for (const { root, storyDir } of [noCond, noLoss]) {
        const result = loadPackV2Dir(storyDir, root);
        expect(result.ok).toBe(false);
      }
    } finally {
      rmSync(noCond.root, { recursive: true, force: true });
      rmSync(noLoss.root, { recursive: true, force: true });
    }
  });

  // EV-05. The fields that carry player-facing text. The pack `title` is checked by EV-06.
  const COPY_FIELDS = [
    "title",
    "tagline",
    "narration",
    "text",
    "label",
    "name",
    "line",
    "goal",
    "hook",
    "summary",
  ];
  // String fields that are ids, references, paths or engine-owned strings, not story copy.
  const NOT_COPY_FIELDS = [
    "pack_id",
    "cover",
    "version",
    "engine_min",
    "base_pack",
    "id",
    "when",
    "hero",
    "default",
    "kingdom",
    "speaker",
    "voice",
    "cue",
    "token",
    "space",
    "lead",
    "flag",
    "counter",
    "chapter",
    "scene",
    "item",
    "needs_item",
    "quest",
    "option",
    "quest_type",
    "path",
    "from",
  ];

  /** Names of every string-valued field the story schema declares, found by walking the schema. */
  const stringFieldNames = (
    schema: unknown,
    name: string,
    out: Set<string>,
    seen: Set<unknown>,
  ) => {
    if (seen.has(schema)) return;
    seen.add(schema);
    const def = (schema as { _zod?: { def?: ZodDef } })._zod?.def;
    if (!def) return;
    switch (def.type) {
      case "string":
        out.add(name);
        return;
      case "object":
        for (const [key, child] of Object.entries(def.shape ?? {})) {
          stringFieldNames(child, key, out, seen);
        }
        return;
      case "array":
        stringFieldNames(def.element, name, out, seen);
        return;
      case "union":
        for (const option of def.options ?? []) stringFieldNames(option, name, out, seen);
        return;
      case "lazy":
        stringFieldNames(def.getter?.(), name, out, seen);
        return;
      case "pipe":
        stringFieldNames(def.in, name, out, seen);
        return;
      default:
        if (def.innerType) stringFieldNames(def.innerType, name, out, seen);
    }
  };

  it("EV-05 the copy scan's field list is every free-text string field in the schema", () => {
    const found = new Set<string>();
    stringFieldNames(storyPackSchema, "(root)", found, new Set());
    const known = new Set([...COPY_FIELDS, ...NOT_COPY_FIELDS]);
    const unlisted = [...found].filter((name) => !known.has(name));
    // A new string field must be added to COPY_FIELDS or NOT_COPY_FIELDS, so it is not skipped.
    expect(unlisted).toEqual([]);
    for (const name of ["tagline", "text", "label", "title"]) expect(found.has(name)).toBe(true);
  });

  it("EV-05 every player-facing value in the pack files is a [COPY: ...] placeholder", () => {
    // Paths Loremaster has filled. Future copy PRs add their filled paths here in the
    // same PR. Unlisted player-facing values must still start with "[COPY:".
    const filledCopyPaths = new Set([
      "pack.yaml.scenes.0.options.0.label", // herald / take-the-job
      "pack.yaml.scenes.0.options.1.label", // herald / ask-pay-first
      "pack.yaml.scenes.1.options.0.label", // ambush / fight (hidden in C3)
      "pack.yaml.scenes.1.options.1.label", // ambush / pay-the-toll
      "pack.yaml.tagline",
      "pack.yaml.chapters.0.start.effects.0.lines.0.text", // the-roads start / opening
      "pack.yaml.chapters.0.end.effects.0.lines.0.text", // the-roads end / chapter 1 win
      "pack.yaml.chapters.1.start.effects.0.lines.0.text", // the-keep start / chapter 2 opening
      "pack.yaml.chapters.2.start.effects.0.lines.0.text", // the-tower start / chapter 3 opening
      "pack.yaml.chapters.2.end.effects.0.lines.0.text", // the-tower end / last choice, part 1
      "pack.yaml.chapters.2.end.effects.0.lines.1.text", // the-tower end / last choice, part 2
      "pack.yaml.scenes.2.options.0.label", // shrine / pray-at-the-altar
      "pack.yaml.scenes.2.options.1.label", // shrine / leave-the-shrine
      "pack.yaml.scenes.3.options.0.label", // lock / turn-the-signet
      "pack.yaml.scenes.3.options.1.label", // lock / walk-away
      "pack.yaml.scenes.4.options.0.label", // last-stand / hold-the-gate
      "pack.yaml.scenes.4.options.1.label", // last-stand / rally-the-guard
      "pack.yaml.scenes.5.options.0.label", // tower-end / break-the-seal
      "pack.yaml.scenes.5.options.1.label", // tower-end / swear-the-oath
      "pack.yaml.items.0.label", // tomas-map
      "pack.yaml.items.1.label", // signet
      "pack.yaml.items.2.label", // oath-blade
      "pack.yaml.seals.0.name", // The Road Seal
      "pack.yaml.seals.1.name", // The Keep Seal
      "pack.yaml.seals.2.name", // The Warden's Seal
      "pack.yaml.adversary.name", // The Warden, his name ruled in DEC-688
      "pack.yaml.endings.win.0.text", // win-break
      "pack.yaml.endings.win.1.text", // win-oath
      "pack.yaml.endings.loss.0.text", // corruption
      "pack.yaml.endings.loss.1.text", // skulls
      "pack.yaml.endings.loss.2.text", // buildings
    ]);
    const strays: string[] = [];
    const walk = (node: unknown, path: string, key: string | undefined) => {
      if (Array.isArray(node)) {
        for (const [i, item] of node.entries()) walk(item, `${path}.${i}`, key);
      } else if (node && typeof node === "object") {
        for (const [k, v] of Object.entries(node)) walk(v, `${path}.${k}`, k);
      } else if (typeof node === "string" && key !== undefined && COPY_FIELDS.includes(key)) {
        // The pack title is checked by EV-06. Party-size and setup labels are engine-owned
        // setup text that the setup screens and their e2e specs read verbatim; the demo line is the
        // one asset row with text.
        if (path === "pack.yaml.title") return;
        if (/^pack\.yaml\.(settings|setup)\./.test(path)) return;
        // The demo voice line is locked text that assets/needs/demoPack.test.ts pins (A1-8b-1).
        if (/^pack\.yaml\.assets\.\d+\.text$/.test(path)) return;
        if (filledCopyPaths.has(path)) return;
        if (!node.startsWith("[COPY:")) strays.push(`${path}=${node}`);
      }
    };
    for (const file of readdirSync(testPack)) {
      if (!/\.(ya?ml|json)$/.test(file)) continue;
      const text = readFileSync(join(testPack, file), "utf8");
      walk(file.endsWith(".json") ? JSON.parse(text) : parseYaml(text), file, undefined);
    }
    expect(strays).toEqual([]);
  });
});
