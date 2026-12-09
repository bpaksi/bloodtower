import { describe, expect, it } from "vitest";
import {
  CAPTION_MAX,
  captionIssues,
  flagCoverageIssues,
  type LintStory,
  packIssues,
  questShapeIssues,
  runtimeAssetSchema,
  sourceAssetSchema,
  sourcePackSchema,
} from "./index.ts";

const story = (overrides: Partial<LintStory> = {}): LintStory => ({
  game: {},
  chapters: [{ timed_beats: [], quests: [] }],
  ...overrides,
});

describe("P2-1 quest shape", () => {
  it("needs a quest_type or a scene", () => {
    const issues = questShapeIssues(
      story({ chapters: [{ timed_beats: [], quests: [{ id: "q1" }, { id: "q2", scene: "s" }] }] }),
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: "P2-1", path: "chapters.0.quests.0" });
  });

  it("allows one quest per space", () => {
    const quest = (id: string) => ({ id, quest_type: "tomb", place: { space: "N-keep" } });
    const issues = questShapeIssues(
      story({ chapters: [{ timed_beats: [], quests: [quest("a"), quest("b")] }] }),
    );
    expect(issues).toEqual([
      expect.objectContaining({ rule: "P2-1", path: "chapters.0.quests.1.place.space" }),
    ]);
  });
});

describe("P2-3 flag coverage", () => {
  const reads = { type: "flag", flag: "seen", value: true } as const;

  it("flags a flag that is read and never written", () => {
    const issues = flagCoverageIssues(
      story({ game: { start: { when: reads, effects: [{ kind: "open-lead", lead: "x" }] } } }),
    );
    expect(issues).toEqual([expect.objectContaining({ rule: "P2-3", path: "game.start.when" })]);
  });

  it("counts set-flag, clear-flag and scene flag effects as writes", () => {
    const written = (effects: LintStory["game"]) => flagCoverageIssues(story({ game: effects }));
    const read = { when: reads, effects: [{ kind: "open-lead", lead: "x" }] };
    expect(
      written({ start: read, end: { effects: [{ kind: "set-flag", flag: "seen" }] } }),
    ).toEqual([]);
    expect(
      written({ start: read, end: { effects: [{ kind: "clear-flag", flag: "seen" }] } }),
    ).toEqual([]);
    const sceneWrite = story({
      game: { start: read },
      scenes: [{ options: [{ effects: [{ kind: "flag", flag: "seen" }] }] }],
    });
    expect(flagCoverageIssues(sceneWrite)).toEqual([]);
  });

  it("reads flags in quests, beats and win lines too, and includes quest shape", () => {
    const issues = flagCoverageIssues(
      story({
        chapters: [
          {
            timed_beats: [{ when: reads, effects: [{ kind: "open-lead", lead: "x" }] }],
            quests: [{ id: "q", when: reads }],
          },
        ],
        endings: { win: [{ when: { type: "not", cond: reads } }] },
      }),
    );
    expect(issues.map((i) => i.path)).toEqual([
      "chapters.0.quests.0",
      "chapters.0.timed_beats.0.when",
      "chapters.0.quests.0.when",
      "endings.win.0.when",
    ]);
  });
});

describe("A1 caption cap (DEC-576)", () => {
  const caption = (text: string) => ({ type: "atomic", kind: "caption", text }) as const;

  it("allows a caption of exactly 120 characters and rejects 121", () => {
    expect(CAPTION_MAX).toBe(120);
    expect(captionIssues({ ok: caption("a".repeat(120)) })).toEqual([]);
    const issues = captionIssues({
      long: caption("a".repeat(121)),
      other: { type: "pool", refs: [] },
    });
    expect(issues).toEqual([expect.objectContaining({ rule: "A1-13", path: "assets.long" })]);
    expect(issues[0]?.message).toContain("121");
  });

  it("is enforced by the asset schema in a source and a runtime pack", () => {
    expect(sourceAssetSchema.safeParse(caption("a".repeat(120))).success).toBe(true);
    const long = sourceAssetSchema.safeParse(caption("a".repeat(121)));
    expect(long.success).toBe(false);
    expect(runtimeAssetSchema.safeParse(caption("a".repeat(121))).success).toBe(false);
    if (!long.success) expect(packIssues(long.error)[0]?.rule).toBe("A1-13");
  });

  it("counts code points, not UTF-16 units", () => {
    expect(captionIssues({ emoji: caption("🗡".repeat(120)) })).toEqual([]);
  });
});

describe("packIssues", () => {
  it("tags each Zod issue with a rule and a dotted path", () => {
    const result = sourcePackSchema.safeParse({ format: "pack-v3", kind: "base" });
    if (result.success) throw new Error("expected a failure");
    const issues = packIssues(result.error);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => /^P2-\d+/.test(i.rule) && i.message.startsWith(`${i.rule}:`))).toBe(
      true,
    );
  });
});
