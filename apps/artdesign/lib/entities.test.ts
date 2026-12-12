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

describe("bucketOf", () => {
  it.each<[Section, string]>([
    ["beats", "battle.defeat"],
    ["quests", "lost-cairn"],
    ["assets", "seq.chapter-1"],
    ["assets", "painting.keep-crypt~left-wall"],
  ])("puts %s %s in Beats & Scenes", (section, id) => {
    expect(bucketOf({ section, id })).toBe("beats");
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
    expect(bucketOf({ section, id })).toBe(bucket);
  });

  it.each([
    "mouth.narrator",
    "vo.narrator.battle-fall",
    "glyph-keep",
    "placeholder.x",
    "item",
    "tie.line~vo-01",
  ])("leaves %s to All Assets", (id) => {
    expect(bucketOf({ section: "assets", id })).toBeUndefined();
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
