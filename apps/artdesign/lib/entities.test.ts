// Which game bucket the sidebar lists a pack entry under (issue #1046, Bob's ruling 2026-12-12).
import { readFileSync } from "node:fs";
import {
  type SourceBasePack,
  type SourceStoryPack,
  sourceBasePackSchema,
  sourceStoryPackSchema,
} from "@dark-tower/pack-core";
import { describe, expect, it } from "vitest";
import { BUCKETS, bucketOf, missingCount, rowsInView } from "./entities.ts";
import { buildRows, type Section } from "./rows.ts";

const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../../packs/fixture/${name}/pack.json`, import.meta.url), "utf8"),
  );
const base = sourceBasePackSchema.parse(fixture("base")) as SourceBasePack;
const story = sourceStoryPackSchema.parse(fixture("story")) as SourceStoryPack;

/** A row as the classifier reads it; a picture unless the type says otherwise. */
const entry = (section: Section, id: string, kind = "atomic", detail?: string) => ({
  section,
  id,
  kind,
  detail: detail ?? (kind === "atomic" ? "image" : undefined),
});

describe("bucketOf", () => {
  it.each<[Section, string]>([
    ["beats", "battle.defeat"],
    ["quests", "lost-cairn"],
    ["assets", "seq.chapter-1"],
    ["assets", "painting.keep-crypt~left-wall"],
  ])("puts %s %s in Beats & Scenes", (section, id) => {
    expect(bucketOf(entry(section, id))).toBe("beats");
  });

  it.each<[string, string, string?]>([
    ["chapter-card.01~vo-01", "atomic", "voice"],
    ["chapter-card.01~vo-01.caption", "atomic", "caption"],
    ["chapter-card.01~vo-01.say", "composite"],
    ["lock.opening~vo-01", "atomic", "voice"],
    ["seal-break.01~vo-01", "atomic", "voice"],
    ["vo.narrator.battle-fall", "atomic", "voice"],
    ["say.warden.reveal", "composite"],
    ["board.phase~vo-01", "atomic", "voice"],
    ["board.falls~vo-01.say", "composite"],
  ])("puts the line %s (%s %s) in Beats & Scenes by its type", (id, kind, detail) => {
    expect(bucketOf(entry("assets", id, kind, detail))).toBe("beats");
  });

  it.each([
    ["mouth.warden~enraged", "mouth_set"],
    ["anchor.warden", "portrait"],
  ])("puts %s (%s) in Characters & NPCs by its type", (id, detail) => {
    expect(bucketOf(entry("assets", id, "atomic", detail))).toBe("characters");
  });

  it.each([
    ["boss.opening~vo-01", "voice", "foes"],
    ["item.signet", "caption", "items"],
    ["snd.battle_start", "voice", "audio"],
  ])("lets the listed prefix of %s win over its %s type", (id, detail, bucket) => {
    expect(bucketOf(entry("assets", id, "atomic", detail))).toBe(bucket);
  });

  it.each<[Section, string, string]>([
    ["characters", "narrator", "characters"],
    ["assets", "por.warden~enraged", "characters"],
    ["assets", "portrait.hero-a", "characters"],
    ["assets", "foe.warden~phase-1", "foes"],
    ["assets", "boss.opening~vo-01", "foes"],
    ["assets", "place.bazaar", "locations"],
    ["assets", "bd.citadel", "locations"],
    ["assets", "item.signet", "items"],
    ["assets", "mus.battle", "audio"],
    ["assets", "snd.battle_start", "audio"],
    ["assets", "amb.forest", "audio"],
    ["assets", "cue.flash", "audio"],
    ["assets", "pool.listen", "audio"],
  ])("puts %s %s in %s", (section, id, bucket) => {
    expect(bucketOf(entry(section, id))).toBe(bucket);
  });

  it.each(["board.lantern", "glyph-keep", "glow.cover", "placeholder.x", "item"])(
    "leaves the picture %s to All Assets",
    (id) => {
      expect(bucketOf(entry("assets", id))).toBeUndefined();
    },
  );

  it("sorts the fixture story's lines, mouths and anchors, and leaves its glyphs", () => {
    const rows = buildRows({ mode: "story", base, story });
    const found = (id: string) => {
      const row = rows.find((item) => item.key === `assets:${id}`);
      if (row === undefined) throw new Error(`no row ${id}`);
      return bucketOf(row);
    };
    expect(found("chapter-card.01~vo-01.say")).toBe("beats");
    expect(found("board.phase~vo-01.caption")).toBe("beats");
    expect(found("anchor.warden")).toBe("characters");
    expect(found("mouth.warden")).toBe("characters");
    expect(found("glyph-road")).toBeUndefined();
    expect(found("glow.cover")).toBeUndefined();
  });
});

describe("missingCount", () => {
  it("counts the open pack's missing entries, not beats, suppressed or inherited rows", () => {
    const row = (section: Section, extra: { suppressed?: true; readOnly?: boolean } = {}) =>
      ({ section, status: "missing", readOnly: false, ...extra }) as const;
    expect(
      missingCount([
        row("assets"),
        row("characters"),
        row("quests"),
        { section: "assets", status: "draft", readOnly: false },
        row("beats", { readOnly: true }),
        row("assets", { suppressed: true }),
        row("assets", { readOnly: true }),
      ]),
    ).toBe(3);
  });
});

describe("rowsInView", () => {
  for (const [name, rows] of [
    ["base", buildRows({ mode: "base", base })],
    ["story", buildRows({ mode: "story", base, story })],
  ] as const) {
    it(`lists every ${name} row in All Assets and in at most one game bucket`, () => {
      expect(rowsInView(rows, "all")).toEqual(rows);
      const bucketed = BUCKETS.flatMap((bucket) => rowsInView(rows, bucket).map((row) => row.key));
      expect(bucketed).toHaveLength(new Set(bucketed).size);
      expect(bucketed.sort()).toEqual(
        rows
          .filter((row) => bucketOf(row) !== undefined)
          .map((row) => row.key)
          .sort(),
      );
    });
  }

  it("fills every game bucket from a story over its base", () => {
    const rows = buildRows({ mode: "story", base, story });
    for (const bucket of BUCKETS) expect(rowsInView(rows, bucket)).not.toHaveLength(0);
    expect(rowsInView(rows, "characters").map((row) => row.key)).toContain("characters:warden");
  });
});
